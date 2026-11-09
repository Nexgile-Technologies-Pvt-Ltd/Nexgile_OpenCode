/**
 * Nexgile Code for Chrome: background service worker (issue #75, CW-53).
 *
 * Connects this Chrome to the Nexgile Code desktop app over a WebSocket on 127.0.0.1, so the app's
 * agent can browse in the user's own Chrome (with its sign-ins) instead of the built-in browser.
 * The agent only works in tabs it opened itself (kept in a "Nexgile" tab group); it drives them
 * through the Chrome DevTools Protocol (chrome.debugger), which shows Chrome's own
 * "is debugging this browser" bar while it does.
 *
 * Pairing: the app shows a connection code "NXG-<port>-<token>"; the user pastes it in the popup.
 * The app accepts only this extension (its WebSocket origin) and only with the right token.
 */

const PROTOCOL_VERSION = 1
const RECONNECT_ALARM = 'nexgile-reconnect'
const GROUP_TITLE = 'Nexgile'

/** @type {WebSocket | null} */
let socket = null
let state = { status: 'disconnected', detail: '' }
/** Tabs the agent opened; it never touches other tabs */
const agentTabs = new Set()
const attachedTabs = new Set()
let groupId = null

function setState(status, detail = '') {
  state = { status, detail }
  chrome.storage.session?.set({ connection: state }).catch(() => {})
  chrome.action.setBadgeText({ text: status === 'connected' ? 'on' : '' }).catch(() => {})
  chrome.action.setBadgeBackgroundColor({ color: '#7c5cd6' }).catch(() => {})
  chrome.runtime.sendMessage({ type: 'state', state }).catch(() => {})
}

function parseConnectionCode(code) {
  const match = /^NXG-(\d{2,5})-([A-Za-z0-9_-]{16,})$/.exec(String(code || '').trim())
  if (!match) return null
  return { port: Number(match[1]), token: match[2] }
}

async function loadAgentTabs() {
  const { agentTabIds = [] } = await chrome.storage.session.get('agentTabIds').catch(() => ({}))
  for (const id of agentTabIds) agentTabs.add(id)
}

function saveAgentTabs() {
  chrome.storage.session.set({ agentTabIds: [...agentTabs] }).catch(() => {})
}

function send(message) {
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}

function tabInfo(tab) {
  return { tabId: tab.id, windowId: tab.windowId, url: tab.url || tab.pendingUrl || '', title: tab.title || '', status: tab.status || 'complete', active: !!tab.active }
}

function requireAgentTab(tabId) {
  if (!agentTabs.has(tabId)) throw new Error(`Tab ${tabId} was not opened by Nexgile Code`)
}

async function addToGroup(tabId) {
  try {
    if (groupId !== null) {
      try {
        await chrome.tabs.group({ groupId, tabIds: [tabId] })
        return
      } catch {
        groupId = null
      }
    }
    groupId = await chrome.tabs.group({ tabIds: [tabId] })
    await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: 'purple' })
  } catch {
    // Tab groups are a convenience; a tab outside one works the same
  }
}

const handlers = {
  async 'tabs.create'({ url, active = true } = {}) {
    const tab = await chrome.tabs.create({ url: url || 'about:blank', active })
    agentTabs.add(tab.id)
    saveAgentTabs()
    await addToGroup(tab.id)
    return tabInfo(tab)
  },
  async 'tabs.get'({ tabId }) {
    if (!agentTabs.has(tabId)) return null
    try {
      return tabInfo(await chrome.tabs.get(tabId))
    } catch {
      agentTabs.delete(tabId)
      saveAgentTabs()
      return null
    }
  },
  async 'tabs.list'() {
    const tabs = []
    for (const tabId of [...agentTabs]) {
      try {
        tabs.push(tabInfo(await chrome.tabs.get(tabId)))
      } catch {
        agentTabs.delete(tabId)
      }
    }
    saveAgentTabs()
    return tabs
  },
  async 'tabs.activate'({ tabId }) {
    requireAgentTab(tabId)
    const tab = await chrome.tabs.update(tabId, { active: true })
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {})
    return tabInfo(tab)
  },
  async 'tabs.close'({ tabId }) {
    requireAgentTab(tabId)
    await chrome.tabs.remove(tabId)
    agentTabs.delete(tabId)
    saveAgentTabs()
    return true
  },
  async 'windows.resize'({ tabId, width, height }) {
    requireAgentTab(tabId)
    const tab = await chrome.tabs.get(tabId)
    const win = await chrome.windows.update(tab.windowId, { width, height, state: 'normal' })
    return { width: win.width, height: win.height }
  },
  async 'debugger.attach'({ tabId }) {
    requireAgentTab(tabId)
    if (attachedTabs.has(tabId)) return true
    try {
      await chrome.debugger.attach({ tabId }, '1.3')
    } catch (error) {
      if (!String(error && error.message).includes('Already attached')) throw error
    }
    attachedTabs.add(tabId)
    return true
  },
  async 'debugger.detach'({ tabId }) {
    if (!attachedTabs.has(tabId)) return true
    attachedTabs.delete(tabId)
    await chrome.debugger.detach({ tabId }).catch(() => {})
    return true
  },
  async 'debugger.send'({ tabId, method, params }) {
    requireAgentTab(tabId)
    if (!attachedTabs.has(tabId)) await handlers['debugger.attach']({ tabId })
    return (await chrome.debugger.sendCommand({ tabId }, method, params || {})) ?? {}
  },
  async 'downloads.search'({ limit = 20 } = {}) {
    const items = await chrome.downloads.search({ limit, orderBy: ['-startTime'] })
    return items.map(item => ({
      id: String(item.id),
      timestamp: Date.parse(item.startTime) || Date.now(),
      url: item.finalUrl || item.url,
      filename: (item.filename || '').split(/[\\/]/).pop() || '',
      state: item.state === 'in_progress' ? 'progressing' : item.state,
      bytesReceived: item.bytesReceived,
      totalBytes: item.totalBytes,
      mimeType: item.mime || '',
      savePath: item.filename || undefined,
    }))
  },
  async ping() {
    return 'pong'
  },
}

