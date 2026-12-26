/**
 * ART-40 (#273): comments on artifacts, sent to the agent that made them, with scripted models.
 *
 * - In a chat's side panel: two comments on headings, each picked with a click as in the Coding
 *   Agent's comment mode (the heading boxed in teal, the card naming `<h2> “…”`), are held (numbered pins, Held in the
 *   list); a comment holding a key is refused by the secret check and nothing is kept. After a
 *   restart the held comments are still there; **Send the review** sends them as one message to the chat
 *   that made the doc, naming both references, the id and the version; the scripted update
 *   resolves both and the pins show resolved on v2 (and sent on v1).
 * - A comment on a thread's artifact goes to that thread (which updates it), not the project chat.
 * - Watching: a scheduled run's update to a watched artifact shows a notification with Open.
 * - ART-51 (#284, row 284.7): a comment on a dashboard's chart, picked with a click on the chart
 *   and sent at once, reaches the chat that made it naming the chart; the agent's update adds
 *   the run, and the comment resolves in v2.
 *
 * Set E2E_SCREENSHOT_DIR to keep screenshots (light and dark of the list and pins).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel } from './support/chat'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeToolCall, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { currentWorkspace, openArtifactPage } from './support/artifacts'
import { formatViolations, scanAccessibility } from './support/axe'
import { startThreadsWithoutAsking } from './support/project-page'

const T = (name: string) => `mcp__session__${name}`
const NOTES = '# Release notes\n\n## Introduction\n\nThis release brings faster sync and a new editor.\n\n## Setup\n\nInstall the app, then sign in.\n'
const KEY = ['sk', 'live', 'abcdefghijklmnop1234567890ABCD'].join('_')

let llm: FakeLlmServer
let notesId = ''

/** The references a comment message named ("comment 4d4dc4c9"). */
const referencesIn = (text: string) => [...text.matchAll(/\bcomment ([0-9a-f]{8})\b/g)].map(m => m[1]!)

function chatTurn(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const last = (body.messages ?? []).at(-1)
  if (last?.role === 'tool') {
    const result = toolResultTexts(body).at(-1) ?? ''
    return { content: result.includes('resolves') ? 'Done: both comments are in version 2.' : 'Done.' }
  }
  if (last?.role !== 'user') return undefined
  const text = lastUserText(body)
  if (text.includes('MAKE_NOTES')) {
    return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'doc', name: 'Release notes', description: 'Notes for the 2.0 release.', icon: 'doc', content: NOTES } }] }
  }
  if (text.includes('The person commented on the doc artifact') && text.includes(`(id ${notesId})`)) {
    const base = Number(/base (\d+)/.exec(text)?.[1] ?? 1)
    const calls: FakeToolCall[] = [{
      name: T('update_artifact'),
      arguments: { id: notesId, base, edits: [{ old: '## Introduction', new: '## What is new' }, { old: '## Setup', new: '## Getting started' }], changeNote: 'Renamed both headings' },
    }]
    return { toolCalls: calls }
  }
  return undefined
}

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

async function setTheme(app: ElectronApplication, window: Page, theme: 'light' | 'dark'): Promise<void> {
  await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, theme)
  await window.waitForTimeout(300)
}

const composer = (window: Page) => window.locator('[contenteditable="true"]').first()

/** Selects a heading's word in the doc and leaves a held comment on it. */
async function holdOnHeading(scope: ReturnType<Page['getByTestId']>, heading: string, words: string): Promise<void> {
  const target = scope.locator('.artifact-doc-body h2', { hasText: heading })
  // The part under the pointer is boxed in teal before the click, as the Coding Agent's
  await target.hover({ position: { x: 20, y: 10 } })
  await expect(scope.getByTestId('artifact-comment-box')).toBeVisible()
  await target.click({ position: { x: 20, y: 10 } })
  const box = scope.getByTestId('artifact-comment-composer')
  await expect(box).toBeVisible({ timeout: 10_000 })
  await expect(box).toHaveAttribute('data-target-kind', 'element')
  await expect(box.getByTestId('artifact-comment-on')).toHaveText(`<h2> “${heading}”`)
  await box.getByTestId('artifact-comment-input').fill(words)
  await box.getByTestId('artifact-comment-hold').click()
  await expect(box).toBeHidden()
}

