/**
 * ART-67 (#309): an app's TSX compiled into one sandboxed page. Builds run in the compiler's worker
 * (esbuild-wasm) against the kit's app modules, built from source for this run (shared `kit-source.ts`).
 * The page is drawn in a sandboxed frame under the ART-60 policy with the network off (skipped where no
 * Chromium is installed).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import ts from 'typescript'
import { ARTIFACT_FRAME_CSP, withArtifactFramePolicy } from '@nexgile/shared/artifacts/frame-policy'
import { artifactKitAppModuleOf } from '@nexgile/shared/artifacts/kit-catalog'
import { inlineArtifactKit } from '@nexgile/shared/artifacts/kit'
import { appSourceImports, appStyleDirective } from '@nexgile/shared/artifacts/app-source'
import { builtKitReader } from '../../../../shared/src/artifacts/__tests__/kit-source'
import { launchTestBrowser, releaseTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser'
import {
  APP_BUILD_BUDGET_MS,
  APP_ERROR_MESSAGE_TYPE,
  appBuildErrorText,
  buildAppArtifact,
  setAppBuildKit,
  sourceExcerpt,
  stopAppBuildWorker,
  type AppBuildResult,
} from '../app-build'

type Browser = import('playwright').Browser
// The callbacks below run in the page; this package has no DOM types.
declare const document: any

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

const COUNTER = `import { useState } from 'react'

export default function App() {
  const [count, setCount] = useState(0)
  return (
    <main className="ui-container">
      <h1 className="ui-h">Counter</h1>
      <button id="more" className="ui-btn ui-btn--primary" onClick={() => setCount(count + 1)}>Clicked {count} times</button>
    </main>
  )
}
`

function built(result: AppBuildResult): Extract<AppBuildResult, { ok: true }> {
  if (!result.ok) throw new Error(appBuildErrorText(result.errors))
  return result
}

function failed(result: AppBuildResult) {
  if (result.ok) throw new Error('expected the build to fail')
  return result.errors
}

/** The page's one inline script: the bundle. */
function bundleOf(html: string): string {
  const match = /<script>([\s\S]*)<\/script>\s*<\/body>/.exec(html)
  if (!match) throw new Error('no inline script')
  return match[1]!
}

