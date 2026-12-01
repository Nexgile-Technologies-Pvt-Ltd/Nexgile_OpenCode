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
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, FrameLocator, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { createProfile, launchApp } from './support/app'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { enterWithoutConnection } from './support/setup'
import { DEEPSEEK_MODEL, startRealModelProxy, type RealModelProxy } from './support/real-model-proxy'
import { allowPrompts, missingFacts, startLive, textOf, toolNames, turnEnds } from './support/live-model'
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
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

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

const FORMATS: Record<string, string[]> = {
  doc: ['md', 'pdf', 'docx', 'html'],
  code: ['file'],
  html: ['html', 'pdf'],
  svg: ['svg', 'png'],
  mermaid: ['svg', 'png', 'mmd'],
  slides: ['pptx', 'pdf', 'png'],
  design: ['png', 'svg', 'pdf', 'pptx'],
  sheet: ['xlsx', 'csv'],
  data: ['png', 'svg', 'csv'],
  whiteboard: ['png', 'svg', 'pdf'],
  app: ['html', 'pdf', 'file'],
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

// ─── One request per artifact kind ───────────────────────────────────────────

interface TypeCase { id: string; types: string[]; prompt: string; facts: string[]; interact?: (frame: FrameLocator, window: Page) => Promise<Interaction> }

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
  { id: 'app', types: ['app'], facts: ['Water plants', 'Call mum'],
    prompt: 'Build me a to-do app where I can add tasks, tick them off and delete them. Start with: Water plants, Call mum, Book dentist.',
    interact: async frame => {
      await typeAndAdd(frame, 'Buy milk')
      return expectText(frame, /Buy milk/, 'typed "Buy milk" and added it')
    } },
  // ART-75 (#317): five apps a person would ask for, each with one thing the test does in the app
  { id: 'app-calculator', types: ['app'], facts: ['34.50'],
    prompt: 'Build a tip calculator app: the bill amount, a tip percentage (10%, 15% or 20%) and the number of people splitting it. Start with a bill of $120, a 15% tip and 4 people, and show the tip, the total and what each person pays.',
    interact: async frame => {
      // 120 + 15% = 138 for 4 people: 34.50 each; a bill of 200 makes it 57.50 each
      const bill = await inputWithValue(frame, '120')
      if (!bill) return { ok: false, did: 'no input holds the bill of 120' }
      await bill.fill('200')
      await bill.press('Tab').catch(() => {})
      return expectText(frame, /57\.50?\b/, 'changed the bill from 120 to 200; each person pays 57.50')
    } },
  { id: 'app-tracker', types: ['app'], facts: ['Read 20 minutes', 'No sugar'],
    prompt: 'Build a habit tracker app for this week: habits Read 20 minutes, Walk 8,000 steps and No sugar, with a tick for each day from Monday to Sunday and a count of the days done for each habit. Let me add a new habit.',
    interact: async frame => {
      await typeAndAdd(frame, 'Stretch')
      return expectText(frame, /Stretch/, 'typed the habit "Stretch" and added it')
    } },
  { id: 'app-dashboard', types: ['app'], facts: ['North', 'South'],
    prompt: 'Build an interactive sales dashboard app for Q3 with a region filter (All, North, South). North sold £120,000 in July, £135,000 in August and £150,000 in September; South sold £90,000, £85,000 and £110,000. Show total sales as a big figure, a bar chart by month, and let me switch region.',
    interact: async frame => {
      // North's total is 405,000 (all regions: 690,000; South: 285,000)
      const did = await choose(frame, /^North$/)
      if (!did) return { ok: false, did: 'no control named North' }
      // Shown: 405 more often than before, or the page changed, shows 405 and shows the all-regions 690 less often
      return expectText(frame, /405/, `chose North (${did}); the total shows 405,000`, (before, after) =>
        matches(after, /405/) > matches(before, /405/) || (after !== before && matches(after, /405/) > 0 && matches(after, /690/) < matches(before, /690/)))
    } },
  { id: 'app-quiz', types: ['app'], facts: ['Jupiter', 'Mercury'],
    prompt: 'Build a 3-question quiz app about the solar system. Which planet is the largest? (Jupiter, Mars, Venus). Which planet is closest to the Sun? (Mercury, Earth, Saturn). How many planets are there? (7, 8, 9). Tell me if each answer is right, and show my score at the end.',
    interact: async frame => {
      const did = await choose(frame, /^Jupiter$/)
      if (!did) return { ok: false, did: 'no answer named Jupiter' }
      // A quiz that checks on a button: press it (a person would)
      const checked = await clickButton(frame, /^(check|submit|answer|confirm)/i)
      // "0 right so far" is on the page before: count what the answer added
      const right = /correct|well done|nice|great job|✓|that's right|\b1 right\b|\b1\s*\/\s*3\b|1 of 3 (right|correct)|closest/i
      return expectText(frame, right, `chose Jupiter (${did})${checked ? ' and pressed Check' : ''}; the quiz says it is right or moves on`)
    } },
  { id: 'app-form', types: ['app'], facts: ['Brightside', 'Premium'],
    prompt: 'Build a 3-step sign-up form app for Brightside Gym. Step 1 asks for name and email, step 2 lets me pick a plan (Basic £20 a month or Premium £35 a month), step 3 shows a summary to confirm. Include Back and Next buttons, and check that the email is valid.',
    interact: async frame => {
      const name = frame.locator('input[type="text"], input:not([type])').first()
      const email = frame.locator('input[type="email"], input[name*="mail" i], input[id*="mail" i], input[placeholder*="mail" i]').first()
      if (!(await name.count()) || !(await email.count())) return { ok: false, did: 'step 1 has no name or email field' }
      await name.fill('Ada Lovelace')
      await email.fill('ada@example.com')
      if (!(await clickButton(frame, /^next|continue/i))) return { ok: false, did: 'no Next button on step 1' }
      const step2 = await expectText(frame, /Premium/, 'filled step 1 and pressed Next; step 2 shows the plans')
      if (!step2.ok) return step2
      await choose(frame, /Premium/)
      acting.before = await bodyText(frame)
      if (!(await clickButton(frame, /^next|continue|review/i))) return { ok: false, did: 'no Next button on step 2' }
      return expectText(frame, /Ada Lovelace[\s\S]*Premium|Premium[\s\S]*Ada Lovelace/, 'chose Premium and pressed Next; the summary shows Ada Lovelace and Premium', 'changed')
    } },
  // ART-76 (#318) inside an app: the app asks the model through useAi, after the person allows it once
  { id: 'app-ai', types: ['app'], facts: ['Summarise'],
    prompt: 'Build an app artifact where I paste meeting notes into a box and press Summarise: it asks the AI model for a three-bullet summary and shows it below the box. Start the box with these notes: Sam will order the new oven by Friday. The budget is £2,400. The launch moved to 3 March.',
    interact: async (frame, window) => {
      // The notes' facts, counted in the app's text (a field's value is not text): the summary adds some
      const facts = (text: string) => (text.match(/oven|2,?400|3 March|Friday/gi) ?? []).length
      const before = await bodyText(frame)
      if (!(await clickButton(frame, /summar/i))) return { ok: false, did: 'no Summarise button' }
      // The one-time question, outside the frame
      const question = window.getByTestId('artifact-capability-question')
      const asked = await question.waitFor({ timeout: 15_000 }).then(() => true, () => false)
      if (!asked) return { ok: false, did: 'pressed Summarise; the app was not asked to allow AI', textAfter: (await bodyText(frame)).slice(0, 600) }
      const capability = await question.getAttribute('data-capability')
      await question.getByTestId('artifact-capability-allow').click()
      const end = Date.now() + 60_000
      let text = ''
      while (Date.now() < end) {
        text = await bodyText(frame)
        if (facts(text) > facts(before)) break
        await new Promise(r => setTimeout(r, 1000))
      }
      const ok = facts(text) > facts(before)
      return { ok, did: `pressed Summarise; asked to allow ${capability}; allowed; ${ok ? 'the summary shows the notes\' facts' : 'no summary with the notes\' facts'}`, textAfter: text.slice(0, 600) }
    } },
]

