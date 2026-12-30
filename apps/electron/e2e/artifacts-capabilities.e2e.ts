/**
 * ART-45 (#278): page capabilities with consent, in the artifact viewer.
 *
 * - A checklist page that saves itself: opening it asks nothing; ticking an item asks once; after
 *   Allow it saves v2 written by the person, without the viewer's script; a reload shows the
 *   ticked item; the next tick saves v3 without asking.
 * - Don't allow: the page keeps working read-only (`artifact.read` still answers), is not asked
 *   again, and asks again only after Reset in the Permissions tab.
 * - `downloads.offer`: asked once, then a Save dialog per file writes it; Cancel writes nothing.
 * - A capability the page did not declare is refused with `not_declared`, and nothing is asked.
 *
 * ART-46 (#279), with a scripted model on the Pi backend:
 * - A bug tracker the agent made keeps rows: reading them asks nothing; the first add asks once;
 *   the row shows in the page (drawn by `db.watch`) and in a scripted `read_rows`, as data.
 * - A `write_rows` of 3 ops with one invalid applies none; a 65 KB row is refused naming the limit.
 * - A row added from another view, or by the agent, reaches the open page within 1 s.
 * - `files`: asked once; the listing has no `.env` or `keys/`; `files.read('.env')` answers
 *   `not_found`; a report reads as bytes. The rows survive a restart.
 *
 * Set ART45_SHOTS to a folder to keep screenshots.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeToolCall, type FakeTurn } from './support/fake-llm-server'
import { scanAccessibility, formatViolations } from './support/axe'
import { setAppTheme } from './support/artifacts'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

const checklist = (capabilities: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="nexgile-capabilities" content="${capabilities}">
<title>Packing list</title>
<style>
  :root { color-scheme: light dark; --paper: #fbfcfb; --ink: #172120; }
  @media (prefers-color-scheme: dark) { :root { --paper: #121716; --ink: #e5ecea; } }
  body { margin: 0; padding: 16px; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, sans-serif; }
  button { font: inherit; }
</style>
</head>
<body>
<h1>Packing list</h1>
<ul>
  <li><label><input type="checkbox" id="passport"> Passport</label></li>
  <li><label><input type="checkbox" id="charger"> Charger</label></li>
</ul>
<p><button type="button" id="read">Read saved</button> <button type="button" id="export">Download list</button></p>
<p id="status" role="status"></p>
<script>
  // Not "status": a global var of that name is window.status, a string
  var line = document.getElementById('status');
  var tries = 0;
  function show(text) { line.textContent = text + ' #' + (++tries); }
  document.querySelectorAll('input[type=checkbox]').forEach(function (box) {
    box.addEventListener('change', function () {
      if (box.checked) box.setAttribute('checked', ''); else box.removeAttribute('checked');
      if (!window.nexgile) return show('no bridge');
      window.nexgile.artifact.publish().then(function (saved) { show('saved v' + saved.version); }, function (error) { show('not saved: ' + error.code); });
    });
  });
  document.getElementById('read').addEventListener('click', function () {
    window.nexgile.artifact.read().then(function (page) { show('read v' + page.version + ' ' + page.name); }, function (error) { show('read: ' + error.code); });
  });
  document.getElementById('export').addEventListener('click', function () {
    var packed = Array.prototype.map.call(document.querySelectorAll('input[type=checkbox]'), function (box) { return box.id + ',' + box.checked; });
    window.nexgile.downloads.offer({ name: 'packing.csv', mime: 'text/csv', bytes: new TextEncoder().encode('item,packed\\n' + packed.join('\\n')) })
      .then(function () { show('offered'); }, function (error) { show('offer: ' + error.code); });
  });
</script>
</body>
</html>`

async function workspace(window: Page): Promise<string> {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.getWindowWorkspace()) as string
  })
}

async function seedPage(window: Page, ws: string, name: string, content: string): Promise<string> {
  return window.evaluate(async ({ ws, name, content }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const created = await api.createArtifact(ws, { type: 'html', name, description: 'A list to tick off before the trip.', icon: 'list', content })
    return created.id
  }, { ws, name, content })
}

async function open(window: Page, id: string): Promise<void> {
  await window.evaluate((id) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, id)
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id)
}

async function versions(window: Page, ws: string, id: string): Promise<Array<{ n: number; author: string; changeNote?: string }>> {
  return window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.listArtifactVersions(ws, id)).map(v => ({ n: v.n, author: v.author, changeNote: v.changeNote }))
  }, { ws, id })
}

async function versionText(window: Page, ws: string, id: string, n: number): Promise<string> {
  return window.evaluate(async ({ ws, id, n }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const result = await api.getArtifactVersion(ws, id, n)
    return 'error' in result ? '' : result.content
  }, { ws, id, n })
}

const frame = (window: Page) => window.frameLocator('[data-artifact-html] iframe')
const question = (window: Page) => window.getByTestId('artifact-capability-question')

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART45_SHOTS
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

async function answerSaveDialog(app: ElectronApplication, target: string | null): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => (target ? { canceled: false, filePath: target } : { canceled: true, filePath: undefined })) as unknown as typeof dialog.showSaveDialog
  }, target)
}

test('ART-45: a checklist asks once on its first save, saves v2 as the person, and a reload shows the tick', async ({ launch }) => {
  test.setTimeout(180_000)
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspace(window)
  const id = await seedPage(window, ws, 'Packing list', checklist('artifact downloads'))
  await open(window, id)

  // Opening asks nothing; the bridge is there
  await expect(window.locator('[data-artifact-html]')).toHaveAttribute('data-capabilities', 'artifact downloads')
  await expect(frame(window).locator('#passport')).toBeVisible()
  await window.waitForTimeout(500)
  await expect(question(window)).toHaveCount(0)

  // The first save asks, naming the page and what it wants
  await frame(window).locator('#passport').check()
  await expect(question(window)).toBeVisible()
  await expect(question(window)).toHaveAttribute('data-capability', 'artifact')
  await expect(question(window)).toContainText('Packing list')
  await expect(question(window).getByTestId('artifact-capability-deny')).toBeFocused()
  const violations = await scanAccessibility(window, '[data-testid="artifact-capability-question"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await shot(window, 'art45-question-light')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(question(window)).toHaveCount(0)

  // v2, written by the person, holds the tick and not the viewer's script
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 20_000 })
  const saved = await versions(window, ws, id)
  expect(saved.map(v => v.n)).toEqual([1, 2])
  expect(saved[1]).toMatchObject({ author: 'user', changeNote: 'Saved by the page' })
  const v2 = await versionText(window, ws, id, 2)
  expect(v2).toMatch(/id="passport" checked=""/)
  expect(v2).not.toContain('data-nexgile-capabilities')
  expect(v2).not.toContain('nexgile-capabilities/v1')

  // Opened again, the page shows the ticked item
  await window.evaluate(() => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: 'artifacts' }, bubbles: true }))
  })
  await expect(window.getByTestId('artifact-view')).toHaveCount(0)
  await open(window, id)
  await expect(frame(window).locator('#passport')).toBeChecked()
  await expect(frame(window).locator('#charger')).not.toBeChecked()

  // The next save is not asked. As below, a frame drawn again just after opening can drop the tick (windows-latest,
  // Tests run 48772606866: "Clicking the checkbox did not change its state"), so tick again in the frame that stays
  await expect(async () => {
    await frame(window).locator('#charger').check({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v3 of 3', { timeout: 20_000 })
  await expect(question(window)).toHaveCount(0)
  expect(await versionText(window, ws, id, 3)).toMatch(/id="charger" checked=""/)

  // Permissions lists both, with the answers
  await window.getByRole('tab', { name: 'Permissions' }).click()
  const permissions = window.getByTestId('artifact-permissions')
  await expect(permissions.locator('[data-capability="artifact"]')).toHaveAttribute('data-state', 'allowed')
  await expect(permissions.locator('[data-capability="downloads"]')).toHaveAttribute('data-state', 'ask')
  const panelViolations = await scanAccessibility(window, '[data-testid="artifact-permissions"]')
  expect(panelViolations, formatViolations(panelViolations)).toEqual([])
  await shot(window, 'art45-permissions-light')

  expect(pageErrors).toEqual([])
})

test('ART-45: Don\'t allow keeps the page read-only and asks again only after Reset in Permissions', async ({ launch }) => {
  test.setTimeout(180_000)
  const { window, app } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspace(window)
  const id = await seedPage(window, ws, 'Packing list', checklist('artifact downloads'))
  await open(window, id)

  await frame(window).locator('#passport').check()
  await expect(question(window)).toBeVisible()
  await question(window).getByTestId('artifact-capability-deny').click()
  await expect(frame(window).locator('#status')).toHaveText('not saved: not_granted #1')
  // Not asked again: the next save is refused at once
  await frame(window).locator('#charger').check()
  await expect(frame(window).locator('#status')).toHaveText('not saved: not_granted #2')
  await expect(question(window)).toHaveCount(0)
  expect((await versions(window, ws, id)).length).toBe(1)
  // Reading still works
  await frame(window).locator('#read').click()
  await expect(frame(window).locator('#status')).toHaveText('read v1 Packing list #3')

  // Reset in Permissions, and the page asks again
  await window.getByRole('tab', { name: 'Permissions' }).click()
  const row = window.getByTestId('artifact-permissions').locator('[data-capability="artifact"]')
  await expect(row).toHaveAttribute('data-state', 'denied')
  await row.getByTestId('artifact-permission-reset').click()
  await expect(row).toHaveAttribute('data-state', 'ask')

  // Dark theme: the tab and the question read in dark too
  await setAppTheme(app, window, 'dark')
  await shot(window, 'art45-permissions-dark')
  await window.getByRole('tab', { name: 'Preview' }).click()
  // The page ran on behind the tab: what the person ticked is still there, though nothing was saved
  await expect(frame(window).locator('#passport')).toBeChecked()
  await expect(frame(window).locator('#status')).toHaveText('read v1 Packing list #3')
  // Chromium passes a press on to the frame of a page only when it has drawn it again, some hundredths of a second after the tab: one
  // that comes before reaches nothing. No person is that quick, so the test presses once more
  await expect(async () => { await frame(window).locator('#passport').uncheck({ timeout: 2_000 }) }).toPass({ timeout: 20_000 })
  await expect(question(window)).toBeVisible()
  await shot(window, 'art45-question-dark')
  const violations = await scanAccessibility(window, '[data-testid="artifact-capability-question"]')
  expect(violations, formatViolations(violations)).toEqual([])
  // Escape answers no
  await window.keyboard.press('Escape')
  await expect(question(window)).toHaveCount(0)
  await expect(frame(window).locator('#status')).toHaveText('not saved: not_granted #4')
  expect((await versions(window, ws, id)).length).toBe(1)
  await setAppTheme(app, window, 'light')
})

test('a page that runs keeps what the person did in it while they answer in Permissions or look at History', async ({ launch }) => {
  const { window, app } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspace(window)
  const folder = test.info().outputPath('saved')
  mkdirSync(folder, { recursive: true })
  await open(window, await seedPage(window, ws, 'Packing list', checklist('downloads')))

  await frame(window).locator('#passport').check()
  await answerSaveDialog(app, join(folder, 'packing.csv'))
  await frame(window).locator('#export').click()
  await question(window).getByTestId('artifact-capability-deny').click()
  await expect(frame(window).locator('#status')).toHaveText(/^offer: not_granted #\d$/)

  // The page says where to allow it; the tick is still there after the way to Permissions and back
  await window.getByRole('tab', { name: 'Permissions' }).click()
  await expect(window.getByTestId('artifact-content')).toBeHidden()
  await window.getByTestId('artifact-permissions').getByRole('button', { name: 'Allow', exact: true }).click()
  await window.getByRole('tab', { name: 'History' }).click()
  await window.getByRole('tab', { name: 'Preview' }).click()
  await expect(frame(window).locator('#passport')).toBeChecked()
  await frame(window).locator('#export').click()
  await expect(frame(window).locator('#status')).toHaveText(/^offered #\d$/)
  expect(readFileSync(join(folder, 'packing.csv'), 'utf-8')).toBe('item,packed\npassport,true\ncharger,false')
})

test('ART-45: a file is offered through a Save dialog, Cancel writes nothing, and an undeclared capability is refused unasked', async ({ launch }) => {
  test.setTimeout(180_000)
  const { window, app } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspace(window)
  const folder = test.info().outputPath('saved')
  mkdirSync(folder, { recursive: true })
  const id = await seedPage(window, ws, 'Packing list', checklist('artifact downloads'))
  await open(window, id)

  await answerSaveDialog(app, join(folder, 'packing.csv'))
  await frame(window).locator('#export').click()
  await expect(question(window)).toHaveAttribute('data-capability', 'downloads')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(frame(window).locator('#status')).toHaveText('offered #1')
  expect(readFileSync(join(folder, 'packing.csv'), 'utf-8')).toBe('item,packed\npassport,false\ncharger,false')

  // Cancel writes nothing (and is not asked again)
  await answerSaveDialog(app, null)
  await frame(window).locator('#export').click()
  await expect(frame(window).locator('#status')).toHaveText('offer: cancelled #2')
  await expect(question(window)).toHaveCount(0)
  expect(readdirSync(folder)).toEqual(['packing.csv'])

  // A page that declared only `artifact` cannot offer files: refused, nothing asked
  const other = await seedPage(window, ws, 'Packing list two', checklist('artifact'))
  await open(window, other)
  await expect(window.locator('[data-artifact-html]')).toHaveAttribute('data-capabilities', 'artifact')
  await answerSaveDialog(app, join(folder, 'never.csv'))
  // A frame drawn again just after opening drops the answer to a click made before: click again
  await expect(async () => {
    await frame(window).locator('#export').click({ timeout: 2_000 })
    await expect(frame(window).locator('#status')).toHaveText(/^offer: not_declared #\d$/, { timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await expect(question(window)).toHaveCount(0)
  expect(existsSync(join(folder, 'never.csv'))).toBe(false)
  // And a page with no declaration gets no bridge at all
  const bare = await seedPage(window, ws, 'Plain packing list', checklist('none'))
  await open(window, bare)
  await expect(frame(window).locator('#passport')).toBeVisible()
  // As above: a frame drawn again just after opening loses the tick (windows-latest, Tests run 48772606866, both
  // attempts: "Clicking the checkbox did not change its state"), so tick again in the frame that stays
  await expect(async () => {
    await frame(window).locator('#passport').check({ timeout: 2_000 })
    await expect(frame(window).locator('#status')).toHaveText('no bridge #1', { timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await expect(question(window)).toHaveCount(0)
})

// ============================================================================
// ART-46: rows a page keeps, and the project's files
// ============================================================================

const TRACKER = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="nexgile-capabilities" content="db files">
<title>Bug tracker</title>
<style>
  :root { color-scheme: light dark; --paper: #fbfcfb; --ink: #172120; --line: #d5dcda; }
  @media (prefers-color-scheme: dark) { :root { --paper: #121716; --ink: #e5ecea; --line: #34403e; } }
  body { margin: 0; padding: 16px; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, sans-serif; }
  button, input { font: inherit; }
  li { border-bottom: 1px solid var(--line); padding: 4px 0; }
  pre { white-space: pre-wrap; }
</style>
</head>
<body>
<main>
<h1>Bug tracker</h1>
<p id="count">Loading</p>
<p><label for="title">Bug</label> <input id="title"> <button type="button" id="add">Add bug</button></p>
<ul id="bugs"></ul>
<p><button type="button" id="files">List files</button> <button type="button" id="env">Read .env</button> <button type="button" id="csv">Read test report</button></p>
<p id="status" role="status"></p>
<pre id="listing"></pre>
</main>
<script>
  var line = document.getElementById('status');
  var tries = 0;
  function show(text) { line.textContent = text + ' #' + (++tries); }
  function draw(rows) {
    var list = document.getElementById('bugs');
    list.textContent = '';
    rows.forEach(function (row) {
      var item = document.createElement('li');
      item.textContent = row.data && row.data.title;
      item.setAttribute('data-by', row.by);
      list.appendChild(item);
    });
    document.getElementById('count').textContent = rows.length + ' open';
  }
  if (window.nexgile) {
    window.nexgile.db.watch('bugs', draw).then(function () { document.body.setAttribute('data-watching', ''); }, function (error) { show('watch: ' + error.code); });
  }
  document.getElementById('add').addEventListener('click', function () {
    var title = document.getElementById('title').value;
    window.nexgile.db.add('bugs', { title: title, open: true }).then(function () { show('added'); }, function (error) { show('add: ' + error.code); });
  });
  document.getElementById('files').addEventListener('click', function () {
    window.nexgile.files.list({ recursive: true }).then(function (listed) {
      document.getElementById('listing').textContent = listed.entries.map(function (entry) { return entry.path; }).join(',');
      show('listed');
    }, function (error) { show('list: ' + error.code); });
  });
  document.getElementById('env').addEventListener('click', function () {
    window.nexgile.files.read('.env').then(function () { show('read .env'); }, function (error) { show('env: ' + error.code); });
  });
  document.getElementById('csv').addEventListener('click', function () {
    window.nexgile.files.read('reports/tests.csv').then(function (file) {
      document.getElementById('listing').textContent = new TextDecoder().decode(file.bytes);
      show('read report');
    }, function (error) { show('report: ' + error.code); });
  });
</script>
</body>
</html>`

let rowsLlm: FakeLlmServer | undefined
/** The tracker's id once the agent made it (the scripted calls after that name it). */
let trackerId = ''