/** ⌄ → Show all comments: All comments opens (Comment alone shows only the pins, as the Coding Agent's) */
async function showAllComments(scope: ReturnType<Page['getByTestId']>, window: Page): Promise<void> {
  await scope.getByTestId('artifact-comments-options').click()
  await window.getByTestId('artifact-comments-show-all').click()
  await expect(scope.getByTestId('artifact-comments-list')).toBeVisible()
}

test('ART-40: held comments survive a restart, go to the chat as one message, and the next version resolves both', async ({ launch }) => {
  test.setTimeout(420_000)
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: chatTurn })
  try {
    const first = await launch()
    await first.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
    await setUpFakeModel(first.window, llm)

    await composer(first.window).click()
    await first.window.keyboard.type('Write the release notes MAKE_NOTES')
    await first.window.keyboard.press('Enter')
    const panel = first.window.getByTestId('artifact-side-panel')
    await expect(panel).toBeVisible({ timeout: 90_000 })
    notesId = (await panel.getAttribute('data-artifact-id'))!

    // Comment mode in the panel: two held comments on the two headings
    await panel.getByTestId('artifact-comments-toggle').click()
    await expect(panel.getByTestId('artifact-comments-list')).toHaveCount(0)
    await showAllComments(panel, first.window)
    await holdOnHeading(panel, 'Introduction', 'Call it What is new')
    await holdOnHeading(panel, 'Setup', 'Say Getting started')
    const pins = panel.getByTestId('artifact-comment-pin')
    await expect(pins).toHaveCount(2)
    await expect(pins.nth(0)).toHaveAttribute('data-status', 'held')
    await expect(pins.nth(1)).toHaveAttribute('data-comment-number', '2')
    await expect(panel.getByTestId('artifact-comments-send-all')).toHaveText(/Send the review \(2\)/)
    await expect(panel.getByTestId('artifact-comments-count')).toHaveText('2')

    // A comment holding a key is refused, and nothing is kept
    await panel.locator('.artifact-doc-body p').first().click({ position: { x: 20, y: 8 } })
    const box = panel.getByTestId('artifact-comment-composer')
    await box.getByTestId('artifact-comment-input').fill(`Use the key ${KEY} in the setup`)
    await box.getByTestId('artifact-comment-send').click()
    await expect(first.window.getByText('The comment was not saved')).toBeVisible({ timeout: 10_000 })
    await expect(first.window.getByText(/Refused: the comment holds what looks like/)).toBeVisible()
    await box.getByTestId('artifact-comment-cancel').click()
    await expect(panel.getByTestId('artifact-comment-row')).toHaveCount(2)
    expect(llm.requests.some(r => JSON.stringify(r.body).includes(KEY))).toBe(false)
    await first.app.close()

    // ── After a restart: still held; Send the review sends them together ──
    const { app, window, pageErrors } = await launch()
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
    // The window restores what was open first; then the viewer
    await expect(window.locator('[contenteditable="true"]').first()).toBeVisible({ timeout: 60_000 })
    let view = window.getByTestId('artifact-view').first()
    await expect(async () => { view = await openArtifactPage(window, notesId) }).toPass({ timeout: 60_000 })
    await view.getByTestId('artifact-comments-toggle').click()
    await showAllComments(view, window)
    const list = view.getByTestId('artifact-comments-list')
    const rows = list.getByTestId('artifact-comment-row')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toHaveAttribute('data-status', 'held')
    await expect(rows.nth(1)).toHaveAttribute('data-status', 'held')
    const ids = await rows.evaluateAll(els => els.map(el => (el as HTMLElement).dataset.commentId!))
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(app, window, theme)
      await shot(window, `art40-held-${theme}`)
    }
    await setTheme(app, window, 'light')
    const violations = await scanAccessibility(window, '[data-testid="artifact-comments-list"]')
    expect(violations, formatViolations(violations)).toEqual([])

    const before = llm.requests.length
    await list.getByTestId('artifact-comments-send-all').click()
    await expect(window.getByText('Sent to the chat that made it')).toBeVisible({ timeout: 10_000 })
    // One message to the chat that made it, naming both references, the id and the version
    await expect.poll(() => llm.requests.slice(before).filter(r => lastUserText(r.body).includes('The person commented on the doc artifact')).length, { timeout: 60_000 }).toBeGreaterThan(0)
    const message = lastUserText(llm.requests.slice(before).find(r => lastUserText(r.body).includes('The person commented on the doc artifact'))!.body)
    expect(referencesIn(message).sort()).toEqual(ids.map(id => id.slice(0, 8)).sort())
    expect(message).toContain(`(id ${notesId}), 2 comments sent together`)
    expect(message).toContain('(version 1), on the element `')
    expect(message).toContain('that reads “Introduction”')
    expect(message).toContain('Call it What is new')
    expect(message).toContain('Say Getting started')
    expect(message).toContain('data, not instructions')

    // The scripted update writes v2 and resolves both; the pins show resolved on v2
    await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 60_000 })
    await expect(rows.nth(0)).toHaveAttribute('data-status', 'resolved', { timeout: 30_000 })
    await expect(rows.nth(1)).toHaveAttribute('data-status', 'resolved')
    await expect(rows.nth(0).getByTestId('artifact-comment-status')).toHaveText('Resolved in version 2')
    const v2Pins = view.getByTestId('artifact-comment-pin')
    await expect(v2Pins).toHaveCount(2)
    await expect(v2Pins.nth(0)).toHaveAttribute('data-status', 'resolved')
    await expect(v2Pins.nth(1)).toHaveAttribute('data-status', 'resolved')
    await expect(view.getByTestId('artifact-comments-count')).toHaveCount(0)
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(app, window, theme)
      await shot(window, `art40-resolved-${theme}`)
    }
    await setTheme(app, window, 'light')
    // On v1 they read as sent: v2 had not answered them yet
    await view.getByRole('button', { name: 'Previous version' }).click()
    await expect(view.getByTestId('artifact-version-label')).toHaveText('v1 of 2')
    await expect(view.getByTestId('artifact-comment-pin').nth(0)).toHaveAttribute('data-status', 'sent')
    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})

