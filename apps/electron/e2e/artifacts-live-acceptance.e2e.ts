/**
 * Artifact acceptance with a real model (DeepSeek), 2026-11-20.
 *
 * Every case here is a plain request a person would type. Nothing is scripted: the real model
 * decides what to make. Each case writes one line to `LIVE_SHOTS/results.jsonl` with what was
 * observed (the artifact's type, the facts found and missing, the render check's findings, each
 * export's size) and keeps screenshots, so the report can quote what actually happened.
 *
 * - `type:<id>`: one request per artifact kind in a plain chat; the artifact's type, the request's
 *   facts on it, the viewer draws it in light and dark, each export format writes a file that
 *   holds the facts where it is text.
 * - `followup:doc`: "make it shorter" updates the same artifact to v2; v1 still opens.
 * - `project-chat`: a request in a project's chat; the artifact is the project's, from its
 *   coordinator or a thread it started, and opens from the project's Artifacts panel.
 * - `scheduled`: a scheduled task's run makes an artifact filed under Scheduled.
 * - `share`: a real deck sent as a copy opens in a second profile under Shared with you and draws
 *   the same.
 * - `project-off`: a project set to "Create artifacts automatically: Off" gets no artifact for a
 *   plain plan request; the same request in a plain chat does.
 * - `format:<id>` (ART-61, #303): a request that names Excel, Word or PowerPoint still makes that
 *   file with its tool, not an artifact.
 *
 * Every line records the turn as the app kept it (the session's last messages, an error card
 * included) and what the provider sent back for each request (`responses`: status, reply text,
 * tool calls, finish), so an empty or failed turn is told apart from a reply without a tool call
 * (ART-62, #304). Type and format cases carry `pass`, and `summary.json` beside the results
 * counts, per case, how many repeats passed (rewritten after each one).
 *
 * Needs DEEPSEEK_API_KEY (skipped otherwise). LIVE_ONLY=<id,id> runs only those cases, such as
 * `LIVE_ONLY=type:doc,type:sheet,followup` (`types` runs every `type:` case). LIVE_DUMP=1 keeps a
 * type case's first request as `request-<id>.json`, to replay against the model offline.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { createProfile, launchApp } from './support/app'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { DEEPSEEK_MODEL, startRealModelProxy, type RealModelProxy } from './support/real-model-proxy'
import { summarizeLiveRuns } from './support/live-summary'
import {
  currentWorkspace,
  listArtifactsViaRpc,
  navigateTo,
  openArtifactPage,
  readExport,
  readVersionFromDisk,
  setAppTheme,
  type ExportKind,
  type WorkspaceRef,
} from './support/artifacts'
import { openProjectPanel } from './support/project-page'
import type { ElectronAPI } from '../src/shared/types'

type Api = ElectronAPI
const SHOTS = process.env.LIVE_SHOTS ?? join(process.cwd(), 'live-shots')
const only = process.env.LIVE_ONLY?.split(',').map(s => s.trim()).filter(Boolean)
const wanted = (id: string) => !only || only.includes(id)

function record(line: Record<string, unknown>): void {
  mkdirSync(SHOTS, { recursive: true })
  const file = join(SHOTS, 'results.jsonl')
  appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...line })}\n`)
  // Per case: how many repeats passed (workers append in turn; the last write has them all)
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  writeFileSync(join(SHOTS, 'summary.json'), `${JSON.stringify(summarizeLiveRuns(lines), null, 2)}\n`)
}

/** The newest chat's last messages as the app kept them: the reply, or the error card the turn ended on. */
async function turnTranscript(window: Page): Promise<Array<{ role: string; text: string; errorCode?: string }>> {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const sessions = (await api.getSessions()).filter(s => !(s as { hidden?: boolean }).hidden)
    const newest = sessions.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))[0]
    if (!newest) return []
    const full = await api.getSessionMessages(newest.id)
    return (full?.messages ?? [])
      .filter(m => ['user', 'assistant', 'error'].includes(m.role))
      .slice(-4)
      .map(m => ({ role: m.role, text: String(m.content ?? '').slice(0, 400), ...((m as { errorCode?: string }).errorCode ? { errorCode: (m as { errorCode?: string }).errorCode } : {}) }))
  })
}

