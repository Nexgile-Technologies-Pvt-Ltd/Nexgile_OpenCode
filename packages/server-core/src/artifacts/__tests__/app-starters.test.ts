/**
 * ART-72 (#314): the five starter apps an agent starts an `app` artifact from. Each one
 * - type-checks against the kit's types (`kit:app/nexgile-ui.d.ts`), as the model's own app would be read;
 * - builds with the real app compiler (`buildAppArtifact`, ART-67) against the kit built from source;
 * - draws with no render check finding (the check's own measure and lint, as the desktop app runs them)
 *   at 390 and 1280 px, light and dark, in the style it is shown in and in another one (a starter's
 *   style is only an example), with no request leaving the page;
 * - does what it is for when used (a slider changes a result, an item is added, a filter narrows,
 *   an answer is checked, a step refuses an empty field).
 *
 * Pictures of each render go to `NEXGILE_APP_STARTER_SHOTS` when it names a folder (for the PR).
 * Drawing is skipped where no Chromium is installed, like the other render tests.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'
import ts from 'typescript'
import { APP_STARTERS, appStarterFile } from '@nexgile/shared/artifacts/app-starters'
import { DESIGN_STYLE_IDS } from '@nexgile/shared/artifacts/design-styles'
import { inlineArtifactKit } from '@nexgile/shared/artifacts/kit'
import { withArtifactFramePolicy } from '@nexgile/shared/artifacts/frame-policy'
import { lintRenders } from '@nexgile/shared/artifacts/render-check'
import type { RenderEvents, RenderMeasure, RenderOfOne } from '@nexgile/shared/artifacts/render-check'
import { builtKitReader } from '../../../../shared/src/artifacts/__tests__/kit-source'
import { launchTestBrowser, releaseTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser'
import { appBuildErrorText, buildAppArtifact, setAppBuildKit, stopAppBuildWorker } from '../app-build'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

type Browser = import('playwright').Browser
type Page = import('playwright').Page

const REPO = path.join(import.meta.dir, '..', '..', '..', '..', '..')
const DOCS = path.join(AGENT_RESOURCES_ROOT, 'resources', 'docs')
const TYPES = path.join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit', 'app', 'nexgile-ui.d.ts')
const HOOK_TYPES = path.join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit', 'app', 'nexgile-artifact.d.ts')
const SHOTS = process.env.NEXGILE_APP_STARTER_SHOTS
const WIDTHS = [390, 1280] as const
const THEMES = ['light', 'dark'] as const

const kit = builtKitReader()
let browser: Browser | null = null

/**
 * The render check's in-page measure (`@nexgile/ui/artifacts/render-check-measure`), as the desktop app
 * runs it. Loaded by a name held in a variable: the module is written against the DOM, which this
 * package's typecheck has no types for.
 */
interface Measure {
  MEASURE_RENDER: unknown
  SETTLE_PAGE: unknown
  pageScript: (script: unknown, options?: Record<string, unknown>) => string
}
const MEASURE_MODULE = '@nexgile/ui/artifacts/render-check-measure'
let measure: Measure

const sourceOf = (id: string) => fs.readFileSync(path.join(DOCS, ...appStarterFile(id).split('/')), 'utf8')
/** The starter on another style: its `@style` line swapped. */
const onStyle = (source: string, style: string) => source.replace(/^\/\/ @style [\w-]+/, `// @style ${style}`)
/** A second style each starter is drawn in: its own is only the example it is shown in. */
const OTHER_STYLE: Record<string, string> = {
  'tool-calculator': 'editorial',
  'tool-tracker': 'bold',
  'dashboard-interactive': 'paper',
  quiz: 'sunset',
  'form-wizard': 'terminal',
}

async function builtPage(source: string): Promise<string> {
  const result = await buildAppArtifact(source)
  if (!result.ok) throw new Error(appBuildErrorText(result.errors))
  return withArtifactFramePolicy(await inlineArtifactKit(result.html, kit))
}