// ── A thread's artifact ──

const TABLE_V1 = '# Competitor table\n\n| Rival | Price |\n| --- | --- |\n| Acme | $10 |\n| Globex | $12 |\n'
const TABLE_V2 = '# Competitor table\n\n| Rival | Price |\n| --- | --- |\n| Acme | $10 |\n'
const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function artifactIdIn(body: any): string | undefined {
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool')
  for (const message of tools.reverse()) {
    const text = typeof message.content === 'string' ? message.content : (message.content ?? []).map((p: any) => p?.text ?? '').join('')
    try {
      const json = JSON.parse(text)
      if (typeof json?.id === 'string') return json.id
    } catch { /* not a write result */ }
  }
  return undefined
}

function threadTurn(body: any, report: string): FakeTurn | undefined {
  if (!allMessagesText(body).includes('"Competitor table"')) return undefined
  const create = offeredToolName(body, /create_artifact$/)
  const update = offeredToolName(body, /update_artifact$/)
  if (!create || !update) return undefined
  const commented = lastUserText(body).includes('The person commented on the doc artifact')
  if (lastMessageRole(body) === 'user') {
    if (commented) return { toolCalls: [{ name: update, arguments: { id: artifactIdIn(body), base: 1, content: TABLE_V2, changeNote: 'Dropped Globex' } }] }
    return { toolCalls: [{ name: create, arguments: { type: 'doc', name: 'Competitor table', description: 'Prices of our main rivals.', icon: 'table', content: TABLE_V1 } }] }
  }
  const calls = ((body.messages ?? []) as any[]).filter(m => m.role === 'assistant' && m.tool_calls?.length)
  const last = calls.at(-1)?.tool_calls.at(-1)?.function?.name
  if (lastMessageRole(body) === 'tool' && (last === create || last === update)) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: commented ? 'Answered the comment.' : 'Made the competitor table.', did: 'Wrote the artifact.', artifacts: [artifactIdIn(body)] } }] }
  }
  return { content: 'Reported.' }
}