const T46 = (name: string) => `mcp__session__${name}`
const call46 = (name: string, args: Record<string, unknown>): FakeToolCall[] => [{ name: T46(name), arguments: args }]

function rowsTurn(text: string): FakeToolCall[] | undefined {
  if (text.includes('ART_TRACKER')) return call46('create_artifact', { type: 'html', name: 'Bug tracker page', description: 'The open bugs of this project.', icon: 'bug', content: TRACKER })
  if (text.includes('ART_READ_ROWS')) return call46('read_rows', { id: trackerId, collection: 'bugs' })
  if (text.includes('ART_WRITE_BAD')) return call46('write_rows', {
    id: trackerId,
    ops: [
      { add: { collection: 'bugs', data: { title: 'Should not land', open: true } } },
      { set: { collection: 'bugs', id: 'b-2', data: { title: 'Nor this', open: true } } },
      { update: { collection: 'bugs', id: 'no-such-row', data: { open: false } } },
    ],
  })
  if (text.includes('ART_BIG_ROW')) return call46('write_rows', { id: trackerId, ops: [{ add: { collection: 'bugs', data: { title: 'Huge', notes: 'x'.repeat(65 * 1024) } } }] })
  if (text.includes('ART_WRITE_ROWS')) return call46('write_rows', { id: trackerId, ops: [{ add: { collection: 'bugs', data: { title: 'Typo in the footer', open: true } } }] })
  return undefined
}

