/**
 * ART-66 (#308): the kit's React libraries work together, offline, where an app artifact runs. A small app
 * with a Lucide icon and a Recharts line chart is bundled against the four kit modules only (each import
 * answered by `artifactKitAppModuleOf`, the way the app compiler of ART-67 will), then run in a sandboxed
 * frame (scripts, no same origin) under a policy with no network and no eval, in a browser context that
 * is offline. Skipped where no Chromium is installed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { build, type Plugin } from 'esbuild'
import { ARTIFACT_KIT_APP_LIBRARIES, artifactKitAppModuleOf } from '../kit-catalog.ts'
import { BUILT_KIT } from './kit-source.ts'
import { launchTestBrowser, releaseTestBrowser } from './test-browser.ts'

type Browser = import('playwright').Browser
// The callbacks below run in the page; this package has no DOM types.
declare const window: any, document: any

let browser: Browser | null = null
beforeAll(async () => {
  try {
    browser = await launchTestBrowser()
  } catch {
    browser = null
  }
})
afterAll(async () => {
  await releaseTestBrowser(browser)
})

/** Answers every bare import with its kit module, read from the built kit; anything else is an error. */
const kitOnly: Plugin = {
  name: 'kit-only',
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, args => {
      // A Windows path (D:\\…) is a file, not a package (DSK-06)
      if (path.isAbsolute(args.path)) return undefined
      const file = artifactKitAppModuleOf(args.path)
      if (!file) return { errors: [{ text: `"${args.path}" is not in the kit` }] }
      return { path: file, namespace: 'kit' }
    })
    build.onLoad({ filter: /.*/, namespace: 'kit' }, args => ({
      contents: fs.readFileSync(path.join(BUILT_KIT, ...args.path.split('/')), 'utf8'),
      loader: 'js',
    }))
  },
}

const APP = `
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Activity, TrendingUp } from 'lucide-react'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts'
import React from 'react'

const data = [
  { month: 'Jan', visits: 120 },
  { month: 'Feb', visits: 180 },
  { month: 'Mar', visits: 150 },
  { month: 'Apr', visits: 240 },
]

export function App() {
  const [count, setCount] = useState(0)
  return (
    <main>
      <h1><Activity aria-label="Activity" size={24} /> Visits</h1>
      <button id="more" onClick={() => setCount(count + 1)}><TrendingUp size={16} /> {count}</button>
      <LineChart width={480} height={240} data={data}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis dataKey="month" />
        <YAxis />
        <Tooltip />
        <Line type="monotone" dataKey="visits" stroke="#2563eb" isAnimationActive={false} />
      </LineChart>
    </main>
  )
}

window.__reactVersion = React.version
createRoot(document.getElementById('root')).render(<App />)
`

/** Waits in the frame until the chart and icons are drawn, then posts what it found to the window above. */
const REPORT = `
(function () {
  var errors = [], blocked = []
  window.addEventListener('error', function (e) { errors.push(String(e.message)) })
  window.addEventListener('unhandledrejection', function (e) { errors.push(String(e.reason)) })
  document.addEventListener('securitypolicyviolation', function (e) { blocked.push(e.violatedDirective + ' ' + e.blockedURI) })
  var started = Date.now()
  function look() {
    var line = document.querySelector('.recharts-line-curve')
    var ticks = document.querySelectorAll('.recharts-cartesian-axis-tick-value')
    if ((!line || !line.getAttribute('d') || ticks.length < 4) && Date.now() - started < 5000) return setTimeout(look, 50)
    var button = document.getElementById('more')
    if (button) button.click()
    setTimeout(function () {
      parent.postMessage({
        icons: Array.prototype.map.call(document.querySelectorAll('svg.lucide'), function (svg) { return svg.getAttribute('class') }),
        line: line ? line.getAttribute('d') : null,
        ticks: Array.prototype.map.call(ticks, function (t) { return t.textContent }),
        clicked: button ? button.textContent : null,
        react: window.__reactVersion,
        errors: errors,
        blocked: blocked,
      }, '*')
    }, 100)
  }
  look()
})()
`

const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"

describe('the kit app libraries in a sandboxed page (ART-66)', () => {
  it('render an app with a Lucide icon and a Recharts line chart, with no network and no eval', async () => {
    if (!browser) return
    const bundle = await build({
      stdin: { contents: APP, loader: 'tsx', resolveDir: BUILT_KIT, sourcefile: 'app.tsx' },
      bundle: true,
      write: false,
      format: 'iife',
      jsx: 'automatic',
      target: 'es2020',
      logLevel: 'silent',
      plugins: [kitOnly],
    })
    const script = bundle.outputFiles[0]!.text.replace(/<\/(script)/gi, '<\\/$1')
    const html = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>${REPORT}</script></head><body><div id="root"></div><script>${script}</script></body></html>`

    const context = await browser.newContext({ offline: true })
    const requests: string[] = []
    context.on('request', request => requests.push(request.url()))
    const page = await context.newPage()
    await page.setContent('<iframe sandbox="allow-scripts" style="width:640px;height:480px"></iframe>')
    const posted = await page.evaluate(
      (srcdoc: string) =>
        new Promise(resolve => {
          window.addEventListener('message', (event: { data: unknown }) => resolve(event.data))
          document.querySelector('iframe').srcdoc = srcdoc
        }),
      html,
    )
    await context.close()

    const result = posted as { icons: string[]; line: string | null; ticks: string[]; clicked: string | null; react: string; errors: string[]; blocked: string[] }
    expect(result.errors).toEqual([])
    expect(result.blocked).toEqual([])
    expect(requests.filter(url => !url.startsWith('about:') && !url.startsWith('data:'))).toEqual([])
    expect(result.react).toBe(ARTIFACT_KIT_APP_LIBRARIES.react.version)
    expect(result.icons).toEqual([expect.stringContaining('lucide-activity'), expect.stringContaining('lucide-trending-up')])
    expect(result.line).toMatch(/^M[\d.]+,[\d.]+/)
    expect(result.ticks).toEqual(expect.arrayContaining(['Jan', 'Feb', 'Mar', 'Apr', '240']))
    // State updates work: one React, its hooks shared by every module
    expect(result.clicked?.trim()).toBe('1')
  }, 30_000)

  it('refuses an import the kit does not have', async () => {
    const failed = await build({
      stdin: { contents: `import _ from 'lodash'\nconsole.log(_)`, loader: 'tsx', resolveDir: BUILT_KIT },
      bundle: true,
      write: false,
      logLevel: 'silent',
      plugins: [kitOnly],
    }).catch((error: { errors: Array<{ text: string }> }) => error.errors.map(item => item.text))
    expect(failed).toEqual(['"lodash" is not in the kit'])
  })
})