beforeAll(async () => {
  setAppBuildKit(kit)
  measure = (await import(MEASURE_MODULE)) as Measure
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

describe('the starter apps (ART-72)', () => {
  it('are the five the guide names, each a file beside the html templates', () => {
    expect(APP_STARTERS.map(starter => starter.id)).toEqual(['tool-calculator', 'tool-tracker', 'dashboard-interactive', 'quiz', 'form-wizard'])
    for (const starter of APP_STARTERS) {
      const source = sourceOf(starter.id)
      expect(source.startsWith(`// @style ${starter.style}\n`), starter.id).toBe(true)
      expect(source, starter.id).toContain('export default function App()')
      // What the page contract forbids an app too: dialogs, the network, browser storage
      expect(source, starter.id).not.toMatch(/\b(alert|confirm|prompt)\s*\(|\b(fetch|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB)\b/)
    }
  })

  it('type-check against kit:app/nexgile-ui.d.ts and kit:app/nexgile-artifact.d.ts', () => {
    const files = APP_STARTERS.map(starter => path.join(DOCS, ...appStarterFile(starter.id).split('/')))
    const options: ts.CompilerOptions = {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      target: ts.ScriptTarget.ES2020,
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
      baseUrl: REPO,
      paths: { '@nexgile/ui': [TYPES], '@nexgile/artifact': [HOOK_TYPES] },
    }
    const host = ts.createCompilerHost(options)
    const program = ts.createProgram(files, options, host)
    const problems = ts.getPreEmitDiagnostics(program).map(item => `${item.file ? path.basename(item.file.fileName) : ''}: ${ts.flattenDiagnosticMessageText(item.messageText, '\n')}`)
    expect(problems).toEqual([])
  }, 60_000)

  for (const starter of APP_STARTERS) {
    // NEXGILE_APP_STARTER_ALL_STYLES=1 draws each starter in every style (60 renders), as a style swap would
    const styles = process.env.NEXGILE_APP_STARTER_ALL_STYLES ? [...DESIGN_STYLE_IDS] : [starter.style, OTHER_STYLE[starter.id]!]
    for (const style of styles) {
      it(`${starter.id} builds and draws with no render check finding on ${style} (390 and 1280 px, light and dark)`, async () => {
        const html = await builtPage(onStyle(sourceOf(starter.id), style))
        if (!browser) return
        const renders: RenderOfOne[] = []
        const events: RenderEvents = { console: [], pageErrors: [], blocked: [], missingKit: [], notes: [] }
        const requests: string[] = []
        for (const width of WIDTHS) {
          const context = await browser.newContext({ viewport: { width, height: width < 768 ? 844 : 800 }, offline: true })
          const page = await context.newPage()
          page.on('pageerror', error => events.pageErrors.push(error.message))
          page.on('console', message => {
            if (message.type() === 'error') events.console.push(message.text())
          })
          page.on('request', request => {
            if (!/^(data|about|blob):/.test(request.url())) requests.push(request.url())
          })
          try {
            await page.setContent(html)
            for (const theme of THEMES) {
              await page.emulateMedia({ colorScheme: theme })
              await page.evaluate(measure.pageScript(measure.SETTLE_PAGE))
              const drawn = (await page.evaluate(measure.pageScript(measure.MEASURE_RENDER, { literals: renders.length === 0, maxElements: 4000, skipStyles: 'style[data-kit]' }))) as RenderMeasure
              renders.push({ width, theme, measure: drawn })
              if (SHOTS) {
                fs.mkdirSync(SHOTS, { recursive: true })
                await page.screenshot({ path: path.join(SHOTS, `${starter.id}-${style}-${width}-${theme}.png`), fullPage: true, animations: 'disabled' })
              }
            }
            expect(await page.evaluate(() => (globalThis as any).document.documentElement.scrollWidth), `${starter.id} ${width}`).toBeLessThanOrEqual(width)
            // The app drew, not its error panel
            expect(await page.locator('#root > *').count(), `${starter.id} ${width}: drawn`).toBeGreaterThan(0)
            expect(await page.locator('[data-nexgile-app-error]').count(), `${starter.id} ${width}: no error panel`).toBe(0)
          } finally {
            await context.close()
          }
        }
        const findings = lintRenders(renders, events)
        if (findings.length) console.log(`${starter.id} on ${style}:\n${findings.map(finding => `  ${finding.kind}: ${finding.text}`).join('\n')}`)
        expect(findings.map(finding => `${finding.kind}: ${finding.text}`)).toEqual([])
        expect(requests).toEqual([])
      }, 60_000)
    }
  }
})

describe('the app guide\'s first example (ART-72)', () => {
  it('builds with the app compiler as written', async () => {
    const guide = fs.readFileSync(path.join(DOCS, 'artifact-types', 'app.md'), 'utf8')
    const modules = (text: string) => [...text.matchAll(/```tsx\n([\s\S]*?)```/g)].map(match => match[1]!).filter(block => block.includes('export default function App()'))
    // Every whole module in the guide builds (the Data section's to-do app too); the Examples start with the checklist
    for (const module of modules(guide)) {
      const built = await buildAppArtifact(module)
      if (!built.ok) throw new Error(appBuildErrorText(built.errors))
    }
    const example = modules(guide.slice(guide.indexOf('\n## Examples\n')))[0]
    expect(example).toBeDefined()
    const result = await buildAppArtifact(example!)
    if (!result.ok) throw new Error(appBuildErrorText(result.errors))
    expect(result.style).toBe('nordic')
  }, 60_000)
})

/** Opens a starter's built page at 1280 px for an interaction test; null when no Chromium. */
async function open(id: string, options: { rows?: boolean } = {}): Promise<{ page: Page; errors: string[]; close: () => Promise<void> } | null> {
  const html = await builtPage(sourceOf(id))
  if (!browser) return null
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, offline: true })
  const page = await context.newPage()
  if (options.rows) await page.evaluate(ROWS_BRIDGE)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.setContent(html)
  return { page, errors, close: () => context.close() }
}

describe('the starter apps work when used (ART-72)', () => {
  it('tool-calculator: a slider changes the results, a bad number shows its error and hides them', async () => {
    const app = await open('tool-calculator')
    if (!app) return
    const { page } = app
    try {
      const saved = page.locator('.ui-kpi').first()
      const before = await saved.innerText()
      const slider = page.getByRole('slider', { name: 'People who use it' })
      await slider.focus()
      await page.keyboard.press('End')
      expect(await saved.innerText()).not.toBe(before)
      const rate = page.getByRole('textbox', { name: 'Cost of an hour' })
      // two and a half, as much of the world writes it, is not 250
      for (const wrong of ['', '2,50']) {
        await rate.fill('')
        await rate.pressSequentially(wrong)
        await expect(page.getByText('Write a number from 1 to 1,000.').count()).resolves.toBe(1)
        expect(await page.locator('.ui-kpi').count()).toBe(0)
      }
      await rate.fill('1,000')
      expect(await page.locator('.ui-kpi').count()).toBeGreaterThan(0)
      expect(app.errors).toEqual([])
    } finally {
      await app.close()
    }
  }, 60_000)

  it('tool-tracker: the add dialog checks its title; the first item replaces the examples and is kept in rows; status, search, filter and remove work', async () => {
    const app = await open('tool-tracker', { rows: true })
    if (!app) return
    const { page } = app
    try {
      const rows = page.locator('tbody tr')
      // the rows can be drawn after setContent returns: wait for them (macOS, Tests on 21 Dec, read 0)
      expect(await settled(() => rows.count(), 5)).toBe(5)
      expect(await page.getByRole('combobox', { name: 'Status of Book the venue' }).isDisabled()).toBe(true)
      const addItem = async (title: string) => {
        await page.getByRole('button', { name: 'Add item' }).first().click()
        const dialog = page.getByRole('dialog')
        await dialog.getByRole('textbox', { name: 'Title' }).fill(title)
        await dialog.getByRole('button', { name: 'Add item' }).click()
        expect(await settled(() => page.getByRole('dialog').count(), 0)).toBe(0)
      }
      await page.getByRole('button', { name: 'Add item' }).first().click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Add item' }).click()
      expect(await dialog.getByText('Give the item a title.').count()).toBe(1)
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await addItem('Write the release notes')
      expect(await settled(() => rows.count(), 1)).toBe(1)
      await addItem('Plan the retro')
      expect(await settled(() => rows.count(), 2)).toBe(2)
      const saved = await page.evaluate(() => (globalThis as unknown as { nexgile: { db: { list(name: string): Promise<{ data: { title: string } }[]> } } }).nexgile.db.list('items'))
      expect(saved.map(row => row.data.title)).toEqual(['Write the release notes', 'Plan the retro'])
      expect(await page.getByText('What you add is kept with this tracker.').count()).toBe(1)
      await page.getByRole('combobox', { name: 'Status of Plan the retro' }).selectOption('done')
      await page.getByRole('searchbox', { name: 'Search' }).fill('release notes')
      expect(await settled(() => rows.count(), 1)).toBe(1)
      await page.getByRole('searchbox', { name: 'Search' }).fill('no item has this')
      expect(await page.getByText('Nothing matches').count()).toBe(1)
      await page.getByRole('searchbox', { name: 'Search' }).fill('')
      await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('done')
      expect(await settled(() => rows.count(), 1)).toBe(1)
      await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('all')
      await page.getByRole('button', { name: 'Remove Write the release notes' }).click()
      expect(await settled(() => rows.count(), 1)).toBe(1)
      expect(app.errors).toEqual([])
    } finally {
      await app.close()
    }
  }, 60_000)

  it('tool-tracker without a viewer (an export): the examples show, adding is off and the page says why', async () => {
    const app = await open('tool-tracker')
    if (!app) return
    const { page } = app
    try {
      expect(await page.locator('tbody tr').count()).toBe(5)
      expect(await page.getByRole('button', { name: 'Add item' }).first().isDisabled()).toBe(true)
      expect(await page.getByText('This copy is read-only. Open the tracker in the app to add items.').count()).toBe(1)
      expect(app.errors).toEqual([])
    } finally {
      await app.close()
    }
  }, 60_000)

  it('dashboard-interactive: the region filter changes the KPIs and the table, the comparison adds a series', async () => {
    const app = await open('dashboard-interactive')
    if (!app) return
    const { page } = app
    try {
      const revenue = page.locator('.ui-kpi').first()
      const all = await revenue.innerText()
      const tableRows = await page.locator('tbody tr').count()
      await page.getByRole('combobox', { name: 'Region' }).selectOption('north')
      expect(await revenue.innerText()).not.toBe(all)
      expect(await page.locator('tbody tr').count()).toBeLessThan(tableRows)
      const lines = await page.locator('.recharts-line').count()
      await page.getByRole('switch', { name: 'Compare with last year' }).check()
      expect(await page.locator('.recharts-line').count()).toBe(lines + 1)
      expect(app.errors).toEqual([])
    } finally {
      await app.close()
    }
  }, 60_000)

  it('quiz: an answer is checked and explained, and the last question gives the score', async () => {
    const app = await open('quiz')
    if (!app) return
    const { page } = app
    try {
      const check = page.getByRole('button', { name: 'Check answer' })
      expect(await check.isDisabled()).toBe(true)
      for (;;) {
        await page.getByRole('radio').first().check()
        await page.getByRole('button', { name: 'Check answer' }).click()
        expect(await page.locator('.ui-callout').count()).toBeGreaterThan(0)
        const next = page.getByRole('button', { name: /^(Next question|See your score)$/ })
        const label = await next.innerText()
        await next.click()
        if (label.includes('score')) break
      }
      expect(await page.getByText(/^You got \d+ of \d+/).count()).toBe(1)
      await page.getByRole('button', { name: 'Try again' }).click()
      expect(await page.getByRole('button', { name: 'Check answer' }).count()).toBe(1)
      expect(app.errors).toEqual([])
    } finally {
      await app.close()
    }
  }, 60_000)

  it('form-wizard: a step with an empty required field stays and says why; filled in, it goes on to the review', async () => {
    const app = await open('form-wizard')
    if (!app) return
    const { page } = app
    try {
      await page.getByRole('button', { name: 'Continue' }).click()
      expect(await page.getByText('Write your name.').count()).toBe(1)
      expect(await page.locator('[aria-current="step"]').innerText()).toContain('You')
      await page.getByRole('textbox', { name: 'Your name' }).fill('Ana López')
      await page.getByRole('textbox', { name: 'Work email' }).fill('ana@')
      await page.getByRole('button', { name: 'Continue' }).click()
      expect(await page.getByText(/Write an email address/).count()).toBe(1)
      await page.getByRole('textbox', { name: 'Work email' }).fill('ana@example.com')
      await page.getByRole('button', { name: 'Continue' }).click()
      expect(await page.locator('[aria-current="step"]').innerText()).not.toContain('You')
      await page.getByRole('textbox', { name: 'Organisation' }).fill('Northwind Labs')
      await page.getByRole('combobox', { name: 'Team size' }).selectOption('11-50')
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.getByRole('button', { name: 'Continue' }).click()
      expect(await page.getByText('Pick a date to start.').count()).toBe(1)
      await page.getByLabel('Start', { exact: true }).fill('2027-01-11')
      await page.getByRole('button', { name: 'Continue' }).click()
      expect(await page.getByText('ana@example.com').count()).toBeGreaterThan(0)
      await page.getByRole('button', { name: 'Send request' }).click()
      expect(await page.getByText('Request ready').count()).toBe(1)
      expect(app.errors).toEqual([])
    } finally {
      await app.close()
    }
  }, 60_000)
})

/**
 * An in-memory `window.nexgile.db`, the viewer's rows bridge as the hooks call it: `watch` draws the
 * rows now and after every write, `add` answers `{ id }`.
 */
const ROWS_BRIDGE = `(() => {
  const collections = {}
  const watchers = {}
  let next = 0
  const rows = name => (collections[name] = collections[name] || [])
  const draw = name => (watchers[name] || []).forEach(fn => fn(rows(name).map(row => ({ ...row, data: { ...row.data } }))))
  window.nexgile = {
    db: {
      watch: async (name, fn) => {
        (watchers[name] = watchers[name] || []).push(fn)
        fn(rows(name).slice())
        return () => { watchers[name] = watchers[name].filter(each => each !== fn) }
      },
      list: async name => rows(name).slice(),
      get: async (name, id) => rows(name).find(row => row.id === id) || null,
      add: async (name, data) => {
        const row = { id: 'row-' + ++next, data, updatedAt: Date.now(), by: 'viewer' }
        rows(name).push(row)
        draw(name)
        return { id: row.id }
      },
      set: async (name, id, data) => {
        const found = rows(name).find(row => row.id === id)
        if (found) found.data = data
        else rows(name).push({ id, data, updatedAt: Date.now(), by: 'viewer' })
        draw(name)
        return true
      },
      update: async (name, id, fields) => {
        const found = rows(name).find(row => row.id === id)
        if (!found) return false
        found.data = { ...found.data, ...fields }
        draw(name)
        return true
      },
      delete: async (name, id) => {
        collections[name] = rows(name).filter(row => row.id !== id)
        draw(name)
        return true
      },
    },
  }
})()`

/** `read()` once it answers `want`, or its last answer after 5 s (so the assertion shows it). */
async function settled<T>(read: () => Promise<T>, want: T): Promise<T> {
  const end = Date.now() + 5_000
  for (;;) {
    const value = await read()
    if (value === want || Date.now() > end) return value
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}