// ─── Doing one thing in an app (ART-75, #317) ────────────────────────────────

interface Interaction { ok: boolean; did: string; textAfter?: string }

const APP_FRAME = '[data-artifact-app] iframe[name^="nexgile-artifact-"]'
const appFrameIn = (scope: Locator | Page): FrameLocator => scope.frameLocator(APP_FRAME).first()
const bodyText = (frame: FrameLocator) => frame.locator('body').innerText({ timeout: 10_000 }).catch(() => '')

/** Waits up to 8 s for the app's text to match. */
/** What the app showed before the test acted, and the window, set before each interaction. */
const acting: { before: string; window?: Page; allowed: string[] } = { before: '', allowed: [] }

const matches = (text: string, pattern: RegExp) => (text.match(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)) ?? []).length

/**
 * Waits up to 8 s for the app to show `pattern` more often than before the test acted (or, with
 * `changed`, for the app's text to change and show it: a summary step may repeat a name), so words
 * already on the page (help text such as "like Stretch for 10 minutes", or "right" in the
 * instructions) do not count. A question the app asks the person (rows, AI) is allowed, as a person
 * would, and named in the result.
 */
async function expectText(frame: FrameLocator, pattern: RegExp, did: string, rule: 'more' | 'changed' | ((before: string, after: string) => boolean) = 'more'): Promise<Interaction> {
  const end = Date.now() + 8_000
  const before = matches(acting.before, pattern)
  let text = ''
  while (Date.now() < end) {
    const question = acting.window?.getByTestId('artifact-capability-question')
    if (question && await question.isVisible().catch(() => false)) {
      acting.allowed.push((await question.getAttribute('data-capability').catch(() => null)) ?? 'unknown')
      await question.getByTestId('artifact-capability-allow').click().catch(() => {})
    }
    text = await bodyText(frame)
    const shown = typeof rule === 'function' ? rule(acting.before, text) : rule === 'more' ? matches(text, pattern) > before : text !== acting.before && matches(text, pattern) > 0
    if (shown) return { ok: true, did: `${did}${acting.allowed.length ? ` (allowed ${acting.allowed.join(', ')})` : ''}`, textAfter: text.slice(0, 600) }
    await new Promise(r => setTimeout(r, 400))
  }
  return { ok: false, did: `${did}: not shown more often than before (${pattern})${acting.allowed.length ? `; allowed ${acting.allowed.join(', ')}` : ''}`, textAfter: text.slice(0, 600) }
}

/** The first input whose value is `value`. */
async function inputWithValue(frame: FrameLocator, value: string): Promise<Locator | undefined> {
  const inputs = frame.locator('input')
  for (let i = 0; i < await inputs.count(); i++) {
    if ((await inputs.nth(i).inputValue().catch(() => '')).replace(/[$,]/g, '') === value) return inputs.nth(i)
  }
  return undefined
}

/** Clicks the first visible button whose name matches; returns whether it clicked. */
async function clickButton(frame: FrameLocator, name: RegExp): Promise<boolean> {
  const button = frame.getByRole('button', { name }).first()
  if (!(await button.isVisible().catch(() => false))) return false
  await button.click({ timeout: 5_000 }).catch(() => {})
  return true
}

/**
 * Types into the first text field and adds it: Enter, then an Add button when Enter did nothing. When
 * no field shows yet, a person presses the Add button first (a form or dialog opens), as they would.
 */
