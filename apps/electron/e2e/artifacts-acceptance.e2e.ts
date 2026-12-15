/**
 * ART-51 (#284): the Claude parity script in one chat, on one build, with the limits checked
 * around it. Each step has its own suite (named in E15); this run puts them together and watches
 * what the whole run does outside the app.
 *
 * - A launch plan asked for without saying "document" becomes a doc artifact: a one-line reply, a
 *   card, and the artifact opens beside the chat.
 * - "Make it shorter" updates the same artifact (v2); the first card still opens v1.
 * - A quick factual question makes no artifact.
 * - A deck, a dashboard, a sheet, a design, a diagram, a whiteboard and a page: each opens in its
 *   own renderer in light and dark (screenshots), the page fits 390 px, and the render check ran
 *   once per version (one fix pass at most).
 * - The limits: every request the app sent during the run went to the model, and `git status`
 *   stays clean in the chat's folder. Two logs cover the requests: Chromium's (every session's
 *   webRequest) and Node's (a hook loaded in the main process, and through NODE_OPTIONS and
 *   BUN_OPTIONS in every Node or Bun process it starts, the agent server too, that records each
 *   socket connect, fetch and DNS lookup).
 *
 * Set ART51_SHOTS to a folder to keep screenshots.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { transcriptMessage, closeSessionDetails } from './support/chat'

const T = (name: string) => `mcp__session__${name}`

const PLAN = [
  '# Launch plan',
  '',
  'Ship the beta to the first 200 customers on Friday.',
  '',
  '## Goals',
  '',
  '- 200 active teams in the first week',
  '- Fewer than 5 support tickets a day',
  '',
  '## Steps',
  '',
  '1. Freeze features on Monday.',
  '2. Run the release checklist on Wednesday.',
  '3. Send the launch email on Friday morning.',
  '',
  '## Risks',
  '',
  'The payment provider may slip; the fallback is the invoice flow.',
  '',
].join('\n')

const PAGE_TOKENS = ':root{--bg:#fff;--ink:#111;--muted:#555;--accent:#0f766e}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#111;--ink:#eee;--muted:#aaa;--accent:#5eead4}}:root[data-theme="dark"]{--bg:#111;--ink:#eee;--muted:#aaa;--accent:#5eead4}body{background:var(--bg);color:var(--ink);font-family:system-ui;margin:0;padding:16px}h1{color:var(--accent)}p{color:var(--muted);max-width:60ch}'
const PAGE = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Launch countdown page</title>\n<style>${PAGE_TOKENS}</style>\n</head>\n<body>\n<h1>Launch in 3 days</h1>\n<p>Everything the team needs for Friday, on one page.</p>\n</body>\n</html>\n`

/** One of each other kind, as the agent would make them. */
const KINDS: Array<{ type: string; name: string; content: string }> = [
  { type: 'slides', name: 'Launch deck', content: JSON.stringify({ title: 'Launch', slides: [{ layout: 'title', title: 'Launch', subtitle: 'Friday' }, { title: 'Steps', bullets: ['Freeze', 'Check', 'Ship'] }] }) },
  { type: 'data', name: 'Launch dashboard', content: JSON.stringify({ title: 'Signups', tiles: [{ kind: 'kpi', label: 'Signups in June', table: 'monthly', column: 'n', agg: 'last' }, { kind: 'chart', chart: 'line', title: 'Signups by month', takeaway: 'Up every month.', table: 'monthly', x: 'month', y: ['n'], xLabel: 'Month', yLabel: 'Signups' }], data: { tables: { monthly: { columns: ['month', 'n'], rows: [['Apr', 120], ['May', 180], ['Jun', 260]] } } } }) },
  { type: 'sheet', name: 'Launch budget', content: JSON.stringify({ sheets: [{ name: 'Budget', cells: { A1: { v: 'Item' }, B1: { v: 'Cost' }, A2: { v: 'Ads' }, B2: { v: 1200, fmt: 'currency' }, A3: { v: 'Total' }, B3: { f: 'SUM(B2:B2)', fmt: 'currency' } } }] }) },
  { type: 'design', name: 'Launch post', content: JSON.stringify({ title: 'Launch post', frames: [{ id: 'a', preset: 'social-square', elements: [{ id: 't', type: 'text', x: 60, y: 60, w: 900, h: 200, text: 'We ship on Friday' }] }] }) },
  { type: 'mermaid', name: 'Release flow', content: 'flowchart LR\n  Freeze --> Check --> Ship' },
  { type: 'whiteboard', name: 'Launch retro board', content: JSON.stringify({ nodes: [{ id: 'a', kind: 'sticky', x: 0, y: 0, text: 'Went well' }, { id: 'b', kind: 'sticky', x: 240, y: 0, text: 'Do better' }], edges: [{ id: 'e1', from: 'a', to: 'b' }] }) },
  { type: 'html', name: 'Launch countdown page', content: PAGE },
]

