/**
 * ART-75 (#317): an app artifact in each place an agent works, with a scripted model.
 *
 * The same small app (a class booking list: "Book a place" takes one off the places left) is made
 * in a plain chat, in a project's chat by its coordinator, in a thread the coordinator starts, and
 * in a scheduled task's run. In each place:
 *
 * - The model's first try does not build: the refusal goes back to it with the line and column,
 *   nothing is written, and its fix is the one version, with its built page kept beside it.
 * - The artifact records where it was made (`chat`, `project-chat`, `thread`, `scheduled`).
 * - The viewer draws the built page (never the TSX) in the sandboxed frame, and the app runs: a
 *   click books a place.
 * - It exports to each of its formats (HTML: the built page, offline; PDF; the `.tsx` source).
 * - Deleting it removes it and its built pages.
 *
 * The whole run is offline except for the fake model: every request of the app's session that
 * would leave this machine is cancelled and logged, and none may come from an artifact frame.
 *
 * Other app cases have their own suites: Settings and "Types allowed" (artifacts-app-type), the
 * panel, card, Code view, runtime error and Ask to fix (artifacts-app-viewer), rows with consent
 * (artifacts-app-data), @nexgile/ui (artifacts-app-ui). Share, import and compare come with ART-74
 * (#316). Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { currentWorkspace, listArtifactsViaRpc, navigateTo, openArtifactPage, readExport, readVersionFromDisk, setAppTheme, type WorkspaceRef } from './support/artifacts'
import type { ArtifactConfig } from '@nexgile/core/types'

const APP = `import { useState } from 'react'

export default function App() {
  const [left, setLeft] = useState(12)
  return (
    <main className="ui-container ui-container--narrow" style={{ paddingBlock: '32px' }}>
      <h1>Spin class</h1>
      <p>Monday 7am. Places left: <strong data-testid="left">{left}</strong></p>
      <button type="button" className="ui-btn ui-btn--primary" disabled={left === 0} onClick={() => setLeft(left - 1)}>Book a place</button>
    </main>
  )
}
`
/** The same app with a typo in a closing tag, as a model might write it first. */
const BROKEN = APP.replace('</strong>', '</strng>')

/** What each place's request carries, so the scripted model knows where it is. */
const MARK = { chat: 'APP_IN_CHAT', 'project-chat': 'APP_IN_PROJECT_CHAT', thread: 'APP_THREAD_TASK', scheduled: 'APP_SCHEDULED' } as const
type Place = keyof typeof MARK

let llm: FakeLlmServer

/** The id the latest create_artifact result named. */
function artifactIdIn(body: any): string | undefined {
  for (const text of toolResultTexts(body).reverse()) {
    try {
      const json = JSON.parse(text)
      if (typeof json?.id === 'string') return json.id
    } catch { /* not a write result */ }
  }
  return undefined
}