async function handleMessage(raw) {
  let message
  try {
    message = JSON.parse(raw)
  } catch {
    return
  }
  if (message.type === 'welcome') {
    setState('connected', message.appVersion ? `Nexgile Code ${message.appVersion}` : '')
    return
  }
  if (typeof message.id !== 'number' || typeof message.method !== 'string') return
  const handler = handlers[message.method]
  if (!handler) {
    send({ id: message.id, error: `Unknown method ${message.method}` })
    return
  }
  try {
    send({ id: message.id, result: await handler(message.params || {}) })
  } catch (error) {
    send({ id: message.id, error: error && error.message ? error.message : String(error) })
  }
}

async function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return
  const { connectionCode } = await chrome.storage.local.get('connectionCode')
  const parsed = parseConnectionCode(connectionCode)
  if (!parsed) {
    setState('unpaired')
    return
  }
  setState('connecting')
  let ws
  try {
    ws = new WebSocket(`ws://127.0.0.1:${parsed.port}/nexgile-chrome`)
  } catch (error) {
    setState('disconnected', String(error))
    return
  }
  socket = ws
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'hello', token: parsed.token, protocol: PROTOCOL_VERSION, userAgent: navigator.userAgent }))
  }
  ws.onmessage = event => { void handleMessage(event.data) }
  ws.onclose = event => {
    if (socket === ws) socket = null
    for (const tabId of [...attachedTabs]) void handlers['debugger.detach']({ tabId })
    if (event.code === 4401) setState('rejected', 'The connection code is not valid any more. Copy the current one from Nexgile Code.')
    else setState('disconnected', 'Nexgile Code is not running, or Your Chrome is not chosen in its Settings › Browser.')
  }
  ws.onerror = () => {}
}

function disconnect() {
  const ws = socket
  socket = null
  if (ws) ws.close(1000)
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (source.tabId !== undefined && attachedTabs.has(source.tabId)) send({ event: 'debugger.event', params: { tabId: source.tabId, method, params } })
})

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId === undefined || !attachedTabs.has(source.tabId)) return
  attachedTabs.delete(source.tabId)
  send({ event: 'debugger.detached', params: { tabId: source.tabId, reason } })
})

chrome.tabs.onUpdated.addListener((tabId, _change, tab) => {
  if (agentTabs.has(tabId)) send({ event: 'tabs.updated', params: tabInfo(tab) })
})

chrome.tabs.onRemoved.addListener(tabId => {
  if (!agentTabs.has(tabId)) return
  agentTabs.delete(tabId)
  attachedTabs.delete(tabId)
  saveAgentTabs()
  send({ event: 'tabs.removed', params: { tabId } })
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'getState') {
    sendResponse(state)
    return false
  }
  if (message?.type === 'pair') {
    const parsed = parseConnectionCode(message.code)
    if (!parsed) {
      sendResponse({ ok: false, error: 'That is not a Nexgile Code connection code. It starts with NXG-.' })
      return false
    }
    chrome.storage.local.set({ connectionCode: message.code.trim() }).then(() => {
      disconnect()
      return connect()
    }).then(() => sendResponse({ ok: true }))
    return true
  }
  if (message?.type === 'unpair') {
    chrome.storage.local.remove('connectionCode').then(() => {
      disconnect()
      setState('unpaired')
      sendResponse({ ok: true })
    })
    return true
  }
  return false
})

// A service worker sleeps when idle; the alarm wakes it to reconnect when the app comes back
chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 })
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === RECONNECT_ALARM) void connect()
})
chrome.runtime.onStartup.addListener(() => { void connect() })
chrome.runtime.onInstalled.addListener(() => { void connect() })

void loadAgentTabs().then(connect)