let llm: FakeLlmServer | undefined
let planId = ''
const toolResults: string[] = []

function textOf(message: any): string {
  if (typeof message?.content === 'string') return message.content
  if (Array.isArray(message?.content)) return message.content.map((p: any) => p?.text ?? '').join('')
  return ''
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  const prompt = lastUserText(body)
  if (last?.role === 'tool') {
    const results = []
    for (let i = messages.length - 1; i >= 0 && messages[i]?.role === 'tool'; i--) results.unshift(textOf(messages[i]))
    toolResults.push(...results)
    const id = /"id":\s*"([^"]+)"/.exec(results[0] ?? '')?.[1]
    if (prompt.includes('P_PLAN')) {
      planId = id ?? planId
      return { content: 'The launch plan is beside the chat.' }
    }
    if (prompt.includes('P_SHORTER')) return { content: 'Shorter now.' }
    if (prompt.includes('P_KINDS')) return { content: 'All seven are ready.' }
    return { content: 'Done.' }
  }
  if (last?.role !== 'user') return undefined
  if (prompt.includes('P_PLAN')) {
    return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'doc', name: 'Launch plan', description: 'The launch plan for the beta.', icon: 'file', content: PLAN } }] }
  }
  if (prompt.includes('P_SHORTER')) {
    return { toolCalls: [{ name: T('update_artifact'), arguments: { id: planId, base: 1, edits: [{ old: '## Risks\n\nThe payment provider may slip; the fallback is the invoice flow.\n', new: '' }], changeNote: 'Shorter' } }] }
  }
  if (prompt.includes('P_QUESTION')) return { content: 'It returns the number of days until the launch.' }
  if (prompt.includes('P_KINDS')) {
    return {
      toolCalls: KINDS.map(kind => ({
        name: T('create_artifact'),
        arguments: { type: kind.type, name: kind.name, description: `The ${kind.name.toLowerCase()}.`, icon: 'page', content: kind.content },
      })),
    }
  }
  return undefined
}

test.beforeEach(async () => {
  planId = ''
  toolResults.length = 0
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

type Api = Record<string, (...args: unknown[]) => Promise<unknown>>
const call = <R,>(window: Page, fn: string, ...args: unknown[]): Promise<R> =>
  window.evaluate(({ fn, args }) => (globalThis as unknown as { electronAPI: Api }).electronAPI[fn]!(...args), { fn, args }) as Promise<R>

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART51_SHOTS
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/**
 * The app's theme. Playwright's evaluate in the main process now and then fails with "Resulting
 * promise was garbage collected" when the process is busy (seen once in 7 runs); the call is
 * idempotent, so it is tried again.
 */
async function setTheme(app: ElectronApplication, theme: 'light' | 'dark'): Promise<void> {
  await expect(async () => {
    await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, theme)
  }).toPass({ timeout: 15_000 })
}

async function go(window: Page, route: string): Promise<void> {
  await window.evaluate((route) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, route)
}

/** Every request any session of the app sends from here on (sent, not cancelled), by URL. */
async function logRequests(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, session }) => {
    const log: string[] = []
    ;(globalThis as unknown as { __art51Requests: string[] }).__art51Requests = log
    const watch = (ses: Electron.Session) => {
      try {
        ses.webRequest.onSendHeaders(details => { log.push(details.url) })
      } catch {
        // A session that cannot be watched is named by its absence in the log
      }
    }
    watch(session.defaultSession)
    electronApp.on('session-created', watch)
  })
}

/** Loaded with --require in the app and every Node process it starts: logs connects and lookups. */
const NET_LOGGER = `
const fs = require('node:fs')
const net = require('node:net')
const dns = require('node:dns')
const file = process.env.ART51_NETLOG
const log = (kind, target) => { try { fs.appendFileSync(file, process.pid + ' ' + kind + ' ' + target + '\\n') } catch {} }
log('start', process.argv.slice(1, 2).join(' '))
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const first = args[0]
  const options = Array.isArray(first) ? first[0] : first
  if (options && typeof options === 'object') log('connect', options.path ? 'unix:' + options.path : (options.host || 'localhost') + ':' + options.port)
  else if (typeof first === 'number') log('connect', (typeof args[1] === 'string' ? args[1] : 'localhost') + ':' + first)
  else if (typeof first === 'string') log('connect', 'unix:' + first)
  return connect.apply(this, args)
}
// Bun's fetch (the agent server runs in Bun) does not go through node:net
if (typeof globalThis.fetch === 'function') {
  const fetch = globalThis.fetch
  globalThis.fetch = function (input, init) {
    try {
      const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url)
      log('fetch', url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname + ':' + (url.port || (url.protocol === 'https:' ? 443 : 80)) : 'unix:' + url.protocol)
    } catch {}
    return fetch.call(this, input, init)
  }
}
for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6']) {
  const original = dns[name]
  dns[name] = function (host, ...rest) { log('dns', String(host)); return original.call(this, host, ...rest) }
  const promised = dns.promises[name]
  dns.promises[name] = function (host, ...rest) { log('dns', String(host)); return promised.call(this, host, ...rest) }
}
`

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|::1|\[::1\]|0\.0\.0\.0|::ffff:127\.\d+\.\d+\.\d+)(:|$)/i

