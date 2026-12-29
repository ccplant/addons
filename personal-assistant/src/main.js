import { AddonClient } from './protocol.js'
import { launch } from './assistant.js'

const main = document.querySelector('main')
const lifetime = new AbortController()
window.addEventListener('pagehide', () => lifetime.abort(), { once: true })
window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload()
})
const client = new AddonClient(document.querySelector('[name="ccplant-parent"]').content, { signal: lifetime.signal })

function element(tag, className, text) {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

launch(client, (state, next) => {
  main.replaceChildren()
  if (state.opened) return
  if (state.loading) {
    main.append(element('p', 'cc-status', state.loading))
  } else if (state.error) {
    const alert = element('div', 'cc-alert', state.error)
    alert.dataset.tone = 'warning'
    alert.setAttribute('role', 'alert')
    main.append(alert)
    if (next) {
      const button = element('button', 'cc-action cc-action--primary', state.action)
      button.onclick = () => next()
      main.append(button)
    }
  } else if (state.choices) {
    main.append(element('h1', 'cc-page-intro__title', '続ける相談を選んでください'))
    const list = element('div', 'cc-resource-list', '')
    state.choices.forEach((item, index) => {
      const button = element('button', 'cc-action cc-action--secondary',
        [item.name, item.created_at, item.id].filter(Boolean).join(' · '))
      button.onclick = () => next(index)
      list.append(button)
    })
    main.append(list)
  } else {
    const setup = document.querySelector('#setup').content.cloneNode(true)
    const select = setup.querySelector('select')
    const time = setup.querySelector('input[type=time]')
    const follow = setup.querySelector('input[type=checkbox]')
    const details = setup.querySelector('div')
    const cost = setup.querySelector('#cost')
    const once = cost.textContent
    follow.checked = false
    follow.onchange = () => {
      details.hidden = !follow.checked
      cost.textContent = follow.checked ? '初回起動と平日の実行には利用料金が発生する場合があります。' : once
    }
    for (const profile of state.profiles) select.add(new Option(profile.name, profile.id))
    setup.querySelector('.cc-tag').textContent = state.timezone
    setup.querySelector('button').onclick = () => {
      if (!follow.checked || time.reportValidity()) next({ profile: select.value, time: follow.checked ? time.value : undefined })
    }
    main.append(setup)
  }
}, lifetime.signal)
