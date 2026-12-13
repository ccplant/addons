import { AddonClient } from './protocol.js'
import { assertNoSecrets, buildWebhookResource, parseSkillCommands } from './template.js'

const parentOrigin = document.querySelector('meta[name="ccplant-parent-origin"]')?.content
const client = new AddonClient({ parentOrigin })

const form = document.querySelector('#review-form')
const dialog = document.querySelector('#create-dialog')
const profile = document.querySelector('#profile')
const commands = document.querySelector('#commands')
const status = document.querySelector('#status')
const submit = document.querySelector('#create')
const next = document.querySelector('#guide-next')
const back = document.querySelector('#guide-back')
const openButtons = [document.querySelector('#open-create'), document.querySelector('#empty-create')]
const closeButtons = [document.querySelector('#close-create'), document.querySelector('#guide-cancel')]
const refreshWebhooks = document.querySelector('#refresh-webhooks')
const webhookList = document.querySelector('#webhook-list')
const webhookLoading = document.querySelector('#webhook-loading')
const webhookEmpty = document.querySelector('#webhook-empty')
const webhookCount = document.querySelector('#webhook-count')
const labelRow = document.querySelector('#label-row')
const stepLabel = document.querySelector('#step-label')
const guideError = document.querySelector('#guide-error')
const summaryRepository = document.querySelector('#summary-repository')
const summaryTriggers = document.querySelector('#summary-triggers')
const summaryProfile = document.querySelector('#summary-profile')
const summaryCommands = document.querySelector('#summary-commands')

let currentStep = 1

const triggerLabels = {
  opened: 'PRが作成されたとき',
  labeled: 'ラベルが付いたとき',
  commented: 'コメントされたとき',
}

function selectedTriggers() {
  return [...form.querySelectorAll('input[name="trigger"]:checked')].map((item) => item.value)
}

function updateSummary() {
  const repository = form.elements.repository.value.trim() || 'owner/repository'
  const triggers = selectedTriggers()
  labelRow.hidden = !triggers.includes('labeled')
  summaryRepository.textContent = repository
  summaryTriggers.textContent = triggers.length ? triggers.map((value) => triggerLabels[value]).join('、') : '未選択'
  summaryProfile.textContent = profile.selectedOptions[0]?.textContent || '未選択'
  try {
    summaryCommands.textContent = parseSkillCommands(commands.value).join('  ')
    commands.setCustomValidity('')
  } catch (error) {
    summaryCommands.textContent = 'スキルコマンドを入力してください'
    commands.setCustomValidity(error.message)
  }
}

function showStatus(kind, title, detail = '') {
  status.hidden = false
  status.dataset.kind = kind
  status.querySelector('strong').textContent = title
  status.querySelector('span').textContent = detail
}

function setStep(step) {
  currentStep = Math.max(1, Math.min(4, step))
  for (const section of form.querySelectorAll('[data-step]')) section.hidden = Number(section.dataset.step) !== currentStep
  for (const item of form.querySelectorAll('[data-progress]')) {
    const itemStep = Number(item.dataset.progress)
    item.toggleAttribute('aria-current', itemStep === currentStep)
    item.dataset.complete = String(itemStep < currentStep)
  }
  stepLabel.textContent = `ステップ ${currentStep} / 4`
  back.hidden = currentStep === 1
  next.hidden = currentStep === 4
  submit.hidden = currentStep !== 4
  guideError.hidden = true
  updateSummary()
  const heading = form.querySelector(`[data-step="${currentStep}"] h3`)
  heading?.focus?.()
}

function openGuide() {
  status.hidden = true
  setStep(1)
  dialog.showModal()
  requestAnimationFrame(() => form.elements.repository.focus())
}

function closeGuide() {
  dialog.close()
  form.reset()
  updateSummary()
  setStep(1)
}

function validateStep(step) {
  guideError.hidden = true
  if (step === 2) {
    const firstTrigger = form.querySelector('input[name="trigger"]')
    firstTrigger.setCustomValidity(selectedTriggers().length ? '' : '開始条件を1つ以上選択してください。')
    if (!firstTrigger.reportValidity()) return false
    if (selectedTriggers().includes('labeled') && !form.elements.label.value.trim()) {
      form.elements.label.setCustomValidity('対象のラベルを入力してください。')
      form.elements.label.reportValidity()
      return false
    }
    form.elements.label.setCustomValidity('')
  }
  const fields = form.querySelectorAll(`[data-step="${step}"] input, [data-step="${step}"] select, [data-step="${step}"] textarea`)
  for (const field of fields) {
    if (!field.checkValidity()) {
      field.reportValidity()
      return false
    }
  }
  return true
}