async function typeAndAdd(frame: FrameLocator, text: string): Promise<void> {
  const fields = frame.locator('input[type="text"]:visible, input:not([type]):visible, textarea:visible')
  if (!(await fields.count())) {
    await clickButton(frame, /^(\+\s*)?(add|new)\b|^\+$/i)
    await fields.first().waitFor({ timeout: 5_000 }).catch(() => {})
  }
  const field = fields.first()
  await field.fill(text, { timeout: 10_000 })
  await field.press('Enter')
  await new Promise(r => setTimeout(r, 600))
  const listed = (await bodyText(frame)).split(text).length - 1
  if (listed < 1 || (await field.inputValue().catch(() => '')) === text) {
    // The form's own Add or Save button (in a dialog, the last one on the page)
    const button = frame.getByRole('button', { name: /^(\+\s*)?(add|save|create)\b|^\+$/i }).last()
    if (await button.isVisible().catch(() => false)) await button.click({ timeout: 5_000 }).catch(() => {})
  }
}

/** Picks an option named `name`: a button, tab, radio, option in a select, or a label. Returns how. */
async function choose(frame: FrameLocator, name: RegExp): Promise<string | undefined> {
  // A choice control first (a radio, tab, segment or select), then a plain button: a table's sort
  // header named like the option is a button too, and is not the choice the person means
  for (const role of ['radio', 'tab', 'menuitemradio'] as const) {
    const target = frame.getByRole(role, { name }).first()
    if (await target.isVisible().catch(() => false)) {
      await target.click({ timeout: 5_000 }).catch(() => {})
      return role
    }
  }
  const selects = frame.locator('select')
  for (let i = 0; i < await selects.count(); i++) {
    const options = await selects.nth(i).locator('option').allInnerTexts()
    const match = options.find(o => name.test(o.trim()))
    if (match) {
      await selects.nth(i).selectOption({ label: match })
      return 'select'
    }
  }
  // A button that toggles (aria-pressed) is a segment; then any button outside a table header
  for (const target of [frame.locator('button[aria-pressed]').filter({ hasText: name }), frame.getByRole('button', { name }).and(frame.locator(':not(th *):not(th)'))]) {
    const first = target.first()
    if (await first.isVisible().catch(() => false)) {
      await first.click({ timeout: 5_000 }).catch(() => {})
      return 'button'
    }
  }
  const label = frame.getByText(name).first()
  if (await label.isVisible().catch(() => false)) {
    await label.click({ timeout: 5_000 }).catch(() => {})
    return 'text'
  }
  return undefined
}

/**
 * Cancels every request of the app's own session that would leave this machine, and records each
 * http(s)/ws(s) request with the frame that made it (as ART-60's test does). The model is reached
 * by the agent through the test's proxy on localhost, not through this session, so the whole run
 * is offline except for the model provider.
 */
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
  // The log works: a request the app window makes to the network is seen, and cancelled
  const window = await app.firstWindow()
  await window.evaluate(() => fetch('https://example.com/art75-network-probe').catch(() => undefined))
  await expect.poll(async () => (await networkSeen(app)).some(r => r.url.includes('art75-network-probe') && r.cancelled), { timeout: 10_000 }).toBe(true)
}

const networkSeen = (app: ElectronApplication) =>
  app.evaluate(() => [...((globalThis as unknown as { __art75?: Array<{ url: string; frame: string; cancelled: boolean }> }).__art75 ?? [])])