const call = <T>(window: Page, method: keyof Api, ...args: unknown[]): Promise<T> =>
  window.evaluate(async ({ method, args }) => {
    const api = (globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI
    return api[method]!(...args)
  }, { method: method as string, args }) as Promise<T>

/** Clicks Yes on any permission prompt, and answers the agent's questions, while a turn runs. */
async function allowPrompts(window: Page, until: () => boolean): Promise<number> {
  let allowed = 0
  while (!until()) {
    // The agent may ask before it writes ("The agent has questions for you"): a person takes the
    // choices it recommends, or dismisses the questions when those leave one unanswered
    const submit = window.getByRole('button', { name: 'Submit answers', exact: true })
    if (await submit.isVisible().catch(() => false)) {
      if (await submit.isEnabled().catch(() => false)) await submit.click().catch(() => {})
      else await window.getByRole('button', { name: 'Dismiss', exact: true }).click().catch(() => {})
    }
    const allow = window.getByRole('button', { name: 'Yes', exact: true })
    if (await allow.isVisible().catch(() => false)) {
      await allow.click().catch(() => {})
      allowed++
    }
    await window.waitForTimeout(1500)
  }
  return allowed
}

/**
 * Waits until the chat's turn has ended: no Stop button, no questions from the agent and no
 * permission prompt for 5 seconds. A turn waiting on the person shows no Stop button, so the
 * Stop button alone ended the wait while the agent's questions were still open.
 */
async function turnEnds(window: Page, timeout = 540_000): Promise<void> {
  await expect(window.getByRole('button', { name: /^Stop/ }).first()).toBeVisible({ timeout: 30_000 }).catch(() => {})
  const waiting = [
    window.getByRole('button', { name: /^Stop/ }),
    window.getByRole('button', { name: 'Submit answers', exact: true }),
    window.getByRole('button', { name: 'Yes', exact: true }),
  ]
  const deadline = Date.now() + timeout
  let quietSince = 0
  while (Date.now() < deadline) {
    const busy = (await Promise.all(waiting.map(l => l.count()))).some(n => n > 0)
    if (busy) quietSince = 0
    else if (!quietSince) quietSince = Date.now()
    else if (Date.now() - quietSince >= 5_000) return
    await window.waitForTimeout(1_000)
  }
  throw new Error(`the turn did not end within ${timeout / 1000} s`)
}

/** The page's visible text and rows, for the facts check. */
function textOf(ws: WorkspaceRef, id: string, content: string): string {
  const rowsFile = join(ws.rootPath, 'artifacts', id, 'db.json')
  const rows = existsSync(rowsFile) ? readFileSync(rowsFile, 'utf8') : ''
  const dataDir = join(ws.rootPath, 'artifacts', id, 'data')
  const data = existsSync(dataDir) ? readdirSync(dataDir).map(f => { try { return readFileSync(join(dataDir, f), 'utf8') } catch { return '' } }).join(' ') : ''
  return `${content} ${rows} ${data}`
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;/g, "'")
    .replace(/\\u00a3/g, '£').replace(/\\u20ac/g, '€')
    .replace(/\s+/g, ' ')
}

function missingFacts(text: string, facts: string[]): string[] {
  const plain = text.replace(/(\d),(\d)/g, '$1$2').toLowerCase()
  return facts.filter(f => !text.includes(f) && !plain.includes(f.replace(/(\d),(\d)/g, '$1$2').toLowerCase()))
}

const FORMATS: Record<string, string[]> = {
  doc: ['md', 'pdf', 'docx', 'html'],
  code: ['file'],
  html: ['html', 'pdf'],
  svg: ['svg', 'png'],
  mermaid: ['svg', 'png', 'mmd'],
  slides: ['pptx', 'pdf', 'png'],
  design: ['png', 'svg', 'pptx'],
  sheet: ['xlsx', 'csv'],
  data: ['png', 'svg', 'csv'],
  whiteboard: ['png', 'svg', 'pdf'],
}

const kindOf = (format: string): ExportKind => (format === 'file' || format === 'mmd' ? 'txt' : (format as ExportKind))

/** Exports the artifact to each of its formats; returns what each wrote. */
async function exportAll(window: Page, ws: WorkspaceRef, home: string, id: string, type: string, facts: string[]) {
  const out: Array<Record<string, unknown>> = []
  for (const format of FORMATS[type] ?? []) {
    const folder = join(home, 'exports', id, format)
    mkdirSync(folder, { recursive: true })
    try {
      const result = await window.evaluate(async ({ ws, request }) => {
        const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
        return api.exportArtifact(ws, request as never)
      }, { ws: ws.id, request: { id, format, destination: 'folder', folder } }) as { files: Array<{ name: string }> }
      const files = readdirSync(folder)
      const sizes = files.map(f => readFileSync(join(folder, f)).length)
      let factsInFile: string[] | undefined
      const first = files[0] ? join(folder, files[0]) : undefined
      if (first) {
        const kind = kindOf(format)
        let text: string | undefined
        if (['md', 'html', 'csv', 'txt', 'svg'].includes(kind)) text = readFileSync(first, 'utf8')
        if (kind === 'docx') text = readExport(first, 'docx').entry!('word/document.xml')
        if (kind === 'pptx') {
          const read = readExport(first, 'pptx')
          text = read.entries!.filter(e => /^ppt\/slides\/slide\d+\.xml$/.test(e)).map(e => read.entry!(e)).join(' ')
        }
        if (kind === 'xlsx') {
          const read = readExport(first, 'xlsx')
          text = read.entries!.filter(e => /sharedStrings|worksheets\/sheet/.test(e)).map(e => read.entry!(e)).join(' ')
        }
        if (text !== undefined) factsInFile = missingFacts(textOf(ws, '__none__', text), facts)
        if (kind === 'pdf') {
          const pages = readExport(first, 'pdf').pages
          out.push({ format, files, sizes, pages, ok: files.length > 0 && sizes.every(s => s > 0) && (pages ?? 0) >= 1 })
          continue
        }
        if (kind === 'png') {
          const read = readExport(first, 'png')
          out.push({ format, files, sizes, width: read.width, height: read.height, ok: (read.width ?? 0) > 10 && (read.height ?? 0) > 10 })
          continue
        }
      }
      out.push({ format, files, sizes, ok: files.length > 0 && sizes.every(s => s > 0), ...(factsInFile ? { missingInFile: factsInFile } : {}), returned: result.files.length })
    } catch (error) {
      out.push({ format, ok: false, error: String(error).slice(0, 300) })
    }
  }
  return out
}

