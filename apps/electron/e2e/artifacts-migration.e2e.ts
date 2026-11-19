/**
 * Pages become html artifacts (ART-10, #243).
 *
 * A profile with three pages as the current release keeps them (static with a claude.ai
 * pointer, interactive with a grant, live with a refresh schedule and data) is started:
 * the app lists three html artifacts with the same ids, names and content, every page
 * opens from Pages and renders (the live one with its data), the claude.ai link still
 * shows, and pages/ is left as it was plus the marker. Then a scripted create_page makes
 * an html artifact, and a scripted write_page_data updates its data store and the page
 * open in a second window.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeToolCall, type FakeTurn } from './support/fake-llm-server'

const T = (name: string) => `mcp__session__${name}`
const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

const STATIC_HTML = '<!doctype html><html><body><h1>Release notes</h1><p>Version 2.4 is out.</p></body></html>'
const INTERACTIVE_HTML = '<!doctype html><html><body><h1>Issue maker</h1><button id="go">Create issue</button></body></html>'
/** Shows the snapshot's `status` from the host bridge, and follows data updates. */
const LIVE_HTML = `<!doctype html><html><body><h1>Build health</h1><p>Status: <span id="status">waiting</span></p>
<script>
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || msg.protocol !== 'craft-pages/v1') return;
    if (msg.type === 'init' || msg.type === 'data') {
      const snapshot = msg.payload && msg.payload.snapshot;
      document.getElementById('status').textContent = snapshot ? String(snapshot.kv.status) : 'no data';
    }
  });
  window.parent.postMessage({ protocol: 'craft-pages/v1', type: 'ready' }, '*');
</script></body></html>`

let llm: FakeLlmServer

const call = (name: string, args: Record<string, unknown>): FakeToolCall[] => [{ name: T(name), arguments: args }]

function turn(text: string): FakeToolCall[] | undefined {
  if (text.includes('PAGE_CREATE')) return call('create_page', { name: 'Team roster', kind: 'static', content: '<!doctype html><html><body><h1>Team roster</h1></body></html>' })
  if (text.includes('PAGE_DATA')) return call('write_page_data', { slug: 'build-health', set: { status: 'red' } })
  return undefined
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'Done with the page.' }
  if (last?.role !== 'user') return undefined
  const calls = turn(lastUserText(body))
  return calls ? { toolCalls: calls } : undefined
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

type Api = Record<string, (...args: any[]) => Promise<any>>

async function workspaceOf(window: Page): Promise<{ id: string; rootPath: string }> {
  return window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return { id: workspace.id, rootPath: workspace.rootPath }
  })
}

const listArtifacts = (window: Page, workspaceId: string) =>
  window.evaluate((id) => (window as unknown as { electronAPI: Api }).electronAPI.listArtifacts(id), workspaceId) as Promise<any[]>

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

function writeLegacyPage(root: string, slug: string, config: Record<string, unknown>, html: string, extra?: (dir: string) => void): void {
  const dir = join(root, 'pages', slug)
  mkdirSync(join(dir, 'data'), { recursive: true })
  writeFileSync(join(dir, 'page.json'), JSON.stringify({ ...config, slug }, null, 2))
  writeFileSync(join(dir, 'index.html'), html)
  extra?.(dir)
}

function seedThreePages(root: string): void {
  const now = Date.now()
  writeLegacyPage(root, 'release-notes', {
    schemaVersion: 1, id: 'page_aaaa1111', name: 'Release notes', description: 'Notes for the release.', kind: 'static',
    contentDigest: digest(STATIC_HTML), createdAt: now, updatedAt: now,
    claudeArtifact: { url: 'https://claude.ai/artifact/abc123', artifactId: 'abc123', publishedContentDigest: digest(STATIC_HTML), publishedAt: now, updatedAt: now },
  }, STATIC_HTML)
  writeLegacyPage(root, 'issue-maker', {
    schemaVersion: 1, id: 'page_bbbb2222', name: 'Issue maker', kind: 'interactive',
    contentDigest: digest(INTERACTIVE_HTML), createdAt: now, updatedAt: now,
    grants: [{ id: 'grant_1a2b3c4d', description: 'Create an issue', action: { kind: 'api', sourceSlug: 'github', method: 'POST', pathPattern: '/repos/.*/issues' }, contentDigest: digest(INTERACTIVE_HTML), createdAt: now, expiresAt: now + 30 * 86_400_000 }],
  }, INTERACTIVE_HTML)
  writeLegacyPage(root, 'build-health', {
    schemaVersion: 1, id: 'page_cccc3333', name: 'Build health', description: 'Live build status.', kind: 'live',
    contentDigest: digest(LIVE_HTML), createdAt: now, updatedAt: now,
    refresh: { cron: '0 */6 * * *', script: 'scripts/build-health.ts', runtime: 'bun' },
  }, LIVE_HTML, (dir) => {
    writeFileSync(join(dir, 'data', 'snapshot.json'), JSON.stringify({ version: 1, generatedAt: now, kv: { status: 'green' }, series: {} }))
  })
}