describe('buildAppArtifact', () => {
  it('builds a counter app into one page: style and ui.css from the kit, a root, the bundle inline', async () => {
    const page = built(await buildAppArtifact(COUNTER))
    expect(page.html.startsWith('<!doctype html>')).toBe(true)
    expect(page.html).toContain('<meta charset="utf-8">')
    expect(page.html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
    expect(page.html).toContain('<link rel="stylesheet" href="kit:styles/studio.css">')
    expect(page.html).toContain('<link rel="stylesheet" href="kit:ui.css">')
    expect(page.html).toContain('<body class="ui">\n<div id="root"></div>')
    expect(page.html.match(/^<script>/gm)).toHaveLength(1)
    expect(page.html).not.toMatch(/<script[^>]+src=/)
    expect(page.style).toBe('studio')
    // The automatic JSX transform imports react/jsx-runtime
    expect(page.imports).toEqual(['react', 'react/jsx-runtime'])
    expect(page.bytes).toBe(Buffer.byteLength(page.html))
  })

  it('links the style a leading @style comment names', async () => {
    const page = built(await buildAppArtifact(`// @style midnight\n${COUNTER}`))
    expect(page.style).toBe('midnight')
    expect(page.html).toContain('href="kit:styles/midnight.css"')
    expect(appStyleDirective(`/** @style editorial */\nimport x from 'react'`)).toBe('editorial')
    expect(appStyleDirective(`import x from 'react'\n// @style midnight`)).toBeUndefined()
    const unknown = failed(await buildAppArtifact(`// @style neon\n${COUNTER}`))
    expect(unknown[0]!.message).toContain('"neon"')
  })

  it('refuses an import of axios, naming the allowlist, with its line and column', async () => {
    const errors = failed(await buildAppArtifact(`import { useEffect } from 'react'\nimport axios from 'axios'\n\nexport default function App() {\n  useEffect(() => { axios.get('/x') }, [])\n  return null\n}\n`))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({ line: 2, column: 19 })
    expect(errors[0]!.message).toContain('"axios" is not available to an app')
    expect(errors[0]!.message).toContain('"react", "lucide-react", "recharts", "@nexgile/ui", "@nexgile/artifact"')
    expect(errors[0]!.excerpt).toContain("> 2 | import axios from 'axios'")
  })

  it('refuses an unused import too, and files, addresses and subpaths', async () => {
    const errors = failed(await buildAppArtifact(`import lodash from 'lodash'\nimport './app.css'\nimport x from 'https://esm.sh/x'\nimport { Bar } from 'recharts/es6/index.js'\n${COUNTER}`))
    expect(errors.map(error => error.line)).toEqual([1, 2, 3, 4])
    expect(errors[1]!.message).toContain('An app is one module')
    expect(errors[2]!.message).toContain('nothing loads from the network')
    expect(errors[3]!.message).toContain('Import it from "recharts" itself')
    // A type-only import is erased, so it is never loaded
    expect(appSourceImports(`import type { Foo } from 'some-types'`)).toEqual([{ specifier: 'some-types', line: 1, column: 26, typeOnly: true }])
    expect((await buildAppArtifact(`import type { Foo } from 'some-types'\n${COUNTER}`)).ok).toBe(true)
  })

  it('refuses a name that a hook of the page does not give: it would be undefined, and the page would wait for ever', async () => {
    const errors = failed(await buildAppArtifact(`import { useRows } from '@nexgile/artifact'\n\nexport default function App() {\n  const saved = useRows<{ title: string }>('tasks')\n  if (!saved.ready) return <p>One moment</p>\n  return <p>{saved.rows.length}</p>\n}\n`))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({ line: 5, column: 14, message: 'useRows gives no "ready", so it is undefined here. It gives rows, loading, error, readOnly, add, set, update, remove.' })
    expect(errors[0]!.excerpt).toContain('> 5 |   if (!saved.ready)')
  })

  it('refuses an allowed name whose kit module is not in this build yet', async () => {
    for (const name of ['@nexgile/ui', '@nexgile/artifact']) {
      if (artifactKitAppModuleOf(name)) continue
      const errors = failed(await buildAppArtifact(`import * as m from '${name}'\nexport default function App() { return <pre>{Object.keys(m).length}</pre> }\n`))
      expect(errors[0]!.message).toContain(`"${name}" is allowed but not in this build of the app yet`)
      expect(errors[0]!.line).toBe(1)
    }
  })

  it('returns a syntax error with its line and column and the lines around it', async () => {
    const errors = failed(await buildAppArtifact(`import { useState } from 'react'\n\nexport default function App() {\n  const [n, setN] = useState(0)\n  return <button onClick={() => setN(n + 1)}>{n}</buton>\n}\n`))
    expect(errors[0]).toMatchObject({ line: 5, column: 51 })
    expect(errors[0]!.message).toContain('"buton" tag does not match opening "button" tag')
    expect(errors[0]!.excerpt).toBe(sourceExcerpt(`import { useState } from 'react'\n\nexport default function App() {\n  const [n, setN] = useState(0)\n  return <button onClick={() => setN(n + 1)}>{n}</buton>\n}\n`, 5, 51))
    expect(appBuildErrorText(errors)).toMatch(/^The app does not build/)
    expect(appBuildErrorText(errors)).toContain('Line 5, column 51: ')
  })

  it('refuses a module without a default export, and a name the library does not export', async () => {
    expect(failed(await buildAppArtifact(`export function App() { return null }\n`))[0]!.message).toContain('no default export')
    const missing = failed(await buildAppArtifact(`import { NotAnIcon } from 'lucide-react'\nexport default function App() { return <NotAnIcon /> }\n`))
    expect(missing[0]).toMatchObject({ line: 1 })
    expect(missing[0]!.message).toContain('NotAnIcon')
  })

  it('keeps only the icons an app uses, and still answers Lucide\'s icons map', async () => {
    const counter = built(await buildAppArtifact(COUNTER))
    const twoIcons = built(await buildAppArtifact(`import { Activity, Bell } from 'lucide-react'\nexport default function App() { return <p><Activity /><Bell /></p> }\n`))
    // Two icons add a few KB to the page React alone makes, not Lucide's 1,650 (about 480 KB)
    expect(twoIcons.bytes - counter.bytes).toBeLessThan(10 * 1024)
    expect(bundleOf(twoIcons.html)).toContain('"activity"')
    expect(bundleOf(twoIcons.html)).not.toContain('"air-vent"')
    const byName = built(await buildAppArtifact(`import { icons } from 'lucide-react'\nexport default function App() { const Icon = icons.AirVent; return <Icon /> }\n`))
    expect(bundleOf(byName.html)).toContain('"air-vent"')
  })

  it('resolves react/jsx-runtime to the kit React', async () => {
    const page = built(await buildAppArtifact(`import { jsx } from 'react/jsx-runtime'\nexport default function App() { return jsx('p', { children: 'hello' }) }\n`))
    expect(page.imports).toEqual(['react/jsx-runtime'])
  })

  it('outputs no http, https or // address outside a string literal', async () => {
    const page = built(await buildAppArtifact(BIG_APP))
    const js = bundleOf(page.html)
    // The markup around the script holds none at all
    expect(page.html.replace(js, '')).not.toMatch(/https?:|["'(]\/\//)
    // In the script, every address is inside a string or template literal (React's error links,
    // SVG and XML namespace names): none is an import, a load or code
    const strings: Array<[number, number]> = []
    const file = ts.createSourceFile('bundle.js', js, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isRegularExpressionLiteral(node)) {
        strings.push([node.getStart(file), node.getEnd()])
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
    const outside: string[] = []
    for (const match of js.matchAll(/(?:https?:)?\/\/[A-Za-z0-9-]+\.[A-Za-z0-9.-]+/g)) {
      const at = match.index!
      if (!strings.some(([from, to]) => at >= from && at < to)) outside.push(js.slice(Math.max(0, at - 30), at + 40))
    }
    expect(outside).toEqual([])
    expect(js).not.toMatch(/\bimport\s*\(|\bimportScripts\b/)
  })

  it(`builds a 400-line app with Recharts and 20 icons within ${APP_BUILD_BUDGET_MS} ms`, async () => {
    await buildAppArtifact(COUNTER) // the worker is started and esbuild initialised by then
    expect(BIG_APP.split('\n').length).toBeGreaterThanOrEqual(400)
    const started = performance.now()
    const page = built(await buildAppArtifact(BIG_APP))
    const ms = Math.round(performance.now() - started)
    console.log(`[app-build] 400-line app with Recharts and 20 icons: ${ms} ms (compiler's own measure ${page.ms} ms), ${Math.round(page.bytes / 1024)} KB`)
    expect(ms).toBeLessThan(APP_BUILD_BUDGET_MS)
    expect(page.imports).toEqual(['lucide-react', 'react', 'react/jsx-runtime', 'recharts'])
  }, 30_000)

  it('builds the same source once (the content check and the write share it)', async () => {
    const first = buildAppArtifact(`${COUNTER}\n// once`)
    expect(buildAppArtifact(`${COUNTER}\n// once`)).toBe(first)
  })
})

/** Draws `html` (kit inlined, ART-60 policy) in a sandboxed frame offline and reports what it shows. */
async function drawInFrame(html: string, act: string) {
  const page = withArtifactFramePolicy(await inlineArtifactKit(html, kit))
  const context = await browser!.newContext({ offline: true })
  const requests: string[] = []
  context.on('request', request => requests.push(request.url()))
  const tab = await context.newPage()
  const consoleErrors: string[] = []
  tab.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  await tab.setContent('<iframe sandbox="allow-scripts" style="width:640px;height:640px"></iframe>')
  const posted: unknown[] = []
  await tab.exposeFunction('__posted', (data: unknown) => posted.push(data))
  await tab.evaluate((srcdoc: string) => {
    ;(globalThis as any).addEventListener('message', (event: { data: unknown }) => (globalThis as any).__posted(event.data))
    document.querySelector('iframe').srcdoc = srcdoc
  }, page)
  const frame = await (await tab.$('iframe'))!.contentFrame()
  await frame!.waitForSelector('#root > *', { timeout: 10_000 })
  const result = await frame!.evaluate(act)
  await tab.waitForTimeout(100)
  await context.close()
  return { result, posted, consoleErrors, requests: requests.filter(url => !url.startsWith('about:') && !url.startsWith('data:')) }
}

describe('the built page in a sandboxed frame (ART-60 policy, no network)', () => {
  it('renders the app, keeps state, and loads nothing', async () => {
    if (!browser) return
    const page = built(await buildAppArtifact(BIG_APP))
    expect(ARTIFACT_FRAME_CSP).not.toContain('unsafe-eval')
    const drawn = await drawInFrame(page.html, `(async () => {
      const button = document.getElementById('add-row')
      button.click()
      await new Promise(resolve => setTimeout(resolve, 50))
      return {
        title: document.querySelector('h1').textContent,
        rows: document.querySelectorAll('tbody tr').length,
        icons: document.querySelectorAll('svg.lucide').length,
        chart: !!document.querySelector('.recharts-surface'),
        bodyClass: document.body.className,
      }
    })()`)
    expect(drawn.requests).toEqual([])
    expect(drawn.consoleErrors).toEqual([])
    expect(drawn.result).toMatchObject({ title: 'Team dashboard', rows: 13, chart: true, bodyClass: 'ui' })
    expect((drawn.result as { icons: number }).icons).toBeGreaterThanOrEqual(20)
  }, 30_000)

  it('shows an error panel, reports to the console and posts to the parent when the app throws', async () => {
    if (!browser) return
    const page = built(await buildAppArtifact(`export default function App(): JSX.Element {\n  throw new Error('The data is missing')\n}\n`))
    const drawn = await drawInFrame(page.html, `document.querySelector('[data-nexgile-app-error]').textContent`)
    expect(drawn.result).toContain('This app stopped with an error')
    expect(drawn.result).toContain('The data is missing')
    expect(drawn.consoleErrors.some(text => text.includes('The data is missing'))).toBe(true)
    expect(drawn.posted).toContainEqual({ type: APP_ERROR_MESSAGE_TYPE, message: 'The data is missing' })
    expect(drawn.requests).toEqual([])
  }, 30_000)
})

describe('what the built page keeps for the render check (ART-73)', () => {
  it('keeps the error boundary\'s error with its phase, and posts the same message as before', async () => {
    if (!browser) return
    const page = built(await buildAppArtifact(`export default function App(): JSX.Element {\n  throw new Error('The data is missing')\n}\n`))
    const drawn = await drawInFrame(page.html, `JSON.stringify(window.__nexgileAppErrors)`)
    expect(JSON.parse(drawn.result as string)).toEqual([{ message: 'The data is missing', phase: 'render' }])
    // The page also says hello to the viewer's part picker first (nexgile-page-pick/v1): only the error posts count here
    const errors = drawn.posted.filter(message => (message as { type?: unknown } | null)?.type === APP_ERROR_MESSAGE_TYPE)
    expect(errors).toEqual([{ type: APP_ERROR_MESSAGE_TYPE, message: 'The data is missing' }])
  }, 30_000)

  it('keeps an error thrown in a click handler as uncaught', async () => {
    if (!browser) return
    const page = built(await buildAppArtifact(`export default function App() {\n  return <button id="go" onClick={() => { throw new Error('No archive') }}>Go</button>\n}\n`))
    const drawn = await drawInFrame(page.html, `(async () => { document.getElementById('go').click(); await new Promise(r => setTimeout(r, 20)); return JSON.stringify(window.__nexgileAppErrors) })()`)
    expect(JSON.parse(drawn.result as string)).toEqual([{ message: 'No archive', phase: 'error' }])
  }, 30_000)

  it("checks the app's own JSX only where the check asks: a list without keys is silent in the viewer", async () => {
    if (!browser) return
    const keyless = `export default function App() {\n  return <ul>{['a', 'b'].map(name => <li>{name}</li>)}</ul>\n}\n`
    const page = built(await buildAppArtifact(keyless))
    const viewer = await drawInFrame(page.html, `JSON.stringify([typeof window.__nexgileAppWarnings, document.querySelectorAll('li').length])`)
    expect(JSON.parse(viewer.result as string)).toEqual(['undefined', 2])
    expect(viewer.consoleErrors).toEqual([])
    const asked = await drawInFrame(page.html.replace('<head>', '<head><script>window.__nexgileAppWarnings = []</script>'), `JSON.stringify(window.__nexgileAppWarnings)`)
    expect(JSON.parse(asked.result as string)).toEqual([
      'Each child in a list should have a unique "key" prop: the <li> items in <ul>. Give each one key={item.id} (a stable id, not its index).',
    ])
  }, 30_000)
})

const ICONS = ['Activity', 'AlarmClock', 'Archive', 'ArrowDown', 'ArrowUp', 'BadgeCheck', 'Bell', 'Calendar', 'ChartLine', 'Check', 'CircleAlert', 'Clock', 'Download', 'Filter', 'Inbox', 'Mail', 'Plus', 'Search', 'Settings', 'Users']

/** A 400-line dashboard app: state, a table, a filter, a Recharts chart and 20 Lucide icons. */
const BIG_APP = (() => {
  const lines: string[] = [
    `import { useMemo, useState } from 'react'`,
    `import { ${ICONS.join(', ')} } from 'lucide-react'`,
    `import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'`,
    ``,
    `type Row = { id: number; name: string; team: string; score: number; done: boolean }`,
    ``,
    `const ICONS = [${ICONS.join(', ')}]`,
    ``,
    `// Example data`,
    `const ROWS: Row[] = [`,
  ]
  for (let i = 1; i <= 12; i++) lines.push(`  { id: ${i}, name: 'Person ${i}', team: '${['Core', 'Web', 'Data'][i % 3]}', score: ${(i * 37) % 100}, done: ${i % 2 === 0} },`)
  lines.push(`]`, ``)
  lines.push(`const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']`)
  lines.push(`const SERIES = MONTHS.map((month, i) => ({ month, visits: 120 + i * 17, signups: 30 + ((i * 7) % 20) }))`, ``)
  // Helpers, one per line block, to reach a realistic length
  for (let i = 0; i < 40; i++) {
    lines.push(
      `function format${i}(value: number): string {`,
      `  const rounded = Math.round(value * ${i + 1}) / ${i + 1}`,
      `  return rounded.toLocaleString('en-GB') + ' (${i})'`,
      `}`,
      ``,
    )
  }
  lines.push(
    `function Stat({ label, value, index }: { label: string; value: string; index: number }) {`,
    `  const Icon = ICONS[index % ICONS.length]`,
    `  return (`,
    `    <div className="ui-kpi">`,
    `      <span className="ui-icon"><Icon size={16} aria-hidden="true" /></span>`,
    `      <span className="ui-kpi-label">{label}</span>`,
    `      <span className="ui-kpi-value">{value}</span>`,
    `    </div>`,
    `  )`,
    `}`,
    ``,
    `export default function App() {`,
    `  const [rows, setRows] = useState<Row[]>(ROWS)`,
    `  const [query, setQuery] = useState('')`,
    `  const [team, setTeam] = useState('All')`,
    `  const shown = useMemo(() => rows.filter(row => (team === 'All' || row.team === team) && row.name.toLowerCase().includes(query.toLowerCase())), [rows, query, team])`,
    `  const average = shown.length ? shown.reduce((sum, row) => sum + row.score, 0) / shown.length : 0`,
    `  return (`,
    `    <main className="ui-container">`,
    `      <h1 className="ui-h">Team dashboard</h1>`,
    `      <div className="ui-kpis">`,
  )
  ICONS.forEach((name, i) => lines.push(`        <Stat label="${name}" value={format${i % 40}(average + ${i})} index={${i}} />`))
  lines.push(
    `      </div>`,
    `      <div className="ui-row">`,
    `        <label className="ui-field"><span className="ui-label"><Search size={14} aria-hidden="true" /> Search</span>`,
    `          <input className="ui-input" value={query} onChange={event => setQuery(event.target.value)} />`,
    `        </label>`,
    `        <label className="ui-field"><span className="ui-label"><Filter size={14} aria-hidden="true" /> Team</span>`,
    `          <select className="ui-select" value={team} onChange={event => setTeam(event.target.value)}>`,
    `            {['All', 'Core', 'Web', 'Data'].map(name => <option key={name}>{name}</option>)}`,
    `          </select>`,
    `        </label>`,
    `        <button id="add-row" className="ui-btn ui-btn--primary" onClick={() => setRows([...rows, { id: rows.length + 1, name: 'Person ' + (rows.length + 1), team: 'Core', score: 50, done: false }])}>`,
    `          <Plus size={16} aria-hidden="true" /> Add`,
    `        </button>`,
    `      </div>`,
    `      <div className="ui-chart" style={{ height: 240 }}>`,
    `        <ResponsiveContainer width="100%" height={240}>`,
    `          <LineChart data={SERIES}>`,
    `            <CartesianGrid strokeDasharray="3 3" />`,
    `            <XAxis dataKey="month" />`,
    `            <YAxis />`,
    `            <Tooltip />`,
    `            <Legend />`,
    `            <Line dataKey="visits" isAnimationActive={false} />`,
    `            <Line dataKey="signups" isAnimationActive={false} />`,
    `          </LineChart>`,
    `        </ResponsiveContainer>`,
    `      </div>`,
    `      <BarChart width={480} height={200} data={SERIES}><XAxis dataKey="month" /><Bar dataKey="signups" isAnimationActive={false} /></BarChart>`,
    `      <AreaChart width={480} height={200} data={SERIES}><XAxis dataKey="month" /><Area dataKey="visits" isAnimationActive={false} /></AreaChart>`,
    `      <div className="ui-table-wrap">`,
    `        <table className="ui-table">`,
    `          <thead><tr><th>Name</th><th>Team</th><th className="num">Score</th><th>Done</th></tr></thead>`,
    `          <tbody>`,
    `            {shown.map(row => (`,
    `              <tr key={row.id}>`,
    `                <td>{row.name}</td>`,
    `                <td>{row.team}</td>`,
    `                <td className="num">{row.score}</td>`,
    `                <td>{row.done ? <Check size={14} aria-label="Done" /> : <Clock size={14} aria-label="Open" />}</td>`,
    `              </tr>`,
    `            ))}`,
    `          </tbody>`,
    `        </table>`,
    `      </div>`,
    `    </main>`,
    `  )`,
    `}`,
  )
  while (lines.length < 400) lines.push(`// Notes on the example data: line ${lines.length + 1}`)
  return `${lines.join('\n')}\n`
})()