/** Makes the app: the broken try first, the fix when the build refuses it; then `after` once it is saved. */
function makeApp(body: any, place: Place, after: (id: string) => FakeTurn): FakeTurn | undefined {
  const create = offeredToolName(body, /create_artifact$/)
  if (!create) return { content: `No create_artifact offered in ${place}.` }
  const call = (content: string): FakeTurn => ({ toolCalls: [{ name: create, arguments: { type: 'app', name: `Spin class (${place})`, description: 'Book a place in the Monday spin class.', icon: 'calendar', content } }] })
  if (lastMessageRole(body) === 'user') return call(BROKEN)
  if (lastMessageRole(body) !== 'tool') return undefined
  const result = toolResultTexts(body).at(-1) ?? ''
  if (result.includes('The app does not build')) return call(APP)
  const id = artifactIdIn(body)
  return id ? after(id) : { content: `Result: ${result.slice(0, 300)}` }
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const all = allMessagesText(body)
  const startThread = offeredToolName(body, /start_thread$/)
  const report = offeredToolName(body, /report_to_project$/)
  if (startThread) {
    // The coordinator: only the person's latest event counts
    const text = lastUserText(body)
    const event = text.slice(Math.max(0, text.lastIndexOf('<event source="person"')))
    const calls = ((body.messages ?? []) as any[]).filter(m => m.role === 'assistant' && m.tool_calls?.length)
    if (lastMessageRole(body) === 'tool' && calls.at(-1)?.tool_calls.at(-1)?.function?.name === startThread) return { content: 'NO_REPLY' }
    if (all.includes(MARK['project-chat']) && (event.includes(MARK['project-chat']) || lastMessageRole(body) === 'tool')) {
      return makeApp(body, 'project-chat', () => ({ content: 'The spin class app is ready.' }))
    }
    if (lastMessageRole(body) === 'user' && event.includes('APP_IN_A_THREAD')) {
      return { toolCalls: [{ name: startThread, arguments: { title: 'Spin class app', task: `Build the spin class booking app as an app artifact and report it. ${MARK.thread}` } }] }
    }
    return { content: 'NO_REPLY' }
  }
  if (report) {
    if (!all.includes(MARK.thread)) return undefined
    if (lastMessageRole(body) === 'tool' && /Report recorded/.test(toolResultTexts(body).at(-1) ?? '')) return { content: 'Reported.' }
    return makeApp(body, 'thread', id => ({ toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Made the spin class app.', did: 'Built the app.', artifacts: [id] } }] }))
  }
  if (all.includes(MARK.scheduled)) return makeApp(body, 'scheduled', () => ({ content: 'Made the app.' }))
  if (all.includes(MARK.chat)) return makeApp(body, 'chat', () => ({ content: 'Made the app.' }))
  return { content: 'Noted.' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok', respond: responder })
})

test.afterEach(async () => {
  // Keep what the scripted model saw and answered, to read a failure from
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) {
    const lines = llm.requests.filter(r => Array.isArray(r.body?.tools) && r.body.tools.length).map(r => ({
      offered: offeredToolName(r.body, /start_thread$/) ? 'coordinator' : offeredToolName(r.body, /report_to_project$/) ? 'thread' : 'chat',
      last: lastMessageRole(r.body),
      user: lastUserText(r.body).slice(-200),
      result: (toolResultTexts(r.body).at(-1) ?? '').slice(0, 300),
    }))
    writeFileSync(join(dir, 'model-requests.json'), JSON.stringify(lines, null, 2))
  }
  await llm.close()
})

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** Cancels every request of the app's session that would leave this machine, and logs each with its frame. */
async function watchNetwork(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ session }) => {
    const g = globalThis as unknown as { __art75?: Array<{ url: string; frame: string; cancelled: boolean }> }
    g.__art75 = []
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      let outside = false
      try {
        const url = new URL(details.url)
        outside = /^(https?|wss?|ftp):$/.test(url.protocol) && !/^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(url.hostname)
      } catch {
        // Not a URL: let it through as the app would
      }
      if (/^(https?|wss?|ftp):/i.test(details.url)) {
        let frame = ''
        try { frame = details.frame?.name ?? '' } catch { /* the frame went away */ }
        g.__art75!.push({ url: details.url, frame, cancelled: outside })
      }
      callback({ cancel: outside })
    })
  })
  // The log works: a request the window makes to the network is seen, and cancelled
  const window = await app.firstWindow()
  await window.evaluate(() => fetch('https://example.com/art75-network-probe').catch(() => undefined))
  await expect.poll(async () => (await networkSeen(app)).some(r => r.url.includes('art75-network-probe') && r.cancelled)).toBe(true)
}

const networkSeen = (app: ElectronApplication) =>
  app.evaluate(() => [...((globalThis as unknown as { __art75?: Array<{ url: string; frame: string; cancelled: boolean }> }).__art75 ?? [])])

