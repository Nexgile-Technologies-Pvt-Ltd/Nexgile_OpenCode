/**
 * The render check of app artifacts (ART-73, #315), end to end in Chromium: each fixture app is built
 * by the app compiler, sealed as the check seals it (`sealPage`), drawn at 390 and 1280 px in light
 * and dark with the check's own in-page scripts (`MEASURE_RENDER`, `READ_APP_STATE`, the click pass
 * `CLICK_BUTTONS`), and linted with `lintRenders`. Playwright's Chromium stands in for the hidden
 * Electron windows; everything the check reads from the page is the same code.
 *
 * Acceptance: the app that throws on load, the one that renders nothing, the one that throws on a
 * click and the one with a key warning each give their finding and no other; the clean app gives
 * none at either width or theme; the check of a 400-line app stays within the step timeout.
 */
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test'
import { electronStub } from './support/electron-stub'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inlineArtifactKit } from '@nexgile/shared/artifacts/kit'
import { APP_ERRORS_KEY, APP_WARNINGS_KEY } from '@nexgile/shared/artifacts/app-check'
import {
  lintRenders,
  type AppRenderEvents,
  RENDER_CHECK_STEP_TIMEOUT_MS,
  RENDER_CHECK_THEMES,
  RENDER_CHECK_WIDTHS,
  type RenderEvents,
  type RenderFinding,
  type RenderMeasure,
  type RenderOfOne,
} from '@nexgile/shared/artifacts/render-check'
import {
  CLICK_BUTTONS,
  MEASURE_RENDER,
  pageScript,
  READ_APP_STATE,
  SETTLE_PAGE,
  type AppState,
  type ClickPassResult,
} from '@nexgile/ui/artifacts/render-check-measure'
import { buildAppArtifact, setAppBuildKit, stopAppBuildWorker } from '../../../../../packages/server-core/src/artifacts/app-build'
import { builtKitReader } from '../../../../../packages/shared/src/artifacts/__tests__/kit-source'
import { launchTestBrowser, releaseTestBrowser } from '../../../../../packages/shared/src/artifacts/__tests__/test-browser'
import { CLEAN_APP, EMPTY_APP, KEY_WARNING_APP, longApp, taskApp, THROWS_ON_CLICK_APP, THROWS_ON_LOAD_APP } from './app-check-fixtures'

mock.module('electron', () => ({ ...electronStub, BrowserWindow: class {}, session: {} }))
// Put the stub back for the files that run after this one in the same `bun test` (DSK-13)
afterAll(() => {
  mock.module('electron', () => electronStub)
})
const {
  addAppState,
  addClickPass,
  APP_CHECK_SCRIPT,
  APP_CLICK_BUDGET_MS,
  APP_CLICK_MAX_BUTTONS,
  APP_CLICK_WIDTH,
  missingKitFiles,
  rowWritesNote,
  sealPage,
  ROWS_AT_REST_SCRIPT,
} = await import('../artifact-render-check')

type Browser = import('playwright').Browser

const kit = builtKitReader()
let browser: Browser | null = null

beforeAll(async () => {
  setAppBuildKit(kit)
  try {
    browser = await launchTestBrowser()
  } catch {
    browser = null
  }
})
afterAll(async () => {
  await releaseTestBrowser(browser)
  setAppBuildKit(null)
  await stopAppBuildWorker()
})

interface Checked {
  findings: RenderFinding[]
  events: RenderEvents
  /** The longest single step, as the check times each one. */
  longestStepMs: number
}

/** Times one step as the check does: each has `RENDER_CHECK_STEP_TIMEOUT_MS`. */
async function step<T>(times: number[], work: Promise<T>): Promise<T> {
  const started = performance.now()
  const result = await work
  times.push(performance.now() - started)
  return result
}