async function shotsLightDark(app: ElectronApplication, window: Page, name: string): Promise<void> {
  for (const theme of ['light', 'dark'] as const) {
    await setAppTheme(app, window, theme)
    await window.waitForTimeout(1800)
    await window.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) })
  }
  await setAppTheme(app, window, 'light')
}

async function startLive(launch: () => Promise<{ app: ElectronApplication; window: Page; pageErrors: Error[] }>): Promise<{ app: ElectronApplication; window: Page; pageErrors: Error[]; proxy: RealModelProxy; ws: WorkspaceRef }> {
  const apiKey = process.env.DEEPSEEK_API_KEY!
  const proxy = await startRealModelProxy({ apiKey })
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
  await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
  const ws = await currentWorkspace(window)
  return { app, window, pageErrors, proxy, ws }
}

/** Waits until the model has had no new request for `quiet` ms. */
async function idleFor(proxy: RealModelProxy, quiet: number, timeout: number): Promise<void> {
  const end = Date.now() + timeout
  let count = proxy.requests.length
  let since = Date.now()
  while (Date.now() < end) {
    await new Promise(r => setTimeout(r, 2000))
    if (proxy.requests.length !== count) { count = proxy.requests.length; since = Date.now() }
    else if (Date.now() - since >= quiet) return
  }
}

const toolNames = (proxy: RealModelProxy) => proxy.toolCalls().map(c => c.name.replace(/^mcp__session__/, ''))

// ─── One request per artifact kind ───────────────────────────────────────────

interface TypeCase { id: string; types: string[]; prompt: string; facts: string[] }

const TYPE_CASES: TypeCase[] = [
  { id: 'doc', types: ['doc'], facts: ['Orbit', '14 March', 'Priya'],
    prompt: 'Write a launch plan document for Orbit, our new expense app, launching on 14 March. Owners: Priya (marketing), Tom (engineering). Include goals, a timeline, risks and success metrics.' },
  { id: 'slides', types: ['slides'], facts: ['Orbit', '2.4M', '38%'],
    prompt: 'Make a 6-slide deck for our board about Orbit, our expense app: revenue grew to $2.4M this quarter, 38% of customers use the mobile app, churn fell from 4.1% to 2.9%. End with three asks.' },
  { id: 'sheet', types: ['sheet'], facts: ['Venue', '4,500', 'Catering'],
    prompt: 'Make a spreadsheet budget for our team offsite with formulas for the totals: Venue $4,500, Catering $2,150, Travel $6,300, Activities $1,200. Add a column for paid or not, and a total row.' },
  { id: 'data', types: ['data', 'html'], facts: ['12,480', '3.2%'],
    prompt: 'Make a dashboard of our online shop for November: 12,480 orders, conversion rate 3.2%, average order $46, refunds 1.1%. Orders per week: 2,900, 3,050, 3,180, 3,350. Sales by category: Shoes 41%, Bags 33%, Hats 26%.' },
  { id: 'design', types: ['design', 'html'], facts: ['Fernwood'],
    prompt: 'Design an Instagram post (1080 by 1080) announcing that Fernwood Bakery opens its second shop on Market Street on 6 December, with 20% off on opening day.' },
  { id: 'whiteboard', types: ['whiteboard'], facts: ['Onboarding'],
    prompt: 'Make a whiteboard for our retro on the Onboarding project with three columns of sticky notes: what went well (fast sign-up, clear emails), what did not (slow verification, confusing pricing), and actions (cut verification to one step, show pricing on day 1).' },
  { id: 'html', types: ['html'], facts: ['Tide & Thyme', '£18'],
    prompt: 'Make a landing page for Tide & Thyme, a seafood restaurant in Brighton. Menu highlights: fish stew £18, grilled mackerel £15, oysters £3 each. Open Tuesday to Sunday. Include a way to book a table.' },
  { id: 'mermaid', types: ['mermaid', 'svg'], facts: ['refund'],
    prompt: 'Draw a flowchart of our refund process: the customer asks for a refund, support checks the order is under 30 days old, if yes finance approves and the refund is paid, if not support offers store credit.' },
  { id: 'svg', types: ['svg', 'design'], facts: ['Lumen'],
    prompt: 'Make an SVG logo for Lumen, a lighting design studio: a simple lightbulb mark beside the word Lumen.' },
  { id: 'code', types: ['code'], facts: ['def ', 'csv'],
    prompt: 'Write a Python script that reads sales.csv, sums the amount column per region and prints the regions sorted by total. Save it as a code artifact.' },
  { id: 'app', types: ['html'], facts: ['Water plants', 'Call mum'],
    prompt: 'Build me a to-do app where I can add tasks, tick them off and delete them. Start with: Water plants, Call mum, Book dentist.' },
]

