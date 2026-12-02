// The shell talks to the hub through the Rust side: the token never has to be in the page.

const invoke = (command, args) => window.__TAURI__.core.invoke(command, args)
const listen = (event, handler) => window.__TAURI__.event.listen(event, (e) => handler(e.payload))

const el = (id) => document.getElementById(id)

const show = (state) => {
  const kind = state.kind ?? 'idle'
  const source = state.source ? ` (${state.source})` : ''
  el('state').textContent = kind === 'idle' ? 'idle' : `${kind}${source}`
  el('state').dataset.kind = kind
}

const meetings = async () => {
  try {
    const rows = await invoke('hub_meetings')
    el('meetings').innerHTML = ''
    for (const row of rows) {
      const item = document.createElement('li')
      item.textContent = row.title || row.id
      el('meetings').append(item)
    }
    el('setup').hidden = true
  } catch (e) {
    el('setup').hidden = false
    el('setup-error').textContent = String(e)
  }
}

el('save').addEventListener('click', async () => {
  try {
    await invoke('configure', { url: el('url').value, token: el('token').value })
    el('setup-error').textContent = ''
    await meetings()
  } catch (e) {
    el('setup-error').textContent = String(e)
  }
})

el('ask-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const question = el('question').value
  if (!question) return
  el('answer').textContent = '…'
  try {
    el('answer').textContent = await invoke('hub_ask', { question })
  } catch (e) {
    el('answer').textContent = String(e)
  }
})

listen('live', (payload) => {
  try {
    show(JSON.parse(payload).state)
  } catch {
    // a frame that is not a state is not worth stopping for
  }
})

listen('live-error', (message) => {
  el('state').textContent = `the hub is not answering: ${message}`
})

const start = async () => {
  try {
    const config = await invoke('hub_config')
    if (config && config.url) {
      el('url').value = config.url
      el('token').value = config.token
    }
    show(await invoke('hub_state'))
    await meetings()
  } catch (e) {
    el('setup').hidden = false
    el('setup-error').textContent = String(e)
  }
}

start()