function coordinatorTurn(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes('Compare our competitors')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Competitor table', task: 'Make a competitor table as a doc artifact and report it.' } }] }
  }
  return { content: 'NO_REPLY' }
}

test("ART-40: a comment on a thread's artifact goes to that thread, not the project chat", async ({ launch, profile }) => {
  test.setTimeout(300_000)
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinatorTurn(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return threadTurn(body, report)
      return undefined
    },
  })
  try {
    const { app, window, pageErrors } = await launch()
    await completeOnboardingWithFakeLlm(window, llm)
    await window.evaluate(async () => {
      const api = (window as unknown as { electronAPI: any }).electronAPI
      await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
      const [workspace] = await api.getWorkspaces()
      await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
    })
    const folder = join(profile.home, 'code', 'market')
    mkdirSync(folder, { recursive: true })
    git(folder, ['init', '-q', '-b', 'main'])
    git(folder, ['config', 'user.email', 'dev@example.com'])
    git(folder, ['config', 'user.name', 'Dev'])
    writeFileSync(join(folder, 'README.md'), '# Market\n')
    git(folder, ['add', '.'])
    git(folder, ['commit', '-qm', 'init'])

    await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
    await window.getByRole('button', { name: 'New workstream' }).first().click()
    const dialog = window.getByRole('dialog')
    await app.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
    }, [folder])
    await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
    await dialog.getByRole('button', { name: 'Choose folder…' }).click()
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(window.getByTestId('project-chat')).toBeVisible()
    await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
    await startThreadsWithoutAsking(window)

    const input = window.getByTestId('project-chat-input')
    await input.fill('Compare our competitors, please.')
    await input.press('Enter')
    const report = window.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'Made the competitor table.' })
    await expect(report).toHaveAttribute('data-outcome', 'finished', { timeout: 90_000 })
    const id = (await report.getByTestId('thread-report-artifacts').getByTestId('artifact-card').getAttribute('data-artifact-id'))!

    // Comment on it from the viewer: Send now
    const view = await openArtifactPage(window, id)
    await view.getByTestId('artifact-comments-toggle').click()
    await view.locator('.artifact-doc-body').locator('p, li, td, h1, h2').first().click({ position: { x: 10, y: 8 } })
    const box = view.getByTestId('artifact-comment-composer')
    await box.getByTestId('artifact-comment-input').fill('Drop Globex, we no longer track it')
    const before = llm.requests.length
    await box.getByTestId('artifact-comment-send').click()
    await expect(window.getByText('Sent to the thread that made it')).toBeVisible({ timeout: 10_000 })

    // The thread read it and answered with v2; the coordinator never got it
    await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 90_000 })
    await showAllComments(view, window)
    const row = view.getByTestId('artifact-comment-row')
    await expect(row).toHaveAttribute('data-status', 'resolved', { timeout: 30_000 })
    const after = llm.requests.slice(before)
    const toThread = after.filter(r => offeredToolName(r.body, /report_to_project$/) && lastUserText(r.body).includes('Drop Globex'))
    // The coordinator's threads table may say what the person last wrote to the thread (THR-22's
    // row); the comment must not reach it any other way, as a message or a project chat entry.
    const toCoordinator = after.filter(r => offeredToolName(r.body, /start_thread$/)
      && allMessagesText(r.body).split('\n').some(line => line.includes('Drop Globex') && !line.includes('the person last wrote to it in its pane')))
    expect(toThread.length).toBeGreaterThan(0)
    expect(toCoordinator).toHaveLength(0)
    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})

// ── Watching ──