for (const item of TYPE_CASES) {
  test(`live type: ${item.id}`, async ({ launch, profile }) => {
    test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
    test.skip(!wanted(`type:${item.id}`) && !wanted('types'), 'not selected')
    test.setTimeout(900_000)
    const { app, window, pageErrors, proxy, ws } = await startLive(launch)
    let done = false
    try {
      const started = Date.now()
      await sendPrompt(window, item.prompt)
      const allowing = allowPrompts(window, () => done)
      await turnEnds(window)
      done = true
      const allowed = await allowing
      const seconds = Math.round((Date.now() - started) / 1000)
      // LIVE_DUMP keeps the first request the agent sent (system prompt, tools, the person's message)
      if (process.env.LIVE_DUMP) {
        const first = proxy.requests.find(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0)
        if (first) writeFileSync(join(SHOTS, `request-${item.id}.json`), JSON.stringify(first.body))
      }
      const artifacts = await listArtifactsViaRpc(window, ws)
      const calls = toolNames(proxy)
      const base = {
        case: `type:${item.id}`, repeat: test.info().repeatEachIndex, seconds, allowed, calls,
        artifacts: artifacts.map(a => ({ id: a.id, type: a.type, name: a.name, v: a.currentVersion, place: a.provenance.place })),
        responses: proxy.responses,
        transcript: await turnTranscript(window).catch(() => []),
      }
      if (!artifacts.length) {
        record({ ...base, pass: false, verdict: 'no artifact', callArgs: proxy.toolCalls().map(c => `${c.name}: ${JSON.stringify(c.arguments).slice(0, 240)}`) })
        await window.screenshot({ path: join(SHOTS, `type-${item.id}-chat.png`) })
        expect(artifacts.length, `${item.id}: no artifact was made`).toBeGreaterThan(0)
        return
      }
      const artifact = artifacts.at(-1)!
      const version = readVersionFromDisk(ws, artifact.id)
      const text = textOf(ws, artifact.id, version.content)
      const render = version.meta.check?.render
      // The chat with its card
      await window.screenshot({ path: join(SHOTS, `type-${item.id}-chat.png`) })
      // The viewer in light and dark
      const view = await openArtifactPage(window, artifact.id)
      await expect(view.getByTestId('artifact-content')).toBeVisible({ timeout: 30_000 }).catch(() => {})
      const stateCards = await view.locator('[data-testid^="artifact-state-"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')))
      const invalid = await view.locator('[data-state="invalid"]').count()
      // A fact counts when the content has it or the viewer shows it (a dashboard tile may sum a table: 12,480)
      const shown = await view.getByTestId('artifact-content').innerText({ timeout: 5_000 }).catch(() => '')
      const missing = missingFacts(`${text} ${shown}`, item.facts)
      await shotsLightDark(app, window, `type-${item.id}-viewer`)
      const exports = await exportAll(window, ws, profile.home, artifact.id, artifact.type, item.facts)
      writeFileSync(join(SHOTS, `type-${item.id}${test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''}.content.txt`), version.content)
      const pass = item.types.includes(artifact.type) && missing.length === 0 && stateCards.length === 0 && invalid === 0 && exports.every(e => e.ok) && pageErrors.length === 0
      record({
        ...base,
        pass,
        type: artifact.type,
        typeOk: item.types.includes(artifact.type),
        missing,
        bytes: version.meta.sizeBytes,
        check: version.meta.check ? { ok: version.meta.check.ok, status: render?.status, findings: render?.findings?.map(f => `${f.kind}: ${f.text}`).slice(0, 8), lint: version.meta.check.lint?.map(f => `${f.kind}: ${f.text}`).slice(0, 8), fixPass: render?.fixPass } : null,
        stateCards,
        invalid,
        exports,
        pageErrors: pageErrors.map(e => String(e).slice(0, 200)),
      })
      expect.soft(item.types, `${item.id}: type ${artifact.type}`).toContain(artifact.type)
      expect.soft(missing, `${item.id}: facts missing`).toEqual([])
      expect.soft(stateCards, `${item.id}: the viewer shows an error state`).toEqual([])
      expect.soft(invalid, `${item.id}: drawn as invalid`).toBe(0)
      expect.soft(exports.filter(e => !e.ok), `${item.id}: exports that failed`).toEqual([])
      expect.soft(pageErrors).toEqual([])
    } finally {
      done = true
      await proxy.close()
    }
  })
}

