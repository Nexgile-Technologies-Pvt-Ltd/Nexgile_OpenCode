/**
 * Edge cases and failure points of artifacts, observed in the real app (2026-11-20 acceptance).
 * No model: each probe calls the app's own RPC the way the agent's tools and the UI do, and
 * records what the app answered in `LIVE_SHOTS/probes.jsonl`.
 *
 * - The 5 MB cap: exactly 5 MB saves; one byte more is refused with the limit named.
 * - Bad content written by the person (the RPC the UI uses) is stored as given, by design: recorded.
 * - Bad content written by the agent (a scripted model calling `create_artifact`) is refused per
 *   type with a message, and nothing is stored; a dangling Mermaid edge draws, so it is stored.
 * - A doc whose Mermaid block is a Gantt chart: what the viewer shows.
 * - A kit file missing from the kit folder: the page still opens and says nothing breaks the app.
 * - Deleting a project and choosing Delete for its artifacts removes them from the gallery and
 *   the disk; Keep marks them "Project deleted".
 * - The accent KPI card's colours in light and dark (needs ACCENT_PAGE, an html page that has one).
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { createProjectViaRpc, createSessionViaRpc, currentWorkspace, listArtifactsViaRpc, navigateTo, openArtifactPage, openArtifactsHome, setAppTheme } from './support/artifacts'
import { openProjectSettings } from './support/project-page'

const SHOTS = process.env.LIVE_SHOTS ?? join(process.cwd(), 'live-shots')
const HERE = fileURLToPath(new URL('.', import.meta.url))
const DIST_KIT = join(HERE, '..', 'dist', 'resources', 'artifact-kit')

function record(line: Record<string, unknown>): void {
  mkdirSync(SHOTS, { recursive: true })
  appendFileSync(join(SHOTS, 'probes.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...line })}\n`)
}

async function tryCreate(window: Page, wsId: string, input: Record<string, unknown>): Promise<{ ok: boolean; id?: string; error?: string }> {
  return window.evaluate(async ({ wsId, input }) => {
    const api = (globalThis as any).electronAPI
    try {
      const config = await api.createArtifact(wsId, input)
      return { ok: true, id: config.id as string }
    } catch (error) {
      return { ok: false, error: String((error as Error)?.message ?? error).slice(0, 400) }
    }
  }, { wsId, input })
}

const base = { name: 'Probe', description: 'A probe.', icon: 'file' }

test('probe: the 5 MB cap and bad content per type', async ({ launch }) => {
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)

  const FIVE_MB = 5 * 1024 * 1024
  const head = '# Big\n\n'
  const exact = head + 'a'.repeat(FIVE_MB - head.length)
  const over = exact + 'a'
  const atCap = await tryCreate(window, ws.id, { ...base, type: 'doc', name: 'At the cap', content: exact })
  const overCap = await tryCreate(window, ws.id, { ...base, type: 'doc', name: 'Over the cap', content: over })
  let updateOver: { ok: boolean; error?: string } = { ok: false }
  if (atCap.id) {
    updateOver = await window.evaluate(async ({ wsId, id, content }) => {
      try { await (globalThis as any).electronAPI.updateArtifact(wsId, id, { base: 1, content }); return { ok: true } } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) } }
    }, { wsId: ws.id, id: atCap.id, content: over })
  }
  record({ probe: 'size-cap', atCap, overCap, updateOver })
  expect.soft(atCap.ok, 'exactly 5 MB saves').toBe(true)
  expect.soft(overCap.ok, 'one byte over is refused').toBe(false)
  expect.soft(overCap.error ?? '', 'the refusal names the limit').toMatch(/5 MB/)
  expect.soft(updateOver.ok, 'an update over the cap is refused').toBe(false)

  const BAD: Array<[string, string]> = [
    ['slides', 'not json at all'],
    ['slides', JSON.stringify({ title: 'x', slides: [] })],
    ['sheet', '{"sheets": 3}'],
    ['data', '{"tiles": "nope"}'],
    ['design', '<<<'],
    ['whiteboard', '[1,2,3]'],
    ['svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect'],
    ['mermaid', 'flowchart LR\n  A -->'],
    ['mermaid', 'gantt\n  dateFormat YYYY-MM-DD\n  section Build\n  Core :a1, 2026-01-05, 2026-01-30'],
    ['html', ''],
    ['doc', ''],
  ]
  const before = (await listArtifactsViaRpc(window, ws)).length
  const results = []
  for (const [type, content] of BAD) {
    const r = await tryCreate(window, ws.id, { ...base, type, name: `Bad ${type}`, content })
    results.push({ type, content: content.slice(0, 40), ...r })
  }
  const after = (await listArtifactsViaRpc(window, ws)).length
  record({ probe: 'bad-content', results, stored: after - before })
  // The person's own writes (the RPC) are not checked for content by design: recorded, not asserted.
  // The agent's writes are checked: see the bad model output probe.
  for (const r of results.filter(r => !r.ok)) expect.soft(r.error ?? '', `${r.type}: a message`).not.toBe('')
  expect(pageErrors).toEqual([])
})

test('probe: a doc with a Gantt chart in a Mermaid block', async ({ launch }) => {
  test.setTimeout(120_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const content = '# Launch timeline\n\nThe plan in dates:\n\n```mermaid\ngantt\n  dateFormat YYYY-MM-DD\n  section Build\n  Core flows :a1, 2026-01-05, 2026-01-30\n  Hardening :a2, 2026-02-02, 2026-02-20\n```\n\nAnd a flow:\n\n```mermaid\nflowchart LR\n  A[Build] --> B[Ship]\n```\n'
  const made = await tryCreate(window, ws.id, { ...base, type: 'doc', name: 'Gantt in a doc', content })
  expect(made.ok).toBe(true)
  const view = await openArtifactPage(window, made.id!)
  await window.waitForTimeout(1500)
  const text = await view.getByTestId('artifact-content').innerText()
  const svgs = await view.getByTestId('artifact-content').locator('svg').count()
  await window.screenshot({ path: join(SHOTS, 'probe-gantt-in-doc.png') })
  record({ probe: 'gantt-in-doc', svgs, shows: text.slice(0, 600) })
  expect(pageErrors).toEqual([])
})

test('probe: a kit file missing from the kit folder', async ({ launch }) => {
  test.setTimeout(120_000)
  const kit = mkdtempSync(join(tmpdir(), 'nexgile-kit-missing-'))
  cpSync(DIST_KIT, kit, { recursive: true })
  rmSync(join(kit, 'chart.js'))
  try {
    const { app, window, pageErrors } = await launch({ env: { NEXGILE_ARTIFACT_KIT_DIR: kit } })
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
    await enterWithoutConnection(window)
    const ws = await currentWorkspace(window)
    const page = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kit</title><script src="kit:chart.js"></script><style>:root{--bg:#fff;--ink:#111}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#111;--ink:#eee}}:root[data-theme="dark"]{--bg:#111;--ink:#eee}body{background:var(--bg);color:var(--ink);font-family:system-ui;padding:16px}</style></head><body><h1>Sales</h1><p id="state">waiting</p><canvas id="c"></canvas><script>document.getElementById("state").textContent = typeof Chart === "undefined" ? "no chart library" : "chart library loaded"</script></body></html>'
    const made = await tryCreate(window, ws.id, { ...base, type: 'html', name: 'Kit page', content: page })
    expect(made.ok).toBe(true)
    const view = await openArtifactPage(window, made.id!)
    const frame = window.frameLocator('[data-testid="artifact-view"] [data-artifact-html] iframe')
    await expect(frame.locator('#state')).not.toHaveText('waiting', { timeout: 20_000 })
    const state = await frame.locator('#state').innerText()
    await window.screenshot({ path: join(SHOTS, 'probe-missing-kit.png') })
    record({ probe: 'missing-kit-file', state, viewerVisible: await view.isVisible(), pageErrors: pageErrors.map(String) })
    expect(state).toBe('no chart library')
    expect(pageErrors).toEqual([])
  } finally {
    rmSync(kit, { recursive: true, force: true })
  }
})

test('probe: deleting a project with Delete for its artifacts, and with Keep', async ({ launch }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const out: Record<string, unknown> = {}
  for (const choice of ['delete', 'keep'] as const) {
    const projectId = await createProjectViaRpc(window, ws, `Project to ${choice}`)
    const sessionId = await createSessionViaRpc(window, ws, { projectId })
    const made = await window.evaluate(async ({ wsId, sessionId, choice }) => (globalThis as any).electronAPI.createArtifact(wsId, { type: 'doc', name: `Notes to ${choice}`, description: 'Notes.', icon: 'file', content: `# Notes to ${choice}\n\nSome text.\n`, sessionId }), { wsId: ws.id, sessionId, choice })
    const slug = await window.evaluate(async ({ wsId, projectId }) => ((await (globalThis as any).electronAPI.getProjects(wsId)) as any[]).find(p => p.config.id === projectId).config.slug, { wsId: ws.id, projectId })
    await navigateTo(window, `projects/project/${slug}`)
    await openProjectSettings(window, 'advanced')
    await window.getByRole('button', { name: 'Delete Project' }).click()
    const confirm = window.getByTestId('project-delete-dialog')
    await expect(confirm.getByTestId('project-delete-artifacts')).toBeVisible()
    await confirm.getByTestId(`project-delete-artifacts-${choice}`).check()
    await window.screenshot({ path: join(SHOTS, `probe-project-delete-${choice}-dialog.png`) })
    await confirm.getByRole('button', { name: 'Delete Project' }).click()
    await expect(confirm).toBeHidden()
    await openArtifactsHome(window)
    await window.waitForTimeout(1000)
    const list = await listArtifactsViaRpc(window, ws)
    const still = list.find(a => a.id === made.id)
    const onDisk = existsSync(join(ws.rootPath, 'artifacts', made.id))
    const inGallery = await window.locator(`[data-testid="artifacts-gallery-item"][data-artifact-id="${made.id}"]`).count()
    const badge = inGallery ? await window.locator(`[data-testid="artifacts-gallery-item"][data-artifact-id="${made.id}"]`).getByTestId('artifacts-gallery-project-deleted').count() : 0
    await window.screenshot({ path: join(SHOTS, `probe-project-delete-${choice}-gallery.png`) })
    out[choice] = { listed: !!still, onDisk, inGallery, badge, projectDeleted: still?.projectDeleted ?? null }
  }
  record({ probe: 'project-delete', ...out })
  expect.soft(out.delete).toMatchObject({ listed: false, onDisk: false, inGallery: 0 })
  expect.soft(out.keep).toMatchObject({ listed: true, onDisk: true, badge: 1 })
  await setAppTheme(app, window, 'light')
  expect(pageErrors).toEqual([])
})

// ─── Bad model output through the agent's own tool ───────────────────────────

test('probe: bad model output through create_artifact is refused (or drawn as invalid) per type', async ({ launch }) => {
  test.setTimeout(400_000)
  const { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts } = await import('./support/fake-llm-server')
  const { completeOnboardingWithFakeLlm } = await import('./support/setup')
  const { sendPrompt } = await import('./support/chat')
  const T = (n: string) => `mcp__session__${n}`
  const BAD: Array<[string, string, string]> = [
    ['BAD_SLIDES_TEXT', 'slides', 'not json at all'],
    ['BAD_SLIDES_EMPTY', 'slides', JSON.stringify({ title: 'x', slides: [] })],
    ['BAD_SLIDES_SHAPE', 'slides', JSON.stringify({ title: 'x', slides: 'one' })],
    ['BAD_SHEET', 'sheet', '{"sheets": 3}'],
    ['BAD_DATA', 'data', '{"tiles": "nope"}'],
    ['BAD_DESIGN', 'design', '<<<'],
    ['BAD_BOARD', 'whiteboard', '[1,2,3]'],
    ['BAD_SVG', 'svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect'],
    ['BAD_MERMAID', 'mermaid', 'flowchart LR\n  A -->'],
    ['GANTT_MERMAID', 'mermaid', 'gantt\n  dateFormat YYYY-MM-DD\n  section Build\n  Core :a1, 2026-01-05, 2026-01-30'],
    ['EMPTY_HTML', 'html', ''],
    ['EMPTY_DOC', 'doc', ''],
  ]
  const script: Record<string, any[]> = {}
  for (const [marker, type, content] of BAD) script[marker] = [{ name: T('create_artifact'), arguments: { type, name: `Bad ${marker.toLowerCase().replace(/_/g, ' ')}`.slice(0, 30), description: 'A probe.', icon: 'file', content } }]
  const llm = await startFakeLlmServer({ reply: 'Done.', respond: toolCallsOnPrompt(script) })
  try {
    const { app, window, pageErrors } = await launch()
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
    await completeOnboardingWithFakeLlm(window, llm)
    const ws = await currentWorkspace(window)
    await window.evaluate(async (ws) => { await (globalThis as any).electronAPI.updateWorkspaceSetting(ws, 'permissionMode', 'allow-all') }, ws.id)
    const results: Array<Record<string, unknown>> = []
    let sessionId: string | undefined
    for (const [marker, type] of BAD) {
      // Each request carries the whole conversation: the longest one's tool results are every result so far
      const latestTexts = () => llm.requests.map(r => toolResultTexts(r.body)).reduce((a, b) => (b.length > a.length ? b : a), [] as string[])
      const seenTexts = () => latestTexts().length
      const before = seenTexts()
      const listBefore = (await listArtifactsViaRpc(window, ws)).map(a => a.id)
      if (!sessionId) {
        await sendPrompt(window, `${marker} please`)
        sessionId = (await window.evaluate(async () => ((await (globalThis as any).electronAPI.getSessions()) as any[]).find(s => !s.hidden)?.id)) as string
      } else {
        await window.evaluate(async ({ id, text }) => { await (globalThis as any).electronAPI.sendMessage(id, text) }, { id: sessionId, text: `${marker} please` })
      }
      await expect.poll(seenTexts, { timeout: 90_000 }).toBeGreaterThan(before)
      await window.waitForTimeout(1500)
      const result = latestTexts().slice(before).join(' | ').slice(0, 400)
      const made = (await listArtifactsViaRpc(window, ws)).filter(a => !listBefore.includes(a.id))
      let viewer: Record<string, unknown> | undefined
      if (made[0]) {
        const view = await openArtifactPage(window, made[0].id)
        await window.waitForTimeout(1500)
        const text = (await view.innerText().catch(() => '')).replace(/\s+/g, ' ')
        viewer = { states: await view.locator('[data-testid^="artifact-state-"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid'))), invalid: await view.locator('[data-state="invalid"]').count(), text: text.slice(0, 300) }
        await window.screenshot({ path: join(SHOTS, `probe-bad-${marker.toLowerCase()}.png`) })
        await navigateTo(window, 'artifacts')
      }
      results.push({ marker, type, stored: made.length, result, viewer })
    }
    record({ probe: 'bad-model-output', results, pageErrors: pageErrors.map(String) })
    // beautiful-mermaid draws a dangling edge (`A -->`) as A alone, so that one is stored: recorded, not a failure
    for (const r of results) if (r.marker !== 'BAD_MERMAID') expect.soft(r.stored, `${r.marker}: stored`).toBe(0)
    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})

test('probe: the accent KPI card colours in the viewer, light and dark', async ({ launch }) => {
  test.setTimeout(120_000)
  const { readFileSync } = await import('node:fs')
  test.skip(!process.env.ACCENT_PAGE, 'needs ACCENT_PAGE (an html page with ui-kpi--accent cards)')
  const page = readFileSync(process.env.ACCENT_PAGE!, 'utf8')
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const made = await tryCreate(window, ws.id, { ...base, type: 'html', name: 'Accent card page', content: page })
  expect(made.ok).toBe(true)
  const out: Record<string, unknown> = {}
  for (const theme of ['light', 'dark'] as const) {
    await setAppTheme(app, window, theme)
    await openArtifactPage(window, made.id!)
    await window.waitForTimeout(2500)
    const frame = window.frameLocator('[data-testid="artifact-view"] [data-artifact-html] iframe')
    out[theme] = await frame.locator('.ui-kpi--accent').evaluate((card) => {
      const cs = (sel: string) => getComputedStyle(card.querySelector(sel)!).color
      return { bg: getComputedStyle(card).backgroundColor, label: cs('.ui-kpi-label'), value: cs('.ui-kpi-value'), foot: cs('.ui-kpi-foot'), accentInk: getComputedStyle(document.documentElement).getPropertyValue('--accent-ink'), dataTheme: document.documentElement.getAttribute('data-theme'), dark: matchMedia('(prefers-color-scheme: dark)').matches }
    })
    await window.screenshot({ path: join(SHOTS, `probe-accent-card-${theme}.png`) })
  }
  record({ probe: 'accent-card', ...out })
  await setAppTheme(app, window, 'light')
  expect(pageErrors).toEqual([])
})