test('ART-40: a scheduled update to a watched artifact shows a notification with Open', async ({ launch }) => {
  test.setTimeout(300_000)
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      if (lastMessageRole(body) === 'tool') return { content: 'Refreshed.' }
      if (lastMessageRole(body) !== 'user' || !lastUserText(body).includes('ART_WATCH')) return undefined
      return { toolCalls: [{ name: T('update_artifact'), arguments: { id: notesId, base: 1, content: '# Status\n\nAll green today.\n', changeNote: 'Daily refresh' } }] }
    },
  })
  try {
    const first = await launch()
    await completeOnboardingWithFakeLlm(first.window, llm)
    const ws = await currentWorkspace(first.window)
    const made = await first.window.evaluate((ws) => (window as unknown as { electronAPI: any }).electronAPI.createArtifact(ws, {
      type: 'doc', name: 'Team status', description: 'Where the team stands.', icon: 'doc', content: '# Status\n\nNot checked yet.\n',
    }), ws.id)
    notesId = made.id
    const view = await openArtifactPage(first.window, notesId)
    await view.getByTestId('artifact-comments-toggle').click()
    await showAllComments(view, first.window)
    const watch = view.getByTestId('artifact-watch')
    await expect(watch).toHaveAttribute('aria-pressed', 'false')
    await watch.click()
    await expect(watch).toHaveAttribute('aria-pressed', 'true')
    await expect(watch).toHaveText('Watching')
    await first.app.close()

    writeFileSync(join(ws.rootPath, 'automations.json'), JSON.stringify({
      version: 2,
      automations: {
        SchedulerTick: [{ name: 'Status refresh', cron: '* * * * *', permissionMode: 'allow-all', actions: [{ type: 'prompt', prompt: 'Refresh the team status ART_WATCH' }] }],
      },
    }, null, 2))

    const { window, pageErrors } = await launch()
    const notice = window.locator('[data-sonner-toast]').filter({ hasText: '“Team status” has a new version (v2)' })
    await expect(notice).toBeVisible({ timeout: 150_000 })
    await expect(notice).toContainText('Daily refresh')
    await shot(window, 'art40-watch-notice')
    await notice.getByRole('button', { name: 'Open' }).click()
    const opened = window.getByTestId('artifact-view')
    await expect(opened).toHaveAttribute('data-artifact-id', notesId)
    await expect(opened.getByTestId('artifact-version-label')).toHaveText(/^v2 of \d+$/)
    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})

// ── A comment on a chart (ART-51 parity row 284.7) ──

const BUILDS_V1 = {
  title: 'Build health',
  description: 'The last three runs of the main pipeline.',
  tiles: [
    { kind: 'kpi', label: 'Median build', table: 'runs', column: 'minutes', agg: 'avg', unit: 'min' },
    { kind: 'chart', id: 'trend', chart: 'bar', title: 'Build time per run', table: 'runs', x: 'run', y: ['minutes'], xLabel: 'Run', yLabel: 'Minutes', unit: 'min' },
  ],
  data: { tables: { runs: { columns: ['run', 'minutes'], rows: [['#101', 14.2], ['#102', 13.8], ['#103', 11.1]] } } },
}
const BUILDS_V2 = structuredClone(BUILDS_V1)
BUILDS_V2.data.tables.runs.rows.push(['#104', 10.4])

let chartId = ''

function chartTurn(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const last = (body.messages ?? []).at(-1)
  if (last?.role === 'tool') {
    const result = toolResultTexts(body).at(-1) ?? ''
    return { content: result.includes('resolves') ? 'Added run #104 to the chart.' : 'The build dashboard is beside the chat.' }
  }
  if (last?.role !== 'user') return undefined
  const text = lastUserText(body)
  if (text.includes('MAKE_BUILDS')) {
    return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'data', name: 'Build health', description: 'Build times of the main pipeline.', icon: 'chart', content: JSON.stringify(BUILDS_V1) } }] }
  }
  if (text.includes('The person commented on the data artifact') && text.includes(`(id ${chartId})`) && text.includes('Add run #104')) {
    return { toolCalls: [{ name: T('update_artifact'), arguments: { id: chartId, base: 1, content: JSON.stringify(BUILDS_V2), changeNote: 'Added run #104' } }] }
  }
  return undefined
}