/** The render check of an app's TSX, as `artifact-render-check.ts` runs it, in Chromium. */
async function checkApp(tsx: string): Promise<Checked> {
  const built = await buildAppArtifact(tsx)
  if (!built.ok) throw new Error(built.errors.map(error => error.message).join('\n'))
  const page = sealPage(await inlineArtifactKit(built.html, kit), true, true)
  const app: AppRenderEvents = { errors: [], rootEmpty: false, warnings: [], clicks: [] }
  const events: RenderEvents = { console: [], pageErrors: [], blocked: [], missingKit: missingKitFiles(page), notes: [], app }
  const renders: RenderOfOne[] = []
  const times: number[] = []
  for (const width of RENDER_CHECK_WIDTHS) {
    const context = await browser!.newContext({ viewport: { width, height: width < 768 ? 844 : 800 }, offline: true })
    const tab = await context.newPage()
    tab.on('console', message => {
      if (message.type() === 'error') events.console.push(message.text())
    })
    tab.on('pageerror', error => events.pageErrors.push(`${error.name}: ${error.message}`))
    await step(times, tab.setContent(page))
    for (const theme of RENDER_CHECK_THEMES) {
      await tab.emulateMedia({ colorScheme: theme })
      await step(times, tab.evaluate(pageScript(SETTLE_PAGE)))
      const measure = (await step(
        times,
        tab.evaluate(pageScript(MEASURE_RENDER, { literals: renders.length === 0, maxElements: 4000, skipStyles: 'style[data-kit]' })),
      )) as RenderMeasure
      addAppState(app, (await tab.evaluate(pageScript(READ_APP_STATE, { errors: APP_ERRORS_KEY, warnings: APP_WARNINGS_KEY }))) as AppState, renders.length === 0)
      renders.push({ width, theme, measure })
    }
    const writes = (await tab.evaluate('window.__nexgileRenderCheckRowWrites || []')) as string[]
    const note = rowWritesNote(writes, true)
    if (note) events.notes!.push(note)
    if (width === APP_CLICK_WIDTH) {
      await step(times, tab.setContent(page))
      await tab.evaluate(pageScript(SETTLE_PAGE))
      addAppState(app, (await tab.evaluate(pageScript(READ_APP_STATE, { errors: APP_ERRORS_KEY, warnings: APP_WARNINGS_KEY }))) as AppState, false)
      const pass = (await step(
        times,
        tab.evaluate(pageScript(CLICK_BUTTONS, { errors: APP_ERRORS_KEY, maxButtons: APP_CLICK_MAX_BUTTONS, budgetMs: APP_CLICK_BUDGET_MS, settleMs: 25 })),
      )) as ClickPassResult
      addClickPass(app, pass)
    }
    await context.close()
  }
  return { findings: lintRenders(renders, events), events, longestStepMs: Math.max(...times) }
}

const kinds = (findings: readonly RenderFinding[]) => findings.map(finding => finding.kind)
const shown = (checked: Checked) => JSON.stringify(checked.findings, null, 2)