const sentRequests = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { __art51Requests: string[] }).__art51Requests.slice())

interface Listed { id: string; type: string; name: string; currentVersion: number }
interface RenderRecord { status: string; findings: Array<{ kind: string; text: string }>; pictures: unknown[] }

test('ART-51: the parity script in one chat: a plan, shorter, a question, seven kinds; only model requests leave the app and the folder stays clean', async ({ launch, profile }) => {
  test.setTimeout(600_000)
  const project = join(profile.home, 'launch')
  mkdirSync(join(project, 'src'), { recursive: true })
  writeFileSync(join(project, 'src', 'countdown.ts'), 'export const daysLeft = (launch: Date) => Math.ceil((launch.getTime() - Date.now()) / 864e5)\n')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8' })
  git('init', '-q')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'add', '-A')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'start')

  // BUN_OPTIONS takes no quotes, so the hook's path must have no spaces (the test home has none)
  expect(profile.home).not.toMatch(/\s/)
  const netLog = join(profile.home, 'art51-net.log')
  const netLogger = join(profile.home, 'art51-net-logger.cjs')
  writeFileSync(netLog, '')
  writeFileSync(netLogger, NET_LOGGER)
  // The agent server (Bun) starts with the app, so BUN_OPTIONS goes in at launch. Playwright
  // launches Electron without NODE_OPTIONS, so the main process loads the hook itself and puts it
  // in NODE_OPTIONS for every Node process it starts from then on.
  const { app, window, pageErrors } = await launch({
    // Bun reads a backslash in BUN_OPTIONS as an escape (Windows e2e: preload not found "C:Users…"): forward slashes
    env: { ART51_NETLOG: netLog, BUN_OPTIONS: [process.env.BUN_OPTIONS, `--preload ${netLogger.replaceAll('\\', '/')}`].filter(Boolean).join(' ') },
  })
  await app.evaluate((_electron, { netLogger }) => {
    process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--require ${JSON.stringify(netLogger)}`].filter(Boolean).join(' ')
    const { createRequire } = process.getBuiltinModule('node:module') as typeof import('node:module')
    createRequire(netLogger)(netLogger)
  }, { netLogger })
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await logRequests(app)
  await completeOnboardingWithFakeLlm(window, llm!)
  const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
  const ws = workspace!.id

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  const cards = window.getByTestId('artifact-card')
  const panel = window.getByTestId('artifact-side-panel')

  // 1. A launch plan, without saying "document": a doc artifact, a one-line reply, a card, beside the chat
  await sendPrompt(window, 'Write our launch plan for the beta P_PLAN')
  await expect(transcriptMessage(window, 'The launch plan is beside the chat.')).toBeVisible({ timeout: 90_000 })
  await expect(cards).toHaveCount(1)
  await expect(cards.first().getByTestId('artifact-card-status')).toHaveText('Document · Created')
  await expect(panel).toBeVisible()
  await expect(panel.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', planId)
  await expect(panel.getByTestId('artifact-version-label')).toHaveText('v1 of 1')
  await shot(window, 'art51-plan-beside-chat')

  // 2. "Make it shorter": the same artifact, v2; the first card still opens v1
  await sendPrompt(window, 'Make it shorter P_SHORTER')
  await expect(transcriptMessage(window, 'Shorter now.')).toBeVisible({ timeout: 90_000 })
  await expect(cards).toHaveCount(2)
  await expect(panel.getByTestId('artifact-version-label')).toHaveText('v2 of 2')
  const firstCard = window.locator(`[data-testid="artifact-card"][data-artifact-id="${planId}"][data-artifact-version="1"]`)
  await expect(firstCard.getByTestId('artifact-card-version')).toHaveText('v1 · newer v2 available')
  // With the plan beside the chat, Session details is drawn over the transcript's right side, the card's buttons
  await closeSessionDetails(window)
  await firstCard.getByRole('button', { name: 'Open Launch plan' }).click()
  await expect(window.getByTestId('artifact-version-label').first()).toHaveText('v1 of 2')
  let listed = await call<Listed[]>(window, 'listArtifacts', ws)
  expect(listed.map(a => a.name)).toEqual(['Launch plan'])

  // 3. A quick factual question: no artifact
  await sendPrompt(window, 'What does daysLeft return? P_QUESTION')
  await expect(transcriptMessage(window, 'It returns the number of days until the launch.')).toBeVisible({ timeout: 90_000 })
  await expect(cards).toHaveCount(2)
  expect(await call<Listed[]>(window, 'listArtifacts', ws)).toHaveLength(1)

  // 4. Seven kinds in one turn: each saved, drawn and checked once
  await sendPrompt(window, 'Make the launch deck, dashboard, budget, post, flow, retro board and countdown page P_KINDS')
  await expect(transcriptMessage(window, 'All seven are ready.')).toBeVisible({ timeout: 180_000 })
  listed = await call<Listed[]>(window, 'listArtifacts', ws)
  expect(listed).toHaveLength(1 + KINDS.length)
  for (const kind of KINDS) {
    const made = listed.find(a => a.name === kind.name)
    expect(made, kind.name).toBeTruthy()
    expect(made!.type).toBe(kind.type)
    expect(made!.currentVersion).toBe(1)
    const render = (await call<{ version: { check?: { render?: RenderRecord } } }>(window, 'getArtifactVersion', ws, made!.id, 1)).version.check?.render
    expect(render?.status, kind.name).toBe('checked')
    expect(render?.pictures, kind.name).toHaveLength(4)
    expect(render?.findings.map(f => f.kind), `${kind.name}: ${JSON.stringify(render?.findings)}`).toEqual([])
  }
  // The render check ran once per version: one "Render check of version" line per visual write
  const renderLines = toolResults.filter(text => text.includes('Render check of version'))
  expect(renderLines).toHaveLength(KINDS.length)
  expect(toolResults.some(text => text.includes('That update is the one fix pass'))).toBe(false)

  // Each opens in its own renderer, in light and dark
  for (const kind of KINDS) {
    const made = listed.find(a => a.name === kind.name)!
    await go(window, `artifacts/${made.id}`)
    const view = window.locator('[data-testid="artifact-view"][data-surface="viewer"]')
    await expect(view).toHaveAttribute('data-artifact-id', made.id)
    await expect(view).toHaveAttribute('data-renderer', 'registered')
    const content = view.getByTestId('artifact-content')
    await expect(content).toHaveAttribute('data-artifact-type', kind.type)
    await expect(content.locator('[data-art-state="invalid"], [data-art-state="empty"], [data-art-state="too-large"]')).toHaveCount(0)
    await window.waitForTimeout(400)
    await shot(window, `art51-${kind.type}-light`)
    await setTheme(app, 'dark')
    await window.waitForTimeout(400)
    await shot(window, `art51-${kind.type}-dark`)
    await setTheme(app, 'light')
  }

  // The limits: only the model was asked, and the folder is as it was
  const requests = await sentRequests(app)
  const model = new URL(llm!.baseUrl)
  const outside = requests.filter(url => /^(https?|wss?):/i.test(url) && !url.startsWith(model.origin))
  expect(outside, `Chromium requests outside the app and the model:\n${outside.join('\n')}`).toEqual([])
  const lines = readFileSync(netLog, 'utf8').split('\n').filter(Boolean).map(line => line.split(' '))
  const processes = new Set(lines.filter(([, kind]) => kind === 'start').map(([pid, , what]) => `${pid} ${what ?? ''}`))
  const leaving = lines.filter(([, kind, target]) => (kind === 'connect' || kind === 'fetch' || kind === 'dns') && !target!.startsWith('unix:') && !LOOPBACK.test(target!))
  const report = [...processes].join('\n') + '\n\n' + lines.filter(([, kind]) => kind !== 'start').map(line => line.join(' ')).join('\n')
  if (process.env.ART51_SHOTS) writeFileSync(join(process.env.ART51_SHOTS, 'art51-network-log.txt'), `${report}\n\nChromium requests:\n${requests.join('\n')}\n`)
  expect(leaving, `Node or Bun connects, fetches or lookups outside this machine:\n${leaving.map(l => l.join(' ')).join('\n')}`).toEqual([])
  // The hook saw the agent's requests to the model, so it covered the process that sends them
  const agentPids = new Set(lines.filter(([, kind, what]) => kind === 'start' && /pi-agent-server/.test(what ?? '')).map(([pid]) => pid))
  expect(agentPids.size, report).toBeGreaterThan(0)
  expect(lines.some(([pid, kind, target]) => agentPids.has(pid!) && (kind === 'connect' || kind === 'fetch') && target!.endsWith(`:${model.port}`)), report).toBe(true)
  expect(git('status', '--porcelain', '-uall')).toBe('')
  expect(pageErrors).toEqual([])
})