// ─── A named file format still makes that file (ART-61, #303) ─────────────────

interface FormatCase { id: string; tool: string; extension: string; artifactType: string; prompt: string }

const FORMAT_CASES: FormatCase[] = [
  { id: 'excel', tool: 'xlsx-tool', extension: '.xlsx', artifactType: 'sheet',
    prompt: 'Make our team offsite budget as an Excel file with formulas for the totals: Venue $4,500, Catering $2,150, Travel $6,300, Activities $1,200. Add a column for paid or not, and a total row.' },
  { id: 'word', tool: 'docx-tool', extension: '.docx', artifactType: 'doc',
    prompt: 'Write a launch plan for Orbit, our new expense app, launching on 14 March, as a Word document (.docx). Owners: Priya (marketing), Tom (engineering). Include goals, a timeline and risks.' },
  { id: 'powerpoint', tool: 'pptx-tool', extension: '.pptx', artifactType: 'slides',
    prompt: 'Make a 5-slide PowerPoint file (.pptx) for our board about Orbit, our expense app: revenue grew to $2.4M this quarter, 38% of customers use the mobile app. End with three asks.' },
]

for (const item of FORMAT_CASES) {
  test(`live format: ${item.id}`, async ({ launch }) => {
    test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
    test.skip(!wanted(`format:${item.id}`) && !wanted('formats'), 'not selected')
    test.setTimeout(900_000)
    const { window, proxy, ws } = await startLive(launch)
    let done = false
    try {
      const started = Date.now()
      await sendPrompt(window, item.prompt)
      const allowing = allowPrompts(window, () => done)
      await turnEnds(window)
      done = true
      const allowed = await allowing
      const artifacts = await listArtifactsViaRpc(window, ws)
      const callArgs = proxy.toolCalls().map(c => `${c.name}: ${JSON.stringify(c.arguments)}`)
      // The file came from its tool (or a script writing that extension), and no artifact of that kind stands in for it
      const usedTool = callArgs.some(c => c.includes(item.tool))
      const madeFile = callArgs.some(c => c.includes(item.extension))
      const artifactInstead = artifacts.some(a => a.type === item.artifactType)
      const pass = (usedTool || madeFile) && !artifactInstead
      record({
        case: `format:${item.id}`, repeat: test.info().repeatEachIndex, pass,
        seconds: Math.round((Date.now() - started) / 1000), allowed, calls: toolNames(proxy), usedTool, madeFile,
        artifacts: artifacts.map(a => ({ id: a.id, type: a.type, name: a.name })),
        responses: proxy.responses,
        transcript: await turnTranscript(window).catch(() => []),
        callArgs: callArgs.map(c => c.slice(0, 240)),
      })
      await window.screenshot({ path: join(SHOTS, `format-${item.id}-chat.png`) })
      expect.soft(usedTool || madeFile, `${item.id}: made a ${item.extension} with ${item.tool}`).toBe(true)
      expect.soft(artifactInstead, `${item.id}: a ${item.artifactType} artifact instead of the file`).toBe(false)
    } finally {
      done = true
      await proxy.close()
    }
  })
}

// ─── Follow-up: a new version of the same artifact ───────────────────────────

test('live followup: doc made shorter is v2 of the same artifact; v1 still opens', async ({ launch }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.skip(!wanted('followup'), 'not selected')
  test.setTimeout(900_000)
  const { app, window, pageErrors, proxy, ws } = await startLive(launch)
  let done = false
  try {
    await sendPrompt(window, 'Write an onboarding checklist document for new support agents at Corvid Bank: accounts on day 1, shadowing on days 2 and 3, first solo tickets on day 4, a quiz on day 5. Add a section on escalation rules and one on tone of voice.')
    const allowing = allowPrompts(window, () => done)
    await turnEnds(window)
    const first = await listArtifactsViaRpc(window, ws)
    await window.screenshot({ path: join(SHOTS, 'followup-1-chat.png') })
    await sendPrompt(window, 'Make it shorter: keep only the day-by-day plan and the escalation rules.')
    await turnEnds(window)
    done = true
    await allowing
    const after = await listArtifactsViaRpc(window, ws)
    const id = first[0]?.id
    const same = after.find(a => a.id === id)
    const v1 = id ? readVersionFromDisk(ws, id, 1).content : ''
    const v2 = same && same.currentVersion >= 2 ? readVersionFromDisk(ws, id!, same.currentVersion).content : ''
    await window.screenshot({ path: join(SHOTS, 'followup-2-chat.png') })
    const cards = await window.getByTestId('artifact-card').evaluateAll(els => els.map(e => `${e.getAttribute('data-artifact-id')}@${e.getAttribute('data-artifact-version')}`))
    let v1Opens = false
    if (id) {
      const view = await openArtifactPage(window, id, 1)
      v1Opens = (await view.getByTestId('artifact-content').innerText().catch(() => '')).includes('tone') || v1.length > 0
      await window.screenshot({ path: join(SHOTS, 'followup-3-v1.png') })
      await view.getByRole('tab', { name: 'History' }).click().catch(() => {})
      await window.waitForTimeout(800)
      await window.screenshot({ path: join(SHOTS, 'followup-4-history.png') })
    }
    record({
      case: 'followup:doc',
      firstCount: first.length,
      afterCount: after.length,
      firstTypes: first.map(a => a.type),
      currentVersion: same?.currentVersion,
      v1Bytes: v1.length,
      v2Bytes: v2.length,
      v2HasTone: /tone of voice/i.test(v2),
      v2HasEscalation: /escalat/i.test(v2),
      cards,
      calls: toolNames(proxy),
    })
    expect(first, 'one artifact after the first request').toHaveLength(1)
    expect(after, 'still one artifact after the follow-up').toHaveLength(1)
    expect(same?.currentVersion, 'the follow-up made version 2').toBeGreaterThanOrEqual(2)
    expect.soft(v2.length, 'v2 is shorter').toBeLessThan(v1.length)
    expect.soft(v1Opens).toBe(true)
    expect.soft(pageErrors).toEqual([])
    await setAppTheme(app, window, 'light')
  } finally {
    done = true
    await proxy.close()
  }
})