describe('the render check of app artifacts (ART-73)', () => {
  it('finds nothing in a clean app at either width or theme', async () => {
    if (!browser) return
    const checked = await checkApp(CLEAN_APP)
    expect(checked.findings, shown(checked)).toEqual([])
    expect(checked.events.app!.clicked).toBeGreaterThanOrEqual(2)
  }, 60_000)

  it('finds nothing in the @nexgile/ui showcase, every component on one page', async () => {
    if (!browser) return
    const checked = await checkApp(readFileSync(join(import.meta.dir, '..', '..', '..', 'e2e', 'fixtures', 'artifacts', 'app-ui-showcase.tsx'), 'utf8'))
    expect(checked.findings, shown(checked)).toEqual([])
    expect(checked.events.app!.clicked).toBeGreaterThan(0)
  }, 60_000)

  it('says that the app stopped with an error as it loaded, and nothing else', async () => {
    if (!browser) return
    const checked = await checkApp(THROWS_ON_LOAD_APP)
    expect(kinds(checked.findings), shown(checked)).toEqual(['runtime'])
    expect(checked.findings[0]!.text).toContain('stopped with an error as it loaded')
    expect(checked.findings[0]!.text).toMatch(/undefined|list/)
  }, 60_000)

  it('says that #root is empty when the app renders nothing, and nothing else', async () => {
    if (!browser) return
    const checked = await checkApp(EMPTY_APP)
    expect(kinds(checked.findings), shown(checked)).toEqual(['empty'])
    expect(checked.findings[0]!.text).toContain('#root is empty after load')
  }, 60_000)

  it('names the button whose click throws, and nothing else', async () => {
    if (!browser) return
    const checked = await checkApp(THROWS_ON_CLICK_APP)
    expect(kinds(checked.findings), shown(checked)).toEqual(['click'])
    expect(checked.findings[0]!.text).toContain('"Archive done"')
    expect(checked.findings[0]!.text).toContain('No archive is set up for this list')
  }, 60_000)

  it("gives React's key advice for a list without keys, and nothing else", async () => {
    if (!browser) return
    const checked = await checkApp(KEY_WARNING_APP)
    expect(kinds(checked.findings), shown(checked)).toEqual(['react'])
    expect(checked.findings[0]!.text).toContain('Each child in a list should have a unique "key" prop: the <li> items in <ul>')
  }, 60_000)

  it('advises on an input with a value and no onChange', async () => {
    if (!browser) return
    const checked = await checkApp(taskApp({ body: `<main className="ui-container"><input aria-label="Title" value="Fixed" /></main>` }))
    expect(kinds(checked.findings), shown(checked)).toContain('react')
    expect(checked.findings.find(finding => finding.kind === 'react')!.text).toContain('A controlled <input> (Title) has value but no onChange')
  }, 60_000)

  it('names content given to a prop no component takes, which is drawn nowhere (#339)', async () => {
    if (!browser) return
    const checked = await checkApp(taskApp({ body: `<Container><Stack gap={4} actions={<Button>Add habit</Button>}><h1 className="ui-h1">Habits</h1><p className="ui-lead">Each habit you keep this week, ticked off day by day, with a streak for each.</p></Stack></Container>` }))
    expect(kinds(checked.findings), shown(checked)).toEqual(['react'])
    expect(checked.findings[0]!.text).toContain('A <div> (near "Habits") got "actions" as an attribute holding React content, so that content is drawn nowhere.')
  }, 60_000)

  it("draws Section's actions, with no finding (#339)", async () => {
    if (!browser) return
    const checked = await checkApp(taskApp({ body: `<Section title="Habits" description="Each habit you keep this week, ticked off day by day, with a streak for each one." actions={<Button variant="primary">Add habit</Button>}><p>Stretch, read and walk are on the list for every day of the week.</p></Section>` }).replace("Kpi, Kpis, Stack } from '@nexgile/ui'", "Kpi, Kpis, Section, Stack } from '@nexgile/ui'"))
    expect(checked.findings, shown(checked)).toEqual([])
  }, 60_000)

  it('notes rows an app writes as it renders, not those a click writes', async () => {
    if (!browser) return
    const writesOnLoad = taskApp({
      body: `<RowsOnLoad />`,
    }).replace(
      'export default function App() {',
      `import { useEffect } from 'react'
function RowsOnLoad() {
  useEffect(() => { (window as any).nexgile.db.add('tasks', { title: 'Example' }) }, [])
  return <main className="ui-container"><h1 className="ui-h1">Tasks</h1><button className="ui-btn" onClick={() => (window as any).nexgile.db.add('tasks', { title: 'Clicked' })}>Add</button></main>
}

export default function App() {`,
    )
    const checked = await checkApp(writesOnLoad.replace(`import { useState } from 'react'`, `import { useState } from 'react'`))
    const notes = checked.findings.filter(finding => finding.text.includes('writes rows'))
    expect(notes).toHaveLength(1)
    expect(notes[0]!.text).toContain('The app writes rows as it renders (1 write: add tasks)')
  }, 60_000)

  it(`checks a 400-line app with every step within ${RENDER_CHECK_STEP_TIMEOUT_MS / 1000} s`, async () => {
    if (!browser) return
    const tsx = longApp()
    expect(tsx.split('\n').length).toBeGreaterThanOrEqual(400)
    const started = performance.now()
    const checked = await checkApp(tsx)
    const ms = Math.round(performance.now() - started)
    console.log(`[app render check] 400-line app: ${ms} ms in all, longest step ${Math.round(checked.longestStepMs)} ms, ${checked.events.app!.clicked} buttons clicked`)
    expect(checked.longestStepMs).toBeLessThan(RENDER_CHECK_STEP_TIMEOUT_MS)
    // Archive done takes away the rows already done, so their buttons are skipped
    expect(checked.events.app!.clicked).toBeGreaterThanOrEqual(20)
    expect(checked.findings, shown(checked)).toEqual([])
  }, 120_000)
})

describe('the app check in the page (ART-73)', () => {
  it('puts the rows stub and the advice list first in every app page, and only there', () => {
    const app = sealPage('<html><head></head><body></body></html>', true, true)
    expect(app).toContain(ROWS_AT_REST_SCRIPT)
    expect(app).toContain(APP_CHECK_SCRIPT)
    expect(app.indexOf(APP_CHECK_SCRIPT)).toBeLessThan(app.indexOf('</head>'))
    expect(sealPage('<html><head></head><body></body></html>', true)).not.toContain(APP_CHECK_SCRIPT)
  })

  it('keeps each load error and piece of advice once, and an empty root only when it is empty at every load', () => {
    const app: AppRenderEvents = { errors: [], rootEmpty: false, warnings: [], clicks: [] }
    addAppState(app, { errors: [{ message: 'boom', phase: 'render' }], warnings: ['keys'], rootEmpty: true }, true)
    addAppState(app, { errors: [{ message: 'boom', phase: 'render' }], warnings: ['keys'], rootEmpty: false }, false)
    expect(app).toEqual({ errors: [{ message: 'boom', phase: 'render' }], rootEmpty: false, warnings: ['keys'], clicks: [] })
  })

  it('puts a click error down to its button, never one already seen at load', () => {
    const app: AppRenderEvents = { errors: [{ message: 'at load', phase: 'error' }], rootEmpty: false, warnings: [], clicks: [] }
    addClickPass(app, { clicked: 3, skipped: 1, failures: [{ button: 'Save', message: 'nope' }, { button: 'Save', message: 'nope' }, { button: 'Open', message: 'at load' }] })
    expect(app.clicks).toEqual([{ button: 'Save', message: 'nope' }])
    expect(app).toMatchObject({ clicked: 3 })
  })
})