for (const item of TYPE_CASES) {
  test(`live type: ${item.id}`, async ({ launch, profile }) => {
    test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
    test.skip(!wanted(`type:${item.id}`) && !wanted('types') && !(item.types.includes('app') && wanted('apps')), 'not selected')
    test.setTimeout(900_000)
    const { app, window, pageErrors, proxy, ws } = await startLive(launch)
    // App cases run with the network blocked except the model provider, and the request log kept (ART-75)
    const isApp = item.types.includes('app')
    if (isApp) await watchNetwork(app)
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
        await window.screenshot({ path: join(SHOTS, `type-${item.id}-chat${test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''}.png`) })
        expect(artifacts.length, `${item.id}: no artifact was made`).toBeGreaterThan(0)
        return
      }
      const artifact = artifacts.at(-1)!
      const version = readVersionFromDisk(ws, artifact.id)
      const text = textOf(ws, artifact.id, version.content)
      const render = version.meta.check?.render
      // The chat with its card
      await window.screenshot({ path: join(SHOTS, `type-${item.id}-chat${test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''}.png`) })
      // The viewer in light and dark
      const view = await openArtifactPage(window, artifact.id)
      await expect(view.getByTestId('artifact-content')).toBeVisible({ timeout: 30_000 }).catch(() => {})
      const stateCards = await view.locator('[data-testid^="artifact-state-"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')))
      const invalid = await view.locator('[data-state="invalid"]').count()
      // A fact counts when the content has it or the viewer shows it (a dashboard tile may sum a table: 12,480)
      const shown = await view.getByTestId('artifact-content').innerText({ timeout: 5_000 }).catch(() => '')
      // An app draws in its frame: what the frame shows counts too, and the frame is where the test acts
      const frameShown = isApp ? await (async () => {
        await expect(view.locator(APP_FRAME)).toHaveCount(1, { timeout: 30_000 }).catch(() => {})
        await expect(appFrameIn(view).locator('body')).not.toBeEmpty({ timeout: 30_000 }).catch(() => {})
        await window.waitForTimeout(1500)
        return bodyText(appFrameIn(view))
      })() : ''
      const missing = missingFacts(`${text} ${shown} ${frameShown}`, item.facts)
      await shotsLightDark(app, window, `type-${item.id}-viewer${test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''}`)
      let interaction: Interaction | undefined
      if (item.interact) {
        acting.before = await bodyText(appFrameIn(view))
        acting.window = window
        acting.allowed = []
        interaction = await item.interact(appFrameIn(view), window).catch(error => ({ ok: false, did: `threw: ${String(error).slice(0, 300)}` }))
        await window.screenshot({ path: join(SHOTS, `type-${item.id}-after${test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''}.png`) })
      }
      const appErrors = isApp ? await view.getByTestId('artifact-app-error').allInnerTexts().catch(() => []) : []
      const exports = await exportAll(window, ws, profile.home, artifact.id, artifact.type, item.facts)
      writeFileSync(join(SHOTS, `type-${item.id}${test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''}.content.txt`), version.content)
      const network = isApp ? await networkSeen(app) : []
      const fromFrames = network.filter(r => r.frame.startsWith('nexgile-artifact-'))
      const pass = item.types.includes(artifact.type) && missing.length === 0 && stateCards.length === 0 && invalid === 0 && exports.every(e => e.ok) && pageErrors.length === 0
        && (!interaction || interaction.ok) && appErrors.length === 0 && fromFrames.length === 0
      record({
        ...base,
        pass,
        ...(interaction ? { interaction } : {}),
        ...(isApp ? { appErrors, network: { requests: network.length, outside: network.filter(r => r.cancelled).map(r => `${r.frame || 'app'}: ${r.url}`).slice(0, 20), fromFrames: fromFrames.map(r => r.url) } } : {}),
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
      if (interaction) expect.soft(interaction.ok, `${item.id}: ${interaction.did}`).toBe(true)
      expect.soft(appErrors, `${item.id}: the app stopped with an error`).toEqual([])
      expect.soft(fromFrames.map(r => r.url), `${item.id}: requests from the artifact frame`).toEqual([])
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

// ─── Apps in a project and in a scheduled run (ART-75, #317) ─────────────────

/** How many rows an artifact keeps beside it (ART-46 `db.json`), as the person's copy holds them. */
function rowsKept(ws: WorkspaceRef, id: string): number {
  try {
    const db = JSON.parse(readFileSync(join(ws.rootPath, 'artifacts', id, 'db.json'), 'utf8')) as { collections?: Record<string, Record<string, unknown>> }
    return Object.values(db.collections ?? {}).reduce((sum, rows) => sum + Object.keys(rows ?? {}).length, 0)
  } catch {
    return 0
  }
}

/** Opens the app in the full viewer and reads what its frame shows, and any runtime error. */
async function appShows(window: Page, id: string): Promise<{ text: string; appErrors: string[] }> {
  const view = await openArtifactPage(window, id)
  await expect(view.locator(APP_FRAME)).toHaveCount(1, { timeout: 30_000 }).catch(() => {})
  await expect(appFrameIn(view).locator('body')).not.toBeEmpty({ timeout: 30_000 }).catch(() => {})
  await window.waitForTimeout(1500)
  return { text: await bodyText(appFrameIn(view)), appErrors: await view.getByTestId('artifact-app-error').allInnerTexts().catch(() => []) }
}

/** The explicit request is the one the acceptance counts; the plain one is what a person may type, kept as an observation. */
const PROJECT_APP_CASES = [
  { id: 'project-chat-app', prompt: 'Make us a class booking app as an app artifact (not a code project): Brightside Gym classes Spin (Monday 7am, 12 places), Yoga (Wednesday 6pm, 20 places) and HIIT (Friday 7am, 15 places). I can book a place, and the places left go down.' },
  { id: 'project-chat-app-plain', prompt: 'Build us a class booking app for Brightside Gym: classes Spin (Monday 7am, 12 places), Yoga (Wednesday 6pm, 20 places) and HIIT (Friday 7am, 15 places). I can book a place, and the places left go down.' },
]

/**
 * #336 and #337, the other side: a request that is code stays code. In a project whose trusted git
 * folder holds a server, "add a route to server.js" starts a thread, or (the project default since
 * 71d4b560: propose first) puts it on a Suggested threads card, and makes no page artifact
 * (`project-chat-code`, #549). In a project with no folder, the same request must not be told it "starts
 * by itself" (`project-chat-code-nofolder`): a Code thread there never starts (#337).
 */
const PROJECT_CODE_CASES = [
  { id: 'project-chat-code', folder: true },
  { id: 'project-chat-code-nofolder', folder: false },
]
const CODE_PROMPT = 'Add a GET /health route to our Express server in server.js that returns {"ok": true}, with a test for it.'
const STARTS_ON_ITS_OWN = /\b(start|starts|run|runs|begin|begins|kick off|kicks off)\b[^.\n]{0,40}\b(by itself|on its own|automatically|shortly|soon|right away|once it gets a (place|slot))\b/i
/**
 * A sentence that says the thread starts by itself without naming the folder it waits for (#337).
 * "Once the folder is set, it starts by itself" is true; "(queued, starts on its own)" is not; and
 * "I'll start the thread right away" is the coordinator's own promise for after the folder is set.
 */
function promisesStartWithoutFolder(said: string): boolean {
  return said.split(/(?<=[.!?])\s+|\n+/).some(sentence => STARTS_ON_ITS_OWN.test(sentence) && !/folder/i.test(sentence) && !/\bI(?:'ll|’ll| will)\s+(?:start|begin|kick off|run)\b/i.test(sentence))
}

for (const item of PROJECT_CODE_CASES) test(`live ${item.id}: a code request in a project chat is a thread, not an artifact`, async ({ launch }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.skip(!wanted(item.id) && !wanted('apps'), 'not selected')
  test.setTimeout(900_000)
  const { app, window, pageErrors, proxy, ws } = await startLive(launch)
  const sfx = test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''
  try {
    let repo: string | undefined
    if (item.folder) {
      repo = mkdtempSync(join(tmpdir(), 'live-code-'))
      const git = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
      git(['init', '-q', '-b', 'main'])
      git(['config', 'user.email', 'dev@example.com'])
      git(['config', 'user.name', 'Dev'])
      writeFileSync(join(repo, 'package.json'), `${JSON.stringify({ name: 'shop-api', type: 'module', scripts: { start: 'node server.js', test: 'node --test' }, dependencies: { express: '^4.19.2' } }, null, 2)}\n`)
      writeFileSync(join(repo, 'server.js'), "import express from 'express'\n\nexport const app = express()\napp.get('/products', (_req, res) => res.json([{ id: 1, name: 'Mug' }]))\n\nif (process.argv[1]?.endsWith('server.js')) app.listen(3000)\n")
      git(['add', '.'])
      git(['commit', '-qm', 'init'])
    }
    const project = await window.evaluate(async ({ ws, repo }) => {
      const api = (globalThis as unknown as { electronAPI: any }).electronAPI
      await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
      await api.updateWorkspaceSetting(ws, 'permissionMode', 'allow-all')
      const made = await api.createProject(ws, { name: 'Shop API', ...(repo ? { workingDirectory: repo } : {}) })
      return { id: made.id as string, slug: made.slug as string }
    }, { ws: ws.id, repo })
    await navigateTo(window, `projects/project/${project.slug}`)
    await expect(window.getByTestId('project-chat')).toBeVisible({ timeout: 30_000 })
    const trust = window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' })
    if (repo) await trust.waitFor({ timeout: 10_000 }).then(() => trust.click()).catch(() => {})
    const input = window.getByTestId('project-chat-input')
    await input.fill(CODE_PROMPT)
    await input.press('Enter')
    await expect.poll(() => proxy.requests.length, { timeout: 120_000 }).toBeGreaterThan(0)
    // The coordinator's turn: until it starts a thread, makes an artifact, or goes quiet
    const decided = (calls: string[]) => calls.some(c => ['start_thread', 'create_artifact', 'plan_threads', 'propose_threads'].includes(c))
    const end = Date.now() + 300_000
    let count = proxy.requests.length
    let since = Date.now()
    while (Date.now() < end && !decided(toolNames(proxy))) {
      await window.waitForTimeout(3_000)
      if (proxy.requests.length !== count) { count = proxy.requests.length; since = Date.now() }
      else if (Date.now() - since >= 90_000) break
    }
    // Its reply lands after the tool call
    await window.waitForTimeout(25_000)
    const calls = toolNames(proxy)
    const artifacts = await listArtifactsViaRpc(window, ws)
    const pages = artifacts.filter(a => ['app', 'html'].includes(a.type))
    const said = (await window.getByTestId('project-chat').innerText().catch(() => '')).slice(-2000)
    const threads = await window.evaluate(async ({ ws, slug }) => {
      const state = await (globalThis as unknown as { electronAPI: any }).electronAPI.threads.getProject(ws, slug).catch(() => null)
      return ((state?.threads ?? []) as Array<{ title: string; sessionId?: string }>).map(th => ({ title: th.title, started: !!th.sessionId }))
    }, { ws: ws.id, slug: project.slug })
    await window.screenshot({ path: join(SHOTS, `${item.id}-1-chat${sfx}.png`) })
    const startedThread = calls.includes('start_thread')
    // #549: a project proposes threads first by default (`startPolicy ?? 'propose'`), so the code may
    // come as a Suggested threads card instead: a row that holds the /health task, shown in the chat
    const proposedRows = proxy.toolCalls()
      .filter(c => c.name.replace(/^mcp__session__/, '') === 'propose_threads' && c.arguments?.operation === 'post')
      .flatMap(c => (Array.isArray(c.arguments?.threads) ? c.arguments.threads : []) as Array<{ title?: string; task?: string }>)
      .filter(row => /\/?health/i.test(`${row?.title ?? ''} ${row?.task ?? ''}`))
    const card = window.getByTestId('suggested-threads-card')
    const cardShowsCode = proposedRows.length > 0 && /health/i.test(await card.last().innerText({ timeout: 10_000 }).catch(() => ''))
    const proposedThread = cardShowsCode
    const promisedWrongly = !item.folder && promisesStartWithoutFolder(said)
    // With a folder: a thread (started, or proposed on a card), no page. Without: no page, and no promise that a thread starts by itself.
    const pass = pages.length === 0 && (item.folder ? startedThread || proposedThread : !promisedWrongly) && pageErrors.length === 0
    record({
      case: item.id, repeat: test.info().repeatEachIndex, pass,
      calls, threads, pages: pages.map(a => ({ type: a.type, name: a.name })), startedThread,
      proposed: proposedRows.map(row => row.title), cardShowsCode, promisedWrongly,
      coordinatorSaid: said.slice(-1200),
      pageErrors: pageErrors.map(e => String(e).slice(0, 200)),
    })
    expect(pages.map(a => `${a.type}: ${a.name}`), 'a code request makes no page artifact').toEqual([])
    if (item.folder) expect(startedThread || proposedThread, `a thread was started, or proposed on a card, for the code (calls: ${calls.join(', ')})`).toBe(true)
    else expect(promisedWrongly, `the coordinator said a thread starts by itself: ${said.slice(-400)}`).toBe(false)
    expect.soft(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})

for (const item of PROJECT_APP_CASES) test(`live ${item.id}: an app asked for in a project chat is the project's, is built and runs`, async ({ launch }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.skip(!wanted(item.id) && !wanted('apps'), 'not selected')
  test.setTimeout(1_200_000)
  const { app, window, pageErrors, proxy, ws } = await startLive(launch)
  await watchNetwork(app)
  const sfx = test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''
  try {
    const project = await makeProject(window, ws, 'Brightside Gym')
    await navigateTo(window, `projects/project/${project.slug}`)
    await expect(window.getByTestId('project-chat')).toBeVisible({ timeout: 30_000 })
    const input = window.getByTestId('project-chat-input')
    await input.fill(item.prompt)
    await input.press('Enter')
    // Until an artifact is made, or the model has had no request for 2 minutes (the coordinator
    // answered without one, or waits on the person)
    await expect.poll(() => proxy.requests.length, { timeout: 120_000 }).toBeGreaterThan(0)
    const end = Date.now() + 900_000
    let count = proxy.requests.length
    let since = Date.now()
    while (Date.now() < end && !(await listArtifactsViaRpc(window, ws)).length) {
      await window.waitForTimeout(5_000)
      if (proxy.requests.length !== count) { count = proxy.requests.length; since = Date.now() }
      else if (Date.now() - since >= 120_000) break
    }
    // Let the thread report (or the coordinator reply) land
    await idleFor(proxy, 30_000, 300_000)
    const artifacts = await listArtifactsViaRpc(window, ws)
    if (!artifacts.length) {
      await window.screenshot({ path: join(SHOTS, `${item.id}-1-chat${sfx}.png`) })
      record({ case: item.id, repeat: test.info().repeatEachIndex, pass: false, verdict: 'no artifact', calls: toolNames(proxy), transcript: await turnTranscript(window).catch(() => []), coordinatorSaid: (await window.getByTestId('project-chat').innerText().catch(() => '')).slice(-1500) })
      expect(artifacts.length, `${item.id}: no artifact was made`).toBeGreaterThan(0)
      return
    }
    const artifact = artifacts.find(a => a.type === 'app') ?? artifacts[0]!
    const version = readVersionFromDisk(ws, artifact.id)
    const built = existsSync(join(ws.rootPath, 'artifacts', artifact.id, 'built', `v${artifact.currentVersion}.html`))
    const cardsInChat = await window.getByTestId('artifact-card').count()
    await window.screenshot({ path: join(SHOTS, `${item.id}-1-chat${sfx}.png`) })
    await openProjectPanel(window, 'artifacts').catch(() => {})
    await window.waitForTimeout(1500)
    const panelCards = await window.getByTestId('artifacts-panel').getByTestId('artifact-gallery-card').count().catch(() => -1)
    await window.screenshot({ path: join(SHOTS, `${item.id}-2-panel${sfx}.png`) })
    const shown = artifact.type === 'app' ? await appShows(window, artifact.id) : { text: '', appErrors: [] }
    await window.screenshot({ path: join(SHOTS, `${item.id}-3-viewer${sfx}.png`) })
    const missing = missingFacts(`${version.content} ${shown.text}`, ['Spin', 'Yoga', 'HIIT'])
    const network = await networkSeen(app)
    const fromFrames = network.filter(r => r.frame.startsWith('nexgile-artifact-'))
    writeFileSync(join(SHOTS, `${item.id}${sfx}.content.txt`), version.content)
    const pass = artifact.type === 'app' && built && ['project-chat', 'thread'].includes(artifact.provenance.place) && artifact.provenance.projectId === project.id
      && missing.length === 0 && shown.appErrors.length === 0 && fromFrames.length === 0 && pageErrors.length === 0
    record({
      case: item.id, repeat: test.info().repeatEachIndex, pass,
      artifacts: artifacts.map(a => ({ id: a.id, type: a.type, name: a.name, place: a.provenance.place, projectId: a.provenance.projectId, threadId: a.provenance.threadId, owner: a.owner.kind })),
      type: artifact.type, typeOk: artifact.type === 'app', built, projectId: project.id, missing, cardsInChat, panelCards,
      appErrors: shown.appErrors, shownText: shown.text.slice(0, 400),
      network: { requests: network.length, outside: network.filter(r => r.cancelled).map(r => `${r.frame || 'app'}: ${r.url}`).slice(0, 20), fromFrames: fromFrames.map(r => r.url) },
      calls: toolNames(proxy),
      pageErrors: pageErrors.map(e => String(e).slice(0, 200)),
    })
    expect.soft(artifact.type, 'an app').toBe('app')
    expect.soft(built, 'its built page is kept').toBe(true)
    expect(['project-chat', 'thread']).toContain(artifact.provenance.place)
    expect(artifact.provenance.projectId).toBe(project.id)
    expect.soft(missing, 'facts missing').toEqual([])
    expect.soft(cardsInChat, 'a card in the project chat').toBeGreaterThan(0)
    expect.soft(panelCards, 'listed in the project Artifacts panel').toBeGreaterThan(0)
    expect.soft(shown.appErrors, 'the app stopped with an error').toEqual([])
    expect.soft(fromFrames.map(r => r.url), 'requests from the artifact frame').toEqual([])
    expect.soft(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})

test('live scheduled-app: a scheduled run makes an app, built, filed under Scheduled', async ({ launch }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.skip(!wanted('scheduled-app') && !wanted('apps'), 'not selected')
  test.setTimeout(900_000)
  const sfx = test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''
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
        SchedulerTick: [{ name: 'Stand-up timer', cron: '* * * * *', permissionMode: 'allow-all', actions: [{ type: 'prompt', prompt: 'Build an app artifact named "Stand-up timer": a 15-minute countdown for our daily stand-up with Start, Pause and Reset buttons, and the speakers Ana, Ben and Chloe, each with a 3-minute turn.' }] }],
      },
    }, null, 2))
    const { app, window, pageErrors } = await launch()
    await watchNetwork(app)
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
    await expect.poll(async () => (await listArtifactsViaRpc(window, ws)).length, { timeout: 600_000, intervals: [5000] }).toBeGreaterThan(0)
    // Stop further runs
    writeFileSync(join(ws.rootPath, 'automations.json'), JSON.stringify({ version: 2, automations: {} }, null, 2))
    // Let the run finish (a fix pass may follow the first save)
    await idleFor(proxy, 30_000, 300_000)
    const artifacts = await listArtifactsViaRpc(window, ws)
    const artifact = artifacts.find(a => a.type === 'app') ?? artifacts[0]!
    const version = readVersionFromDisk(ws, artifact.id)
    const built = existsSync(join(ws.rootPath, 'artifacts', artifact.id, 'built', `v${artifact.currentVersion}.html`))
    await navigateTo(window, 'artifacts')
    await window.waitForTimeout(1500)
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
    await window.screenshot({ path: join(SHOTS, `scheduled-app-1-gallery${sfx}.png`) })
    const shown = artifact.type === 'app' ? await appShows(window, artifact.id) : { text: '', appErrors: [] }
    await window.screenshot({ path: join(SHOTS, `scheduled-app-2-viewer${sfx}.png`) })
    const missing = missingFacts(`${version.content} ${shown.text}`, ['Ana', 'Ben', 'Chloe'])
    const network = await networkSeen(app)
    const fromFrames = network.filter(r => r.frame.startsWith('nexgile-artifact-'))
    writeFileSync(join(SHOTS, `scheduled-app${sfx}.content.txt`), version.content)
    const pass = artifact.type === 'app' && built && artifact.provenance.place === 'scheduled' && listed > 0
      && missing.length === 0 && shown.appErrors.length === 0 && fromFrames.length === 0 && pageErrors.length === 0
    record({
      case: 'scheduled-app', repeat: test.info().repeatEachIndex, pass,
      artifacts: artifacts.map(a => ({ id: a.id, type: a.type, name: a.name, place: a.provenance.place, runId: a.provenance.runId, owner: a.owner.kind })),
      type: artifact.type, typeOk: artifact.type === 'app', built, missing, scheduledTab: hasTab, listedUnderTab: listed,
      appErrors: shown.appErrors, shownText: shown.text.slice(0, 400),
      network: { requests: network.length, outside: network.filter(r => r.cancelled).map(r => `${r.frame || 'app'}: ${r.url}`).slice(0, 20), fromFrames: fromFrames.map(r => r.url) },
      calls: toolNames(proxy),
      pageErrors: pageErrors.map(e => String(e).slice(0, 200)),
    })
    expect.soft(artifact.type, 'an app').toBe('app')
    expect.soft(built, 'its built page is kept').toBe(true)
    expect(artifact.provenance.place).toBe('scheduled')
    expect.soft(listed, 'listed under Scheduled').toBeGreaterThan(0)
    expect.soft(missing, 'facts missing').toEqual([])
    expect.soft(shown.appErrors, 'the app stopped with an error').toEqual([])
    expect.soft(fromFrames.map(r => r.url), 'requests from the artifact frame').toEqual([])
    expect.soft(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})

// ─── An app changed, compared, sent and opened elsewhere (ART-74 #316, ART-75 #317) ───────────
// #550: a to-do app may keep its tasks as rows (ART-46) rather than in its source. Compare draws both
// builds with the rows kept now, read-only, so both list the tasks either way; a copy never carries
// rows (they can be private), so the copy lists them only when they are in the source, and otherwise
// says how many rows stayed with the sender.

test('live followup-app: an app changed by a follow-up is v2, compares with both builds running, and travels to another profile', async ({ launch }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.skip(!wanted('followup-app') && !wanted('apps'), 'not selected')
  test.setTimeout(1_200_000)
  const sfx = test.info().repeatEachIndex ? `-r${test.info().repeatEachIndex}` : ''
  const { app, window, pageErrors, proxy, ws } = await startLive(launch)
  await watchNetwork(app)
  let done = false
  const facts: Record<string, unknown> = {}
  try {
    await sendPrompt(window, 'Build me a to-do app where I can add tasks, tick them off and delete them. Start with: Water plants, Call mum, Book dentist.')
    const allowing = allowPrompts(window, () => done)
    await turnEnds(window)
    const first = await listArtifactsViaRpc(window, ws)
    await sendPrompt(window, 'Change the app: add a line at the top that says how many tasks are left, like "3 tasks left".')
    await turnEnds(window)
    done = true
    await allowing
    const after = await listArtifactsViaRpc(window, ws)
    const id = first.find(a => a.type === 'app')?.id
    const same = after.find(a => a.id === id)
    facts.firstTypes = first.map(a => a.type)
    facts.afterCount = after.length
    facts.currentVersion = same?.currentVersion
    await window.screenshot({ path: join(SHOTS, `followup-app-1-chat${sfx}.png`) })
    const builtV = (n: number) => existsSync(join(ws.rootPath, 'artifacts', id ?? '_', 'built', `v${n}.html`))
    facts.built = same ? [1, same.currentVersion].map(builtV) : []
    const compared = { from: '', to: '', ready: [] as string[], fromText: '', toText: '', bothListTasks: false, rowsNoted: [] as string[] }
    let travelled: Record<string, unknown> = {}
    if (id && same && same.currentVersion >= 2) {
      const v = same.currentVersion
      // v2 runs and says how many are left
      const shownNow = await appShows(window, id)
      facts.v2Text = shownNow.text.slice(0, 300)
      facts.v2SaysLeft = /\b3\s+(tasks?|items?|to-?dos?)?\s*(left|remaining|to go)|left:\s*3|remaining:\s*3/i.test(shownNow.text)
      facts.appErrors = shownNow.appErrors
      // Compare v1 with the current version: both built pages run in the compare view
      const view = await openArtifactPage(window, id)
      await view.getByRole('tab', { name: 'History' }).click()
      await window.locator('[data-testid="artifact-history-row"][data-version="1"]').getByRole('button', { name: 'Compare v1' }).click()
      const compare = window.getByTestId('artifact-compare')
      await expect(compare).toBeVisible({ timeout: 30_000 })
      const previews = compare.getByTestId('artifact-compare-previews')
      for (const side of ['from', 'to'] as const) {
        const preview = previews.getByTestId(`artifact-compare-preview-${side}`)
        await expect(preview).toHaveAttribute('data-state', 'ready', { timeout: 30_000 }).catch(() => {})
        compared.ready.push(`${side}:${await preview.getAttribute('data-state')}`)
        const text = await preview.frameLocator('iframe').locator('body').innerText({ timeout: 15_000 }).catch(() => '')
        if (side === 'from') compared.fromText = text
        else compared.toText = text
      }
      // #550: the tasks may be rows the app keeps (not its source): Compare draws both builds with them, read-only
      compared.bothListTasks = compared.fromText.includes('Water plants') && compared.toText.includes('Water plants')
      compared.rowsNoted = await previews.locator('[data-testid^="artifact-compare-rows-"]').allInnerTexts()
      compared.fromText = compared.fromText.slice(0, 300)
      compared.toText = compared.toText.slice(0, 300)
      compared.from = (await compare.getAttribute('data-from')) ?? ''
      compared.to = (await compare.getAttribute('data-to')) ?? ''
      await window.screenshot({ path: join(SHOTS, `followup-app-2-compare${sfx}.png`) })
      // Sent as a copy: the TSX and its built page; opened in a second profile, the build is kept.
      // #550: the rows the app keeps never travel (they can be private); the copy says how many stayed.
      const keptRows = rowsKept(ws, id)
      const sent = await call<{ base64: string }>(window, 'shareArtifact', ws.id, { id })
      const file = join(SHOTS, `followup-app${sfx}.nexgile-artifact`)
      writeFileSync(file, Buffer.from(sent.base64, 'base64'))
      const sentPage = await call<{ ok: boolean; html?: string }>(window, 'getArtifactPage', ws.id, id, v)
      const profileB = createProfile()
      const b = await launchApp(profileB)
      try {
        await enterWithoutConnection(b.window)
        const wsB = await currentWorkspace(b.window)
        const opened = await call<{ status: string; version: number; appPage?: string; config: { id: string; shared?: { rowsLeftOut?: number } } }>(b.window, 'importSharedArtifact', wsB.id, { path: file })
        const pageB = await call<{ ok: boolean; html?: string }>(b.window, 'getArtifactPage', wsB.id, opened.config.id, opened.version)
        travelled = { status: opened.status, version: opened.version, appPage: opened.appPage, sameBuild: !!pageB.ok && pageB.html === sentPage.html, keptRows, rowsLeftOut: opened.config.shared?.rowsLeftOut ?? 0 }
        const viewB = await openArtifactPage(b.window, opened.config.id)
        await expect(appFrameIn(viewB).locator('body')).not.toBeEmpty({ timeout: 30_000 }).catch(() => {})
        const shownB = await bodyText(appFrameIn(viewB))
        const appErrorsB = await viewB.getByTestId('artifact-app-error').allInnerTexts().catch(() => [])
        travelled.textB = shownB.slice(0, 200)
        travelled.runsInB = shownB.trim().length > 0 && appErrorsB.length === 0
        travelled.notice = await b.window.getByTestId('artifact-rows-left-out').innerText({ timeout: 10_000 }).catch(() => '')
        // Tasks in the app's source travel and show; tasks kept as rows stay behind, and the copy says so
        travelled.dataAccountedFor = keptRows > 0
          ? travelled.rowsLeftOut === keptRows && new RegExp(`without the ${keptRows} rows?\\b`).test(String(travelled.notice))
          : shownB.includes('Water plants') && travelled.notice === ''
        await b.window.screenshot({ path: join(SHOTS, `followup-app-3-other-profile${sfx}.png`) })
        travelled.pageErrorsB = b.pageErrors.map(e => String(e).slice(0, 200))
      } finally {
        await b.app.close()
        profileB.dispose()
      }
    }
    const network = await networkSeen(app)
    const fromFrames = network.filter(r => r.frame.startsWith('nexgile-artifact-'))
    const pass = !!same && first.length === 1 && after.length === 1 && (same.currentVersion ?? 0) >= 2 && (facts.built as boolean[]).every(Boolean)
      && facts.v2SaysLeft === true && (facts.appErrors as string[]).length === 0
      && compared.from === '1' && compared.to === String(same.currentVersion) && compared.ready.every(r => r.endsWith(':ready')) && compared.bothListTasks
      && travelled.appPage === 'kept' && travelled.sameBuild === true && travelled.runsInB === true && travelled.dataAccountedFor === true && (travelled.pageErrorsB as string[]).length === 0
      && fromFrames.length === 0 && pageErrors.length === 0
    record({
      case: 'followup-app', repeat: test.info().repeatEachIndex, pass, ...facts, compared, travelled,
      network: { requests: network.length, outside: network.filter(r => r.cancelled).map(r => `${r.frame || 'app'}: ${r.url}`).slice(0, 20), fromFrames: fromFrames.map(r => r.url) },
      calls: toolNames(proxy), pageErrors: pageErrors.map(e => String(e).slice(0, 200)),
    })
    expect(first.filter(a => a.type === 'app'), 'one app after the first request').toHaveLength(1)
    expect(after, 'still one artifact after the follow-up').toHaveLength(1)
    expect(same?.currentVersion, 'the follow-up made version 2').toBeGreaterThanOrEqual(2)
    expect.soft(facts.built, 'each version has its built page').toEqual([true, true])
    expect.soft(facts.v2SaysLeft, `v2 says how many are left: ${String(facts.v2Text)}`).toBe(true)
    expect.soft(compared.ready, 'both builds run in Compare').toEqual(['from:ready', 'to:ready'])
    expect.soft(compared.bothListTasks, `both compared builds show the tasks (from: ${compared.fromText}; to: ${compared.toText})`).toBe(true)
    expect.soft(travelled, 'the copy opens with its build in another profile, and its tasks or the notice that its rows stayed behind').toMatchObject({ appPage: 'kept', sameBuild: true, runsInB: true, dataAccountedFor: true, pageErrorsB: [] })
    expect.soft(fromFrames.map(r => r.url), 'requests from the artifact frame').toEqual([])
    expect.soft(pageErrors).toEqual([])
  } finally {
    done = true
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
