import { AddonClient } from './protocol.js'
import { assertNoSecrets, buildWebhookResource, parseSkillCommands } from './template.js'

const parentOrigin = document.querySelector('meta[name="ccplant-parent-origin"]')?.content
const client = new AddonClient({ parentOrigin })

const form = document.querySelector('#review-form')
const profile = document.querySelector('#profile')
const commands = document.querySelector('#commands')
const status = document.querySelector('#status')
const submit = document.querySelector('#create')
const labelRow = document.querySelector('#label-row')
const summaryRepository = document.querySelector('#summary-repository')
const summaryTriggers = document.querySelector('#summary-triggers')
const summaryProfile = document.querySelector('#summary-profile')
const summaryCommands = document.querySelector('#summary-commands')

function selectedTriggers() {
  return [...form.querySelectorAll('input[name="trigger"]:checked')].map((item) => item.value)
}

function updateSummary() {
  const repository = form.elements.repository.value.trim() || 'owner/repository'
  const triggers = selectedTriggers()
  labelRow.hidden = !triggers.includes('labeled')
  summaryRepository.textContent = repository
  summaryTriggers.textContent = triggers.length ? triggers.map((value) => ({ opened: 'PR created', labeled: 'Label added', commented: 'PR comment' })[value]).join(', ') : 'None selected'
  summaryProfile.textContent = profile.selectedOptions[0]?.textContent || 'Not selected'
  try {
    summaryCommands.textContent = parseSkillCommands(commands.value).join('  ')
    commands.setCustomValidity('')
  } catch (error) {
    summaryCommands.textContent = 'Add a slash command'
    commands.setCustomValidity(error.message)
  }
}

function showStatus(kind, title, detail = '') {
  status.hidden = false
  status.dataset.kind = kind
  status.querySelector('strong').textContent = title
  status.querySelector('span').textContent = detail
}

async function loadProfiles() {
  try {
    const ready = await client.ready()
    if (!ready.capabilities.has('webhooks.create') || !ready.capabilities.has('session-profiles.read')) {
      throw new Error('This addon needs webhooks.create and session-profiles.read')
    }
    const result = await client.request('profiles.list', {})
    profile.replaceChildren(new Option('Choose a profile', ''))
    for (const item of result.session_profiles || []) {
      profile.add(new Option(`${item.name}${item.is_default ? ' (default)' : ''}`, item.id))
    }
    if (!result.session_profiles?.length) showStatus('warning', 'No session profiles found', 'Create a session profile in ccplant, then reopen this addon.')
  } catch (error) {
    showStatus('error', 'Could not load session profiles', error.message)
    submit.disabled = true
  }
}

form.addEventListener('input', updateSummary)
form.addEventListener('change', updateSummary)
form.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (!form.reportValidity()) return
  submit.disabled = true
  submit.textContent = 'Creating review webhook…'
  status.hidden = true
  try {
    const resource = assertNoSecrets(buildWebhookResource({
      repository: form.elements.repository.value,
      triggerTypes: selectedTriggers(),
      label: form.elements.label.value,
      authorOnly: form.elements.authorOnly.checked,
      profileId: profile.value,
      commands: commands.value,
    }))
    const { instance_id: instanceId } = await client.request('instance.start')
    const created = await client.request('webhooks.create', {
      instance_id: instanceId,
      component: 'github-code-review',
      resource,
    })
    showStatus('success', 'Review webhook created', `Webhook ${created.name || resource.name} is ready. Copy its secret from the trusted ccplant dialog into GitHub.`)
    form.reset()
    updateSummary()
  } catch (error) {
    showStatus('error', 'Webhook was not created', error.message)
  } finally {
    submit.disabled = false
    submit.textContent = 'Create review webhook'
  }
})

updateSummary()
void loadProfiles()
