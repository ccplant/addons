export const TRIGGER_TYPES = Object.freeze({
  opened: { event: 'pull_request', action: 'opened', name: 'PR created' },
  labeled: { event: 'pull_request', action: 'labeled', name: 'Label added' },
  commented: { event: 'issue_comment', action: 'created', name: 'PR commented' },
})

const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const LABEL_PATTERN = /^[^\0\r\n,]{1,100}$/
const SKILL_COMMAND_PATTERN = /^\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/

export function parseSkillCommands(value) {
  const commands = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (commands.length === 0) throw new Error('Add at least one skill command')
  if (commands.length > 10) throw new Error('Use no more than 10 skill commands')
  const invalid = commands.find((command) => !SKILL_COMMAND_PATTERN.test(command))
  if (invalid) throw new Error(`“${invalid}” is not a skill slash command`)
  return commands
}

export function validateForm(input) {
  const repository = input.repository.trim()
  if (!REPOSITORY_PATTERN.test(repository)) throw new Error('Repository must use owner/name format')
  if (!input.profileId) throw new Error('Choose a session profile')
  if (!Array.isArray(input.triggerTypes) || input.triggerTypes.length === 0) throw new Error('Choose at least one trigger')
  const unknown = input.triggerTypes.find((type) => !TRIGGER_TYPES[type])
  if (unknown) throw new Error('An unsupported trigger was selected')
  const label = input.label.trim()
  if (input.triggerTypes.includes('labeled') && !LABEL_PATTERN.test(label)) throw new Error('Enter the label that starts a review')
  return { repository, label, commands: parseSkillCommands(input.commands) }
}

function authorTemplate(type, authorOnly) {
  if (type === 'commented') {
    return authorOnly
      ? '{{ and .issue.pull_request (eq .sender.login .issue.user.login) }}'
      : '{{ if .issue.pull_request }}true{{ else }}false{{ end }}'
  }
  return authorOnly ? '{{ eq .sender.login .pull_request.user.login }}' : undefined
}

export function buildWebhookResource(input) {
  const { repository, label, commands } = validateForm(input)
  const triggers = input.triggerTypes.map((type, index) => {
    const definition = TRIGGER_TYPES[type]
    const goTemplate = authorTemplate(type, input.authorOnly)
    return {
      name: definition.name,
      priority: index,
      enabled: true,
      stop_on_match: false,
      conditions: {
        github: {
          events: [definition.event],
          actions: [definition.action],
          repositories: [repository],
          ...(type === 'labeled' ? { labels: [label] } : {}),
        },
        ...(goTemplate ? { go_template: goTemplate } : {}),
      },
      session_config: {
        session_profile_id: input.profileId,
        params: { message: commands.join('\n'), oneshot: true },
        tags: { repository },
      },
    }
  })

  return {
    name: `${repository} code review`,
    type: 'github',
    github: {
      allowed_events: [...new Set(triggers.flatMap((trigger) => trigger.conditions.github.events))],
      allowed_repositories: [repository],
    },
    triggers,
    labels: { repository },
  }
}

export function assertNoSecrets(value) {
  const serialized = JSON.stringify(value)
  if (/"(?:secret|github_token|environment|docker)"\s*:/i.test(serialized)) throw new Error('Webhook template contains a forbidden secret field')
  return value
}

