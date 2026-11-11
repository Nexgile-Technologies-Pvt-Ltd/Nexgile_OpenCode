/* Popup: pair this Chrome with Nexgile Code and show the connection state (issue #75). */

const LABELS = {
  connected: 'Connected to Nexgile Code',
  connecting: 'Connecting…',
  disconnected: 'Not connected',
  unpaired: 'Not paired yet',
  rejected: 'Connection code refused',
}

function render(state) {
  const status = document.getElementById('status')
  status.dataset.status = state.status
  document.getElementById('status-text').textContent = LABELS[state.status] || state.status
  document.getElementById('detail').textContent = state.status === 'connected' ? state.detail : (state.detail || '')
}

chrome.runtime.onMessage.addListener(message => {
  if (message?.type === 'state') render(message.state)
})

document.getElementById('connect').addEventListener('click', async () => {
  const error = document.getElementById('error')
  error.textContent = ''
  const response = await chrome.runtime.sendMessage({ type: 'pair', code: document.getElementById('code').value })
  if (!response?.ok) error.textContent = response?.error || 'Could not connect.'
})

document.getElementById('disconnect').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'unpair' })
  document.getElementById('code').value = ''
})

chrome.storage.local.get('connectionCode').then(({ connectionCode }) => {
  if (connectionCode) document.getElementById('code').value = connectionCode
})
chrome.runtime.sendMessage({ type: 'getState' }).then(render).catch(() => {})