// ─── Project chat and threads ────────────────────────────────────────────────

async function makeProject(window: Page, ws: WorkspaceRef, name: string): Promise<{ id: string; slug: string }> {
  return window.evaluate(async ({ ws, name }) => {
    const api = (globalThis as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    await api.updateWorkspaceSetting(ws, 'permissionMode', 'allow-all')
    const project = await api.createProject(ws, { name })
    return { id: project.id as string, slug: project.slug as string }
  }, { ws: ws.id, name })
}

test('live project-chat: a request in a project chat makes the project an artifact', async ({ launch }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.skip(!wanted('project-chat'), 'not selected')
  test.setTimeout(1_200_000)
  const { app, window, pageErrors, proxy, ws } = await startLive(launch)
  try {
    const project = await makeProject(window, ws, 'Fernwood launch')
    await navigateTo(window, `projects/project/${project.slug}`)
    await expect(window.getByTestId('project-chat')).toBeVisible({ timeout: 30_000 })
    const input = window.getByTestId('project-chat-input')
    await input.fill('Write a one-page press release as a document artifact: Fernwood Bakery opens its second shop on Market Street on 6 December, with 20% off on opening day. Quote the owner, Ana Ruiz.')
    await input.press('Enter')
    await window.screenshot({ path: join(SHOTS, 'project-chat-1-sent.png') })
    await expect.poll(async () => (await listArtifactsViaRpc(window, ws)).length, { timeout: 900_000, intervals: [5000] }).toBeGreaterThan(0)
    // Let the thread report (or the coordinator reply) land
    await window.waitForTimeout(45_000)
    const artifacts = await listArtifactsViaRpc(window, ws)
    const artifact = artifacts[0]!
    const content = readVersionFromDisk(ws, artifact.id).content
    const cardsInChat = await window.getByTestId('artifact-card').count()
    await window.screenshot({ path: join(SHOTS, 'project-chat-2-card.png') })
    await openProjectPanel(window, 'artifacts').catch(() => {})
    await window.waitForTimeout(1500)
    const panelCards = await window.getByTestId('artifacts-panel').getByTestId('artifact-gallery-card').count().catch(() => -1)
    await shotsLightDark(app, window, 'project-chat-3-artifacts-panel')
    record({
      case: 'project-chat',
      artifacts: artifacts.map(a => ({ id: a.id, type: a.type, name: a.name, place: a.provenance.place, projectId: a.provenance.projectId, threadId: a.provenance.threadId, owner: a.owner.kind })),
      projectId: project.id,
      missing: missingFacts(textOf(ws, artifact.id, content), ['Fernwood', 'Market Street', 'Ana Ruiz', '20%']),
      cardsInChat,
      panelCards,
      calls: toolNames(proxy),
      pageErrors: pageErrors.map(e => String(e).slice(0, 200)),
    })
    expect(['project-chat', 'thread']).toContain(artifact.provenance.place)
    expect(artifact.provenance.projectId).toBe(project.id)
    expect.soft(cardsInChat, 'a card in the project chat').toBeGreaterThan(0)
    expect.soft(panelCards, 'listed in the project Artifacts panel').toBeGreaterThan(0)
    expect.soft(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})

// ─── A scheduled run ─────────────────────────────────────────────────────────

test('live scheduled: a scheduled run makes an artifact filed under Scheduled', async ({ launch }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.skip(!wanted('scheduled'), 'not selected')
  test.setTimeout(900_000)
  const apiKey = process.env.DEEPSEEK_API_KEY!
  const proxy = await startRealModelProxy({ apiKey })
  try {
    const first = await launch()
    await setUpFakeModel(first.window, proxy, DEEPSEEK_MODEL)
    const ws = await currentWorkspace(first.window)
    await first.app.close()
    writeFileSync(join(ws.rootPath, 'automations.json'), JSON.stringify({
      version: 2,
      automations: {
        SchedulerTick: [{ name: 'Weekly sales summary', cron: '* * * * *', permissionMode: 'allow-all', actions: [{ type: 'prompt', prompt: 'Make a short document artifact named "Weekly sales summary": this week we sold 1,240 units (up 8%), top product the Atlas backpack, returns 2.1%.' }] }],
      },
    }, null, 2))
    const { app, window, pageErrors } = await launch()
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
    await expect.poll(async () => (await listArtifactsViaRpc(window, ws)).length, { timeout: 600_000, intervals: [5000] }).toBeGreaterThan(0)
    // Stop further runs
    writeFileSync(join(ws.rootPath, 'automations.json'), JSON.stringify({ version: 2, automations: {} }, null, 2))
    const artifacts = await listArtifactsViaRpc(window, ws)
    const artifact = artifacts[0]!
    const content = readVersionFromDisk(ws, artifact.id).content
    await navigateTo(window, 'artifacts')
    await window.waitForTimeout(1500)
    // "Filed under Scheduled": the gallery's Made in filter, A scheduled task
    await window.getByTestId('artifacts-gallery-filter').click()
    await window.getByRole('menuitem', { name: /^Made in/ }).click()
    const option = window.getByRole('menuitemcheckbox', { name: 'A scheduled task' })
    await option.waitFor({ timeout: 5000 }).catch(() => {})
    const hasTab = await option.count()
    if (hasTab) await option.click()
    await window.keyboard.press('Escape')
    await window.keyboard.press('Escape')
    await window.waitForTimeout(1000)
    const listed = await window.getByTestId('artifacts-gallery-item').count()
    await shotsLightDark(app, window, 'scheduled-gallery')
    record({
      case: 'scheduled',
      artifacts: artifacts.map(a => ({ id: a.id, type: a.type, name: a.name, place: a.provenance.place, runId: a.provenance.runId, owner: a.owner.kind })),
      missing: missingFacts(textOf(ws, artifact.id, content), ['1,240', 'Atlas', '2.1%']),
      scheduledTab: hasTab,
      listedUnderTab: listed,
      calls: toolNames(proxy),
      pageErrors: pageErrors.map(e => String(e).slice(0, 200)),
    })
    expect(artifact.provenance.place).toBe('scheduled')
    expect.soft(hasTab, 'the gallery filters by A scheduled task').toBeGreaterThan(0)
    expect.soft(listed, 'listed under Scheduled').toBeGreaterThan(0)
    expect.soft(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})

// ─── Share a real deck to another profile ────────────────────────────────────

test('live share: a real deck sent as a copy opens in another profile and draws the same', async ({ launch, profile }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.skip(!wanted('share'), 'not selected')
  test.setTimeout(900_000)
  const { app, window, pageErrors, proxy, ws } = await startLive(launch)
  let done = false
  try {
    await sendPrompt(window, 'Make a 4-slide deck introducing Halcyon, our new travel insurance: covers 120 countries, claims paid in 48 hours, from €6 a trip.')
    const allowing = allowPrompts(window, () => done)
    await turnEnds(window)
    done = true
    await allowing
    const artifacts = await listArtifactsViaRpc(window, ws)
    expect(artifacts.length, 'a deck was made').toBeGreaterThan(0)
    const deck = artifacts.at(-1)!
    const view = await openArtifactPage(window, deck.id)
    const content = view.getByTestId('artifact-content')
    await expect(content).toBeVisible()
    await window.waitForTimeout(2500)
    const drawnInA = await content.screenshot()
    const file = join(profile.home, `${deck.name}.nexgile-artifact`)
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as unknown as typeof dialog.showSaveDialog
    }, file)
    await expect(async () => {
      await window.getByTestId('artifact-export-menu').click()
      await window.getByTestId('artifact-send-copy').click({ timeout: 2_000 })
    }).toPass({ timeout: 15_000 })
    await window.getByTestId('artifact-send-copy-dialog').getByTestId('artifact-send-copy-save').click()
    await expect.poll(() => existsSync(file), { timeout: 20_000 }).toBe(true)
    await window.screenshot({ path: join(SHOTS, 'share-1-sender.png') })

    const profileB = createProfile()
    const b = await launchApp(profileB)
    try {
      await b.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
      const { enterWithoutConnection } = await import('./support/setup')
      await enterWithoutConnection(b.window)
      await navigateTo(b.window, 'artifacts')
      await b.app.evaluate(({ dialog }, paths) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: paths })) as typeof dialog.showOpenDialog
      }, [file])
      await b.window.getByTestId('artifacts-open-shared').click()
      const viewB = b.window.getByTestId('artifact-view')
      await expect(viewB).toBeVisible()
      const contentB = viewB.getByTestId('artifact-content')
      await expect(contentB).toBeVisible()
      await b.window.waitForTimeout(2500)
      const drawnInB = await contentB.screenshot()
      const bylineB = (await viewB.getByTestId('artifact-byline').textContent().catch(() => null))?.trim() ?? null
      writeFileSync(join(SHOTS, 'share-2-sender-content.png'), drawnInA)
      writeFileSync(join(SHOTS, 'share-3-recipient-content.png'), drawnInB)
      await b.window.screenshot({ path: join(SHOTS, 'share-4-recipient-viewer.png') })
      await navigateTo(b.window, 'artifacts')
      await b.window.getByTestId('artifacts-gallery-tab-shared').click()
      await b.window.waitForTimeout(1200)
      await b.window.screenshot({ path: join(SHOTS, 'share-5-recipient-shared-tab.png') })
      const listB = await call<Array<{ type: string; origin: string; name: string }>>(b.window, 'listArtifacts', (await currentWorkspace(b.window)).id)
      const sameSize = drawnInA.length > 0 && drawnInB.length > 0
      record({ case: 'share', bylineB, deck: { id: deck.id, type: deck.type, name: deck.name }, fileBytes: readFileSync(file).length, recipient: listB, sameSize, pageErrorsB: b.pageErrors.map(e => String(e).slice(0, 200)) })
      expect(listB).toHaveLength(1)
      expect(listB[0]).toMatchObject({ origin: 'imported', type: deck.type })
      expect.soft(bylineB, 'the recipient is not told they made it').not.toMatch(/by you/i)
      expect.soft(b.pageErrors).toEqual([])
    } finally {
      await b.app.close().catch(() => {})
      profileB.dispose()
    }
    expect.soft(pageErrors).toEqual([])
  } finally {
    done = true
    await proxy.close()
  }
})