async function loadProfiles() {
  try {
    const ready = await client.ready()
    if (!ready.capabilities.has('webhooks.create') || !ready.capabilities.has('webhooks.read') || !ready.capabilities.has('session-profiles.read')) {
      throw new Error('必要な権限（Webhookの作成・参照、プロファイルの参照）が許可されていません。')
    }
    const result = await client.request('profiles.list', {})
    profile.replaceChildren(new Option('プロファイルを選択', ''))
    for (const item of result.session_profiles || []) {
      const option = new Option(`${item.name}${item.is_default ? '（デフォルト）' : ''}`, item.id, item.is_default, item.is_default)
      profile.add(option)
    }
    updateSummary()
    if (!result.session_profiles?.length) showStatus('warning', 'セッションプロファイルがありません', 'ccplantでプロファイルを作成してから、このアドオンを開き直してください。')
  } catch (error) {
    showStatus('error', 'セッションプロファイルを読み込めませんでした', error.message)
    submit.disabled = true
    next.disabled = true
  }
}

function formatDate(value) {
  if (!value) return '作成日時なし'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '作成日時なし'
  return `${new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'short', day: 'numeric' }).format(date)}に作成`
}

function statusLabel(value) {
  return ({ active: '有効', enabled: '有効', inactive: '無効', disabled: '無効', paused: '一時停止' })[value] || '状態不明'
}

function renderWebhooks(webhooks) {
  webhookList.replaceChildren()
  webhookCount.textContent = `${webhooks.length}件`
  webhookEmpty.hidden = webhooks.length !== 0
  for (const webhook of webhooks) {
    const item = document.createElement('li')
    item.className = 'webhook-item'
    const title = document.createElement('div')
    title.className = 'webhook-title'
    const name = document.createElement('strong')
    name.textContent = webhook.name || 'コードレビュー'
    const repository = document.createElement('p')
    repository.className = 'webhook-repository'
    repository.textContent = webhook.labels?.repository || 'リポジトリ情報なし'
    title.append(name, repository)
    const state = document.createElement('span')
    state.className = 'webhook-state'
    state.dataset.status = webhook.status || 'unknown'
    state.textContent = statusLabel(webhook.status)
    const meta = document.createElement('p')
    meta.className = 'webhook-meta'
    meta.textContent = `${formatDate(webhook.created_at)}\n${webhook.has_secret ? 'シークレット設定済み' : 'シークレット未設定'}`
    item.append(title, state, meta)
    webhookList.append(item)
  }
}

async function loadWebhooks() {
  refreshWebhooks.disabled = true
  webhookLoading.hidden = false
  webhookEmpty.hidden = true
  try {
    const result = await client.request('webhooks.list', {})
    renderWebhooks(result.webhooks || [])
  } catch (error) {
    webhookList.replaceChildren()
    webhookCount.textContent = '–'
    showStatus('error', 'レビュー設定を読み込めませんでした', error.message)
  } finally {
    webhookLoading.hidden = true
    refreshWebhooks.disabled = false
  }
}

form.addEventListener('input', updateSummary)
form.addEventListener('change', updateSummary)
for (const button of openButtons) button.addEventListener('click', openGuide)
for (const button of closeButtons) button.addEventListener('click', closeGuide)
dialog.addEventListener('cancel', (event) => { event.preventDefault(); closeGuide() })
refreshWebhooks.addEventListener('click', () => void loadWebhooks())
back.addEventListener('click', () => setStep(currentStep - 1))
next.addEventListener('click', () => { if (validateStep(currentStep)) setStep(currentStep + 1) })

submit.addEventListener('click', async () => {
  if (!validateStep(3) || !form.reportValidity()) return
  submit.disabled = true
  submit.textContent = '作成しています…'
  guideError.hidden = true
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
    closeGuide()
    showStatus('success', 'レビュー設定を作成しました', `${created.name || resource.name} を利用できます。ccplantに表示されたシークレットをGitHubへ登録してください。`)
    await loadWebhooks()
  } catch (error) {
    guideError.textContent = `レビュー設定を作成できませんでした。${error.message}`
    guideError.hidden = false
  } finally {
    submit.disabled = false
    submit.textContent = 'レビュー設定を作成'
  }
})

updateSummary()
void loadProfiles()
void loadWebhooks()
