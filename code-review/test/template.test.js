import test from 'node:test'
import assert from 'node:assert/strict'
import { assertNoSecrets, buildWebhookResource, parseSkillCommands } from '../src/template.js'

const base = {
  repository: 'acme/payments',
  triggerTypes: ['opened', 'labeled', 'commented'],
  label: 'needs-review',
  authorOnly: true,
  profileId: 'profile-review',
  commands: '/review-pr\n/check-tests',
}

test('builds repository-scoped GitHub triggers and author predicates', () => {
  const resource = buildWebhookResource(base)
  assert.deepEqual(resource.github.allowed_repositories, ['acme/payments'])
  assert.deepEqual(resource.github.allowed_events, ['pull_request', 'issue_comment'])
  assert.equal(resource.triggers[0].conditions.go_template, '{{ eq .sender.login .pull_request.user.login }}')
  assert.deepEqual(resource.triggers[1].conditions.github.labels, ['needs-review'])
  assert.equal(resource.triggers[2].conditions.go_template, '{{ and .issue.pull_request (eq .sender.login .issue.user.login) }}')
  assert.equal(resource.triggers[0].session_config.params.message, '/review-pr\n/check-tests')
  assert.equal(resource.triggers[0].session_config.session_profile_id, 'profile-review')
})

test('accepts only standalone skill slash commands', () => {
  assert.deepEqual(parseSkillCommands('/review-pr\n/check-tests'), ['/review-pr', '/check-tests'])
  for (const value of ['review-pr', '/review-pr explain this', '/ReviewPR', '/review_pr', '/']) {
    assert.throws(() => parseSkillCommands(value), /skill slash command|at least one/)
  }
})

test('rejects missing selection inputs and secret-bearing templates', () => {
  assert.throws(() => buildWebhookResource({ ...base, profileId: '' }), /Choose a session profile/)
  assert.throws(() => buildWebhookResource({ ...base, triggerTypes: [] }), /Choose at least one trigger/)
  assert.throws(() => buildWebhookResource({ ...base, label: '' }), /Enter the label/)
  assert.throws(() => assertNoSecrets({ github_token: 'never' }), /forbidden secret/)
  assert.doesNotThrow(() => assertNoSecrets(buildWebhookResource(base)))
})