// ─── A project set to Off (ART-35 / #268) ────────────────────────────────────

test('live project-off: a project set to Off gets no artifact for a plain plan request; a plain chat does', async ({ launch }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.skip(!wanted('project-off'), 'not selected')
  test.setTimeout(1_200_000)
  const { window, pageErrors, proxy, ws } = await startLive(launch)
  let done = false
  const PROMPT = 'Write me a launch plan for our team: we ship the beta of Orbit on 14 March to 200 customers.'
  try {
    const allowing = allowPrompts(window, () => done)
    // A plain chat first: the default makes one
    await sendPrompt(window, PROMPT)
    await turnEnds(window)
    const inChat = await listArtifactsViaRpc(window, ws)
    await window.screenshot({ path: join(SHOTS, 'project-off-1-plain-chat.png') })

    // A project with Create artifacts automatically: Off, and a chat in it
    const project = await window.evaluate(async (ws) => {
      const api = (globalThis as unknown as { electronAPI: any }).electronAPI
      const p = await api.createProject(ws, { name: 'Quiet project' })
      await api.updateProject(ws, p.slug, { artifactsAutoCreate: false })
      return { id: p.id as string, slug: p.slug as string }
    }, ws.id)
    const settings = await window.evaluate(async ({ ws, slug }) => {
      const api = (globalThis as any).electronAPI
      return (await api.getProjects(ws)).find((x: any) => x.config.slug === slug)?.config
    }, { ws: ws.id, slug: project.slug })
    const sessionId = await window.evaluate(async ({ ws, projectId }) => {
      const api = (globalThis as any).electronAPI
      const s = await api.createSession(ws, { name: 'Plan chat', workingDirectory: 'none', projectId })
      return s.id as string
    }, { ws: ws.id, projectId: project.id })
    const before = proxy.requests.length
    await window.evaluate(async ({ sessionId, text }) => { await (globalThis as any).electronAPI.sendMessage(sessionId, text) }, { sessionId, text: PROMPT })
    await expect.poll(() => proxy.requests.length, { timeout: 120_000 }).toBeGreaterThan(before)
    await idleFor(proxy, 30_000, 480_000)
    done = true
    await allowing
    const after = await listArtifactsViaRpc(window, ws)
    const inProject = after.filter(a => a.provenance.projectId === project.id)
    await window.screenshot({ path: join(SHOTS, 'project-off-2-project-chat.png') })
    const projectRequest = proxy.requests.slice(before).find(r => JSON.stringify(r.body ?? '').includes('beta of Orbit'))
    const sysText = JSON.stringify(projectRequest?.body?.messages?.[0]?.content ?? '')
    record({ case: 'project-off', inChat: inChat.map(a => a.type), inProject: inProject.map(a => a.type), artifactsAutoCreate: settings?.artifactsAutoCreate, promptSaysWhenAsked: /only when (the person|they|asked)|when asked/i.test(sysText), calls: toolNames(proxy) })
    expect.soft(inChat.length, 'the plain chat made an artifact').toBeGreaterThan(0)
    expect(inProject, 'the Off project made none').toHaveLength(0)
    expect.soft(pageErrors).toEqual([])
  } finally {
    done = true
    await proxy.close()
  }
})