async function openPage(window: Page, name: string): Promise<void> {
  const back = window.getByRole('button', { name: 'Back to Pages', exact: true })
  if (await back.isVisible()) await back.click()
  else await window.getByRole('button', { name: 'Pages', exact: true }).first().click()
  await window.getByRole('button', { name, exact: true }).click()
  await expect(back).toBeVisible()
}

test('pages from the current release open as html artifacts, and the page tools still work (ART-10)', async ({ launch }) => {
  test.setTimeout(300_000)
  let running = await launch()
  await setUpFakeModel(running.window, llm)
  const workspace = await workspaceOf(running.window)
  await running.app.close()

  // The profile as the current release left it.
  seedThreePages(workspace.rootPath)
  const legacyBefore = readFileSync(join(workspace.rootPath, 'pages', 'issue-maker', 'page.json'), 'utf-8')

  running = await launch()
  const { window } = running
  await expect(window.getByRole('button', { name: 'Select Workspace', includeHidden: true })).toBeVisible()

  // Three html artifacts with the pages' ids, names and content.
  await expect.poll(async () => (await listArtifacts(window, workspace.id)).map(a => a.id).sort(), { timeout: 15_000 })
    .toEqual(['build-health', 'issue-maker', 'release-notes'])
  const artifacts = await listArtifacts(window, workspace.id)
  for (const a of artifacts) expect(a).toMatchObject({ type: 'html', currentVersion: 1 })
  expect(artifacts.find(a => a.id === 'release-notes')).toMatchObject({ name: 'Release notes', description: 'Notes for the release.' })
  const v1 = await window.evaluate(({ ws }) => (window as unknown as { electronAPI: Api }).electronAPI.getArtifactVersion(ws, 'build-health', 1), { ws: workspace.id })
  expect(v1.content).toBe(LIVE_HTML)
  expect(v1.config.provenance).toMatchObject({ place: 'chat', createdBy: 'agent' })
  expect(v1.version.changeNote).toBe('Moved from Pages')

  // Grants, schedule and data moved with them; pages/ is as it was plus the marker.
  const moved = (slug: string) => JSON.parse(readFileSync(join(workspace.rootPath, 'artifacts', slug, 'page.json'), 'utf-8'))
  expect(moved('issue-maker').grants[0].id).toBe('grant_1a2b3c4d')
  expect(moved('build-health').refresh.cron).toBe('0 */6 * * *')
  expect(existsSync(join(workspace.rootPath, 'artifacts', 'build-health', 'data', 'snapshot.json'))).toBe(true)
  expect(readFileSync(join(workspace.rootPath, 'pages', 'issue-maker', 'page.json'), 'utf-8')).toBe(legacyBefore)
  expect(existsSync(join(workspace.rootPath, 'pages', '.migrated-to-artifacts.json'))).toBe(true)

  // Each one opens and renders.
  await openPage(window, 'Release notes')
  await expect(window.frameLocator('iframe[title="Release notes"]').getByText('Version 2.4 is out.')).toBeVisible()
  // The claude.ai link is still there.
  await window.getByRole('button', { name: 'More', exact: true }).last().click()
  await expect(window.getByRole('menuitem', { name: 'Open Claude artifact' })).toBeVisible()
  await screenshot(window, 'art10-1-release-notes')
  await window.keyboard.press('Escape')

  await openPage(window, 'Issue maker')
  await expect(window.frameLocator('iframe[title="Issue maker"]').getByRole('button', { name: 'Create issue' })).toBeVisible()

  await openPage(window, 'Build health')
  await expect(window.frameLocator('iframe[title="Build health"]').locator('#status')).toHaveText('green')
  await screenshot(window, 'art10-2-build-health')

  // A second window keeps Build health open while the chat runs the page tools.
  const opened = running.app.waitForEvent('window')
  await window.evaluate(() => (window as unknown as { electronAPI: Api }).electronAPI.menuNewWindow())
  const second = await opened
  await second.waitForLoadState('domcontentloaded')
  await expect(second.getByRole('button', { name: 'Select Workspace', includeHidden: true })).toBeVisible()
  await openPage(second, 'Build health')
  const secondStatus = second.frameLocator('iframe[title="Build health"]').locator('#status')
  await expect(secondStatus).toHaveText('green')

  await startNewSession(window)
  // create_page makes an html artifact.
  const before = llm.requests.length
  await sendPrompt(window, 'PAGE_CREATE make the roster page')
  await expect.poll(() => llm.requests.slice(before).flatMap(r => toolResultTexts(r.body)).join('\n'), { timeout: 90_000 }).toContain('team-roster')
  await expect.poll(async () => (await listArtifacts(window, workspace.id)).find(a => a.id === 'team-roster')?.type, { timeout: 10_000 }).toBe('html')

  // write_page_data writes the artifact's data store and the open view follows.
  await sendPrompt(window, 'PAGE_DATA mark the build red')
  await expect(secondStatus).toHaveText('red', { timeout: 60_000 })
  const snapshot = JSON.parse(readFileSync(join(workspace.rootPath, 'artifacts', 'build-health', 'data', 'snapshot.json'), 'utf-8'))
  expect(snapshot.kv.status).toBe('red')
  await screenshot(second, 'art10-3-data-follows')
})