function rowsResponder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'Done with the rows.' }
  if (last?.role !== 'user') return undefined
  const calls = rowsTurn(lastUserText(body))
  return calls ? { toolCalls: calls } : undefined
}

/** Sends a prompt and returns the tool result the model got for it. */
async function scripted(window: Page, llm: FakeLlmServer, prompt: string, expected: string | RegExp): Promise<string> {
  const before = llm.requests.length
  const result = () => {
    // Only a request that answers a tool call of this turn (older results stay in the history)
    const withResults = llm.requests.slice(before).filter(r => {
      const messages: any[] = Array.isArray(r.body?.messages) ? r.body.messages : []
      return messages[messages.length - 1]?.role === 'tool'
    })
    return toolResultTexts(withResults[withResults.length - 1]?.body).at(-1) ?? ''
  }
  await sendPrompt(window, prompt)
  await expect.poll(result, { timeout: 90_000 }).toMatch(expected)
  return result()
}

test.afterEach(async () => {
  await rowsLlm?.close()
  rowsLlm = undefined
  trackerId = ''
})

test('ART-46: a tracker keeps rows after one consent, the agent reads and writes them all or none, files hide secrets, rows survive a restart', async ({ launch, profile }) => {
  test.setTimeout(420_000)
  const project = join(profile.home, 'bug-project')
  mkdirSync(join(project, 'reports'), { recursive: true })
  mkdirSync(join(project, 'keys'), { recursive: true })
  writeFileSync(join(project, '.env'), 'TOKEN=only-for-the-server\n')
  writeFileSync(join(project, 'keys', 'deploy.txt'), 'not for pages\n')
  writeFileSync(join(project, 'reports', 'tests.csv'), 'name,result\nlogin,pass\n')
  writeFileSync(join(project, 'README.md'), '# Bug project\n')

  rowsLlm = await startFakeLlmServer({ reply: 'Hello from the fake model.', respond: rowsResponder })
  const llm = rowsLlm
  let running = await launch()
  let window = running.window
  await setUpFakeModel(window, llm)

  // The workspace's chats work in the project folder
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  const ws = await workspace(window)

  // The agent makes the tracker
  const created = JSON.parse(await scripted(window, llm, 'Make a bug tracker for this project ART_TRACKER', /"version": 1/))
  trackerId = created.id
  const id = trackerId
  // It opens beside the chat by itself, where the page is used while the agent works
  const sidePanel = window.getByTestId('artifact-side-panel')
  await expect(sidePanel).toBeVisible({ timeout: 30_000 })
  await expect(sidePanel.locator('[data-artifact-html]')).toHaveAttribute('data-capabilities', 'db files')
  const tracker = () => window.frameLocator('[data-testid="artifact-side-panel"] [data-artifact-html] iframe')

  // Reading the rows asks nothing
  await expect(tracker().locator('body')).toHaveAttribute('data-watching', '', { timeout: 20_000 })
  await expect(tracker().locator('#count')).toHaveText('0 open')
  await expect(question(window)).toHaveCount(0)

  // The first add asks once; after Allow the row is drawn by db.watch
  await tracker().locator('#title').fill('Crash on save')
  await tracker().locator('#add').click()
  await expect(question(window)).toHaveAttribute('data-capability', 'db')
  await expect(question(window)).toContainText('Bug tracker page')
  const violations = await scanAccessibility(window, '[data-testid="artifact-capability-question"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await shot(window, 'art46-question-light')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(tracker().locator('#status')).toHaveText('added #1')
  await expect(tracker().locator('#bugs li')).toHaveText(['Crash on save'])
  await expect(tracker().locator('#bugs li').first()).toHaveAttribute('data-by', 'user')
  // A row makes no version
  expect((await versions(window, ws, id)).map(v => v.n)).toEqual([1])

  // The agent reads it, as data
  const read = await scripted(window, llm, 'What bugs are open? ART_READ_ROWS', /untrusted_artifact_rows/)
  expect(read).toContain('Crash on save')
  expect(read).toContain('"count": 1')

  // 3 ops with one invalid: none applied
  const bad = await scripted(window, llm, 'Log two bugs and close one ART_WRITE_BAD', /write_rows failed/)
  expect(bad).toContain('Nothing was written')
  // A 65 KB row: refused, naming the limit
  const big = await scripted(window, llm, 'Add a bug with all the logs ART_BIG_ROW', /write_rows failed/)
  expect(big).toContain('a row holds at most 64 KB')
  await expect(tracker().locator('#bugs li')).toHaveText(['Crash on save'])

  // A row added in another view of the page reaches this one within 1 s
  const added = await window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return api.callArtifactCapability(ws, { id, base: 1, capability: 'db', method: 'add', args: ['bugs', { title: 'From another view', open: true }] })
  }, { ws, id })
  expect(added.ok).toBe(true)
  await expect(tracker().locator('#bugs li')).toHaveText(['Crash on save', 'From another view'], { timeout: 1_000 })

  // And one the agent adds, at once, written by the agent; still no new version
  await scripted(window, llm, 'Add the footer typo ART_WRITE_ROWS', /"rev": 3/)
  await expect(tracker().locator('#bugs li')).toHaveText(['Crash on save', 'From another view', 'Typo in the footer'], { timeout: 1_000 })
  await expect(tracker().locator('#bugs li').last()).toHaveAttribute('data-by', 'agent')
  await expect(sidePanel.getByTestId('artifact-version-label')).toHaveText('v1 of 1')

  // Project files: asked once; no .env, no keys/; .env reads as missing; the report reads
  await tracker().locator('#files').click()
  await expect(question(window)).toHaveAttribute('data-capability', 'files')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(tracker().locator('#status')).toHaveText('listed #2')
  const listing = (await tracker().locator('#listing').textContent())!.split(',')
  expect(listing).toEqual(expect.arrayContaining(['README.md', 'reports', 'reports/tests.csv']))
  expect(listing.filter(path => path.includes('.env') || path.startsWith('keys'))).toEqual([])
  await tracker().locator('#env').click()
  await expect(tracker().locator('#status')).toHaveText('env: not_found #3')
  await tracker().locator('#csv').click()
  await expect(tracker().locator('#status')).toHaveText('read report #4')
  await expect(tracker().locator('#listing')).toHaveText('name,result\nlogin,pass\n')
  await expect(question(window)).toHaveCount(0)

  // Permissions lists both, allowed, in light and dark (the full page)
  await open(window, id)
  await expect(frame(window).locator('#bugs li')).toHaveCount(3)
  await window.getByRole('tab', { name: 'Permissions' }).click()
  const permissions = window.getByTestId('artifact-permissions')
  await expect(permissions.locator('[data-capability="db"]')).toHaveAttribute('data-state', 'allowed')
  await expect(permissions.locator('[data-capability="files"]')).toHaveAttribute('data-state', 'allowed')
  const panelViolations = await scanAccessibility(window, '[data-testid="artifact-permissions"]')
  expect(panelViolations, formatViolations(panelViolations)).toEqual([])
  await shot(window, 'art46-permissions-light')
  await setAppTheme(running.app, window, 'dark')
  await shot(window, 'art46-permissions-dark')
  await window.getByRole('tab', { name: 'Preview' }).click()
  await expect(frame(window).locator('#bugs li')).toHaveCount(3)
  await shot(window, 'art46-tracker-dark')
  await setAppTheme(running.app, window, 'light')
  expect(running.pageErrors).toEqual([])

  // The rows survive a restart
  await running.app.close()
  running = await launch()
  window = running.window
  await expect(window.locator('[data-tutorial="new-chat-button"]').first()).toBeVisible({ timeout: 60_000 })
  await open(window, id)
  await expect(frame(window).locator('#bugs li')).toHaveText(['Crash on save', 'From another view', 'Typo in the footer'], { timeout: 20_000 })
  await expect(question(window)).toHaveCount(0)
  await shot(window, 'art46-tracker-light')
})