const api = <T>(window: Page, method: string, ...args: unknown[]): Promise<T> =>
  window.evaluate(async ({ method, args }) => {
    const electronAPI = (globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI
    return electronAPI[method]!(...args)
  }, { method, args }) as Promise<T>

const appOf = (artifacts: ArtifactConfig[], place: Place) => artifacts.find(a => a.type === 'app' && a.name === `Spin class (${place})`)

/** The checks every place shares: one built version, the viewer runs it, each export, then delete. */
async function checkApp(app: ElectronApplication, window: Page, ws: WorkspaceRef, home: string, place: Place): Promise<ArtifactConfig> {
  const artifact = appOf(await listArtifactsViaRpc(window, ws), place)!
  expect(artifact, `the app made in ${place}`).toBeTruthy()
  expect(artifact.provenance.place).toBe(place)

  // The build refused the broken try with its line and column; the fix is the one version
  const refused = llm.requests.filter(r => allMessagesText(r.body).includes(MARK[place])).flatMap(r => toolResultTexts(r.body)).find(t => t.includes('The app does not build'))
  expect(refused, `${place}: the model was told the app does not build`).toBeTruthy()
  expect(refused).toMatch(/line \d+/i)
  expect(artifact.currentVersion).toBe(1)
  const folder = join(ws.rootPath, 'artifacts', artifact.id)
  expect(readdirSync(join(folder, 'versions')).filter(n => /^\d{4}$/.test(n))).toEqual(['0001'])
  expect(readVersionFromDisk(ws, artifact.id, 1).content).toBe(APP)
  const built = readFileSync(join(folder, 'built', 'v1.html'), 'utf8')
  expect(built).toMatch(/^<!doctype html>/i)
  expect(built).not.toContain("from 'react'")

  // The viewer draws the built page, and the app runs
  const view = await openArtifactPage(window, artifact.id)
  const content = view.getByTestId('artifact-content')
  await expect(content).toHaveAttribute('data-artifact-type', 'app')
  const frame = view.frameLocator('[data-artifact-app] iframe[name^="nexgile-artifact-"]')
  await expect(frame.locator('h1')).toHaveText('Spin class', { timeout: 30_000 })
  await expect(view.locator('[data-artifact-app] iframe')).toHaveAttribute('sandbox', 'allow-scripts allow-forms')
  await expect(frame.getByTestId('left')).toHaveText('12')
  await frame.getByRole('button', { name: 'Book a place' }).click()
  await expect(frame.getByTestId('left')).toHaveText('11')
  await expect(view.getByTestId('artifact-app-error')).toHaveCount(0)
  for (const theme of ['light', 'dark'] as const) {
    await setAppTheme(app, window, theme)
    await window.waitForTimeout(300)
    await screenshot(window, `art75-${place}-viewer-${theme}`)
  }
  await setAppTheme(app, window, 'light')

  // Each export format
  const out = join(home, 'exports', place)
  const exported: Record<string, string> = {}
  for (const format of ['html', 'pdf', 'file']) {
    const dir = join(out, format)
    mkdirSync(dir, { recursive: true })
    await api(window, 'exportArtifact', ws.id, { id: artifact.id, format, destination: 'folder', folder: dir })
    const [file] = readdirSync(dir)
    expect(file, `${place}: ${format} export wrote a file`).toBeTruthy()
    exported[format] = join(dir, file!)
  }
  const html = readFileSync(exported.html!, 'utf8')
  expect(html).toMatch(/^<!doctype html>/i)
  expect(html).toContain('Spin class')
  expect(html).not.toMatch(/<script[^>]+src=["']https?:/i)
  expect(readExport(exported.pdf!, 'pdf').pages).toBeGreaterThanOrEqual(1)
  expect(exported.file!.endsWith('.tsx')).toBe(true)
  expect(readFileSync(exported.file!, 'utf8')).toBe(APP)
  return artifact
}

async function deleteApp(window: Page, ws: WorkspaceRef, artifact: ArtifactConfig): Promise<void> {
  await api(window, 'deleteArtifact', ws.id, artifact.id)
  await expect.poll(async () => (await listArtifactsViaRpc(window, ws)).some(a => a.id === artifact.id)).toBe(false)
  expect(existsSync(join(ws.rootPath, 'artifacts', artifact.id, 'built', 'v1.html'))).toBe(false)
}

test('ART-75: an app in a chat, a project chat, a thread and a scheduled run: built after one refused try, runs, exports, deletes, offline', async ({ launch, profile }) => {
  test.setTimeout(600_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await watchNetwork(app)
  await setUpFakeModel(window, llm)
  const ws = await currentWorkspace(window)
  await window.evaluate(async (wsId) => {
    const electronAPI = (globalThis as unknown as { electronAPI: any }).electronAPI
    await electronAPI.updateWorkspaceSetting(wsId, 'permissionMode', 'allow-all')
    await electronAPI.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
  }, ws.id)

  // ── A plain chat ──
  await startNewSession(window)
  await sendPrompt(window, `Build a spin class booking app ${MARK.chat}`)
  await expect.poll(async () => !!appOf(await listArtifactsViaRpc(window, ws), 'chat'), { timeout: 90_000 }).toBe(true)
  await screenshot(window, 'art75-chat')
  const inChat = await checkApp(app, window, ws, profile.home, 'chat')

  // ── A project chat: the coordinator makes it ──
  // A git folder, so a thread has a worktree to work in
  const repo = join(profile.home, 'code', 'gym')
  mkdirSync(repo, { recursive: true })
  const git = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
  git(['init', '-q', '-b', 'main'])
  git(['config', 'user.email', 'dev@example.com'])
  git(['config', 'user.name', 'Dev'])
  writeFileSync(join(repo, 'README.md'), '# Gym\n')
  git(['add', '.'])
  git(['commit', '-qm', 'init'])
  const project = await window.evaluate(async ({ wsId, repo }) => {
    const electronAPI = (globalThis as unknown as { electronAPI: any }).electronAPI
    const made = await electronAPI.createProject(wsId, { name: 'Brightside Gym', workingDirectory: repo })
    return { id: made.id as string, slug: made.slug as string }
  }, { wsId: ws.id, repo })
  await window.evaluate(async ({ wsId, slug }) => {
    await (globalThis as unknown as { electronAPI: any }).electronAPI.threads.updateProjectSettings(wsId, slug, { statusBoard: false, startPolicy: 'start' })
  }, { wsId: ws.id, slug: project.slug })
  await navigateTo(window, `projects/project/${project.slug}`)
  const input = window.getByTestId('project-chat-input')
  await expect(input).toBeVisible({ timeout: 30_000 })
  const trust = window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' })
  await trust.waitFor({ timeout: 10_000 }).then(() => trust.click()).catch(() => {})
  await input.fill(`Build the spin class booking app here ${MARK['project-chat']}`)
  await input.press('Enter')
  await expect.poll(async () => !!appOf(await listArtifactsViaRpc(window, ws), 'project-chat'), { timeout: 120_000 }).toBe(true)
  await screenshot(window, 'art75-project-chat')
  const inProjectChat = await checkApp(app, window, ws, profile.home, 'project-chat')
  expect(inProjectChat.provenance.projectId).toBe(project.id)
  expect(inProjectChat.owner.kind).toBe('coordinator')

  // ── A thread the coordinator starts ──
  await navigateTo(window, `projects/project/${project.slug}`)
  await expect(input).toBeVisible({ timeout: 30_000 })
  await input.fill('Please build it in a thread APP_IN_A_THREAD')
  await input.press('Enter')
  await expect.poll(async () => !!appOf(await listArtifactsViaRpc(window, ws), 'thread'), { timeout: 180_000 }).toBe(true)
  const report = window.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'Made the spin class app.' })
  await expect(report).toHaveAttribute('data-outcome', 'finished', { timeout: 90_000 })
  await expect(report.getByTestId('thread-report-artifacts').getByTestId('artifact-card')).toHaveCount(1)
  await screenshot(window, 'art75-thread-report')
  const inThread = await checkApp(app, window, ws, profile.home, 'thread')
  expect(inThread.provenance.projectId).toBe(project.id)
  expect(inThread.provenance.threadId).toBeTruthy()

  // ── A scheduled task's run ──
  writeFileSync(join(ws.rootPath, 'automations.json'), JSON.stringify({
    version: 2,
    automations: { SchedulerTick: [{ name: 'Spin class app', cron: '* * * * *', permissionMode: 'allow-all', actions: [{ type: 'prompt', prompt: `Build the spin class booking app ${MARK.scheduled}` }] }] },
  }, null, 2))
  await expect.poll(async () => !!appOf(await listArtifactsViaRpc(window, ws), 'scheduled'), { timeout: 180_000, intervals: [3000] }).toBe(true)
  writeFileSync(join(ws.rootPath, 'automations.json'), JSON.stringify({ version: 2, automations: {} }, null, 2))
  const scheduled = await checkApp(app, window, ws, profile.home, 'scheduled')

  // Delete each: gone from the list, with its built page
  for (const artifact of [inChat, inProjectChat, inThread, scheduled]) await deleteApp(window, ws, artifact)

  // Nothing an artifact frame asked for left this machine (the probe is the window's own)
  const network = await networkSeen(app)
  expect(network.filter(r => r.frame.startsWith('nexgile-artifact-')).map(r => r.url), 'requests from an artifact frame').toEqual([])
  expect(network.filter(r => r.cancelled && !r.url.includes('art75-network-probe')).map(r => `${r.frame || 'app'}: ${r.url}`), 'requests that would leave this machine').toEqual([])
  expect(pageErrors).toEqual([])
})