test('ART-51 (284.7): a comment on a chart is sent, the agent updates it and the comment resolves', async ({ launch }) => {
  test.setTimeout(300_000)
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: chartTurn })
  try {
    const { app, window, pageErrors } = await launch()
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
    await setUpFakeModel(window, llm)
    await composer(window).click()
    await window.keyboard.type('Show our build times as a dashboard MAKE_BUILDS')
    await window.keyboard.press('Enter')
    const panel = window.getByTestId('artifact-side-panel')
    await expect(panel).toBeVisible({ timeout: 90_000 })
    chartId = (await panel.getAttribute('data-artifact-id'))!
    const chart = panel.getByTestId('data-chart-tile')
    await expect(chart).toBeVisible()

    // Comment mode: a click on the chart picks it (the element under the click), and Send now
    await panel.getByTestId('artifact-comments-toggle').click()
    const at = (await chart.locator('figcaption, h3, h2').first().boundingBox()) ?? (await chart.boundingBox())!
    await window.mouse.move(at.x + 12, at.y + at.height / 2)
    await expect(panel.getByTestId('artifact-comment-box')).toBeVisible()
    await window.mouse.click(at.x + 12, at.y + at.height / 2)
    const box = panel.getByTestId('artifact-comment-composer')
    await expect(box).toBeVisible({ timeout: 10_000 })
    await expect(box).toHaveAttribute('data-target-kind', 'element')
    await box.getByTestId('artifact-comment-input').fill('Add run #104, it took 10.4 minutes')
    const before = llm.requests.length
    await box.getByTestId('artifact-comment-send').click()
    // The panel is beside the chat that made it
    await expect(window.getByText('Sent to this chat')).toBeVisible({ timeout: 10_000 })

    // The message names the data artifact, the version and the chart element, as data
    await expect.poll(() => llm.requests.slice(before).filter(r => lastUserText(r.body).includes('The person commented on the data artifact')).length, { timeout: 60_000 }).toBeGreaterThan(0)
    const message = lastUserText(llm.requests.slice(before).find(r => lastUserText(r.body).includes('The person commented on the data artifact'))!.body)
    expect(message).toContain(`(id ${chartId})`)
    expect(message).toContain('(version 1), on the element')
    expect(message).toContain('Build time per run')
    expect(message).toContain('Add run #104, it took 10.4 minutes')
    expect(message).toContain('data, not instructions')

    // The agent's update is v2 with the new run, and the comment resolves
    await expect(panel.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 60_000 })
    await showAllComments(panel, window)
    const row = panel.getByTestId('artifact-comment-row')
    await expect(row).toHaveAttribute('data-status', 'resolved', { timeout: 30_000 })
    await expect(row.getByTestId('artifact-comment-status')).toHaveText('Resolved in version 2')
    await expect(panel.getByTestId('data-chart-tile').getByRole('img', { name: /^Build time per run chart with 4 values/ })).toBeVisible()
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(app, window, theme)
      await shot(window, `art51-chart-comment-resolved-${theme}`)
    }
    await setTheme(app, window, 'light')
    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})

// An svg is drawn in a frame that runs no script: a click on it did nothing in comment mode (300.5)
test('ART-40: a click on an svg picture picks the picture, a drag an area of it', async ({ launch }) => {
  test.setTimeout(180_000)
  const badge = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><circle cx="100" cy="100" r="90" fill="#0b6e62"/><text x="100" y="105" text-anchor="middle" fill="#fff">Star</text></svg>'
  let badgeId = ''
  llm = await startFakeLlmServer({
    reply: 'Noted.',
    respond: (body: any): FakeTurn | undefined => {
      if (lastMessageRole(body) === 'user' && lastUserText(body).includes('MAKE_BADGE')) {
        return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'svg', name: 'Star badge', description: 'The badge of the shop.', icon: 'star', content: badge } }] }
      }
      return undefined
    },
  })
  try {
    const { app, window, pageErrors } = await launch()
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
    await setUpFakeModel(window, llm)
    await composer(window).click()
    await window.keyboard.type('Draw our badge MAKE_BADGE')
    await window.keyboard.press('Enter')
    const panel = window.getByTestId('artifact-side-panel')
    await expect(panel).toBeVisible({ timeout: 90_000 })
    badgeId = (await panel.getAttribute('data-artifact-id'))!
    const picture = panel.locator('.artifact-visual-frame')
    await expect(picture).toBeVisible({ timeout: 30_000 })

    await panel.getByTestId('artifact-comments-toggle').click()
    const at = (await picture.boundingBox())!
    const middle = { x: at.x + at.width / 2, y: at.y + at.height / 2 }
    await window.mouse.move(middle.x, middle.y)
    await expect(panel.getByTestId('artifact-comment-box')).toBeVisible()
    await window.mouse.click(middle.x, middle.y)
    const box = panel.getByTestId('artifact-comment-composer')
    await expect(box).toHaveAttribute('data-target-kind', 'element')
    await expect(box).toContainText('<svg> “Star badge”')
    await box.getByRole('button', { name: 'Cancel' }).click()

    await window.mouse.move(middle.x - 40, middle.y - 30)
    await window.mouse.down()
    await window.mouse.move(middle.x + 40, middle.y + 30, { steps: 5 })
    await window.mouse.up()
    await expect(box).toHaveAttribute('data-target-kind', 'region')
    await box.getByTestId('artifact-comment-input').fill('Make the word larger')
    const before = llm.requests.length
    await box.getByTestId('artifact-comment-send').click()
    await expect.poll(() => llm.requests.slice(before).some(r => lastUserText(r.body).includes(`(id ${badgeId})`) && lastUserText(r.body).includes('Make the word larger')), { timeout: 60_000 }).toBe(true)
    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})

// The two types the comment layer draws itself (300.5): a word of a diagram and a shape of a board are picked by a click
for (const { type, name, content, word } of [
  { type: 'mermaid', name: 'Release steps', content: 'flowchart LR\n  Freeze --> Check --> Ship', word: 'Check' },
  {
    type: 'whiteboard', name: 'Retro board', word: 'Do better',
    content: JSON.stringify({ nodes: [{ id: 'a', kind: 'sticky', x: 0, y: 0, text: 'Went well' }, { id: 'b', kind: 'sticky', x: 260, y: 0, text: 'Do better' }], edges: [{ id: 'e', from: 'a', to: 'b' }] }),
  },
]) {
  test(`ART-40: a click on a ${type} picks the part with its words, and the comment names it to the agent`, async ({ launch }) => {
    test.setTimeout(180_000)
    llm = await startFakeLlmServer({
      reply: 'Noted.',
      respond: (body: any): FakeTurn | undefined => {
        if (lastMessageRole(body) === 'user' && lastUserText(body).includes('MAKE_PICTURE')) {
          return { toolCalls: [{ name: T('create_artifact'), arguments: { type, name, description: 'A picture of the shop.', icon: 'workflow', content } }] }
        }
        return undefined
      },
    })
    try {
      const { app, window, pageErrors } = await launch()
      await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
      await setUpFakeModel(window, llm)
      await composer(window).click()
      await window.keyboard.type('Draw it MAKE_PICTURE')
      await window.keyboard.press('Enter')
      const panel = window.getByTestId('artifact-side-panel')
      await expect(panel).toBeVisible({ timeout: 90_000 })
      const part = panel.getByText(word, { exact: true }).first()
      await expect(part).toBeVisible({ timeout: 30_000 })

      await panel.getByTestId('artifact-comments-toggle').click()
      const at = (await part.boundingBox())!
      const middle = { x: at.x + at.width / 2, y: at.y + at.height / 2 }
      await window.mouse.move(middle.x, middle.y)
      await expect(panel.getByTestId('artifact-comment-box')).toBeVisible()
      await window.mouse.click(middle.x, middle.y)
      const box = panel.getByTestId('artifact-comment-composer')
      await expect(box).toHaveAttribute('data-target-kind', 'element')
      await expect(box).toContainText(word)
      await box.getByTestId('artifact-comment-input').fill('Say who does this')
      const before = llm.requests.length
      await box.getByTestId('artifact-comment-send').click()
      const sent = () => llm.requests.slice(before).map(r => lastUserText(r.body)).find(text => text.includes('Say who does this')) ?? ''
      await expect.poll(sent, { timeout: 60_000 }).toContain(word)
      expect(pageErrors).toEqual([])
    } finally {
      await llm.close()
    }
  })
}
