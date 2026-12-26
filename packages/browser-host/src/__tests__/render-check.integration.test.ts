/**
 * RUN-15 step 2, on real Chromium: the runner's render check (`runBrowserRenderCheck` on sealed pages)
 * gives the desktop's findings for the shared fixture apps (the expectations of apps/electron
 * `main/__tests__/artifact-render-check-app.test.ts`), draws each of the 9 checked types, lists what a
 * sealed page refused, and ends a check whose page loops, crashes or loses its browser, without
 * holding up the next one. The queue: 25 checks at once, 20 drawn and 5 busy, never more than 2 pages.
 *
 * The kit is the one built from source (`builtKitReader`, as the desktop test inlines it), the apps
 * are built by the app compiler. Without a Chromium for this Playwright the file is skipped with the
 * reason (the desktop test returns early without saying so).
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ArtifactType } from '@nexgile/core/types'
import type { RenderCheckResult, RenderFinding } from '@nexgile/shared/artifacts/render-check'
import { DESIGN_STYLES } from '@nexgile/shared/artifacts/design-styles'
import { RENDER_CHECKED_TYPES, runVersionRenderCheck } from '../../../server-core/src/artifacts/render-check'
import { buildAppArtifact, setAppBuildKit, stopAppBuildWorker } from '../../../server-core/src/artifacts/app-build'
import { CLEAN_APP, EMPTY_APP, KEY_WARNING_APP, longApp, taskApp, THROWS_ON_CLICK_APP, THROWS_ON_LOAD_APP } from '../../../server-core/src/artifacts/__tests__/fixtures/app-check-fixtures'
import { builtKitReader } from '../../../shared/src/artifacts/__tests__/kit-source'
import { SILENT_LOG } from '../log'
import { RENDER_CHECK_BUSY, runBrowserRenderCheck } from '../render-check'
import { SealedPages } from '../sealed'
import { killChromium, probeChromium, recordingLauncher, sayProbe } from './sealed-helpers'

const probe = await probeChromium()
sayProbe('render-check.integration.test.ts', probe)
const describeChromium = probe.available ? describe : describe.skip

const kit = builtKitReader()
const FIXTURES = join(import.meta.dir, '..', '..', '..', '..', 'apps', 'electron', 'e2e', 'fixtures', 'artifacts')

const kinds = (findings: readonly RenderFinding[]) => findings.map(finding => finding.kind)
const shown = (result: RenderCheckResult) => JSON.stringify(result.findings, null, 2)

async function built(tsx: string): Promise<string> {
  const page = await buildAppArtifact(tsx)
  if (!page.ok) throw new Error(page.errors.map(error => error.message).join('\n'))
  return page.html
}

describeChromium('the render check in the runner (RUN-15)', () => {
  const { launch, launched } = recordingLauncher(probe)
  const pool = new SealedPages({ log: SILENT_LOG, launch })
  const check = (type: ArtifactType, content: string, stepTimeoutMs?: number) =>
    runBrowserRenderCheck(pool, { type, name: 'Fixture', content, kit, ...(stepTimeoutMs ? { stepTimeoutMs } : {}) })
  const checkApp = async (tsx: string) => check('app', await built(tsx))

  beforeAll(() => setAppBuildKit(kit))
  afterAll(async () => {
    await pool.close('shutdown')
    setAppBuildKit(null)
    await stopAppBuildWorker()
  })

  describe('the fixture apps give the desktop\'s findings', () => {
    test('a clean app: nothing at either width or theme, its buttons clicked', async () => {
      const result = await checkApp(CLEAN_APP)
      expect(result.findings, shown(result)).toEqual([])
      expect(result.app!.clicked).toBeGreaterThanOrEqual(2)
      expect(result.pictures.map(p => `${p.width}-${p.theme}`)).toEqual(['390-light', '390-dark', '1280-light', '1280-dark'])
    }, 60_000)

    test('the @nexgile/ui showcase, every component on one page: nothing', async () => {
      const result = await checkApp(readFileSync(join(FIXTURES, 'app-ui-showcase.tsx'), 'utf8'))
      expect(result.findings, shown(result)).toEqual([])
      expect(result.app!.clicked).toBeGreaterThan(0)
    }, 60_000)

    test('the app that throws on load: that, and nothing else', async () => {
      const result = await checkApp(THROWS_ON_LOAD_APP)
      expect(kinds(result.findings), shown(result)).toEqual(['runtime'])
      expect(result.findings[0]!.text).toContain('stopped with an error as it loaded')
      expect(result.findings[0]!.text).toMatch(/undefined|list/)
    }, 60_000)

    test('the empty app: #root is empty, and nothing else', async () => {
      const result = await checkApp(EMPTY_APP)
      expect(kinds(result.findings), shown(result)).toEqual(['empty'])
      expect(result.findings[0]!.text).toContain('#root is empty after load')
    }, 60_000)

    test('the app whose button throws: the button named, and nothing else', async () => {
      const result = await checkApp(THROWS_ON_CLICK_APP)
      expect(kinds(result.findings), shown(result)).toEqual(['click'])
      expect(result.findings[0]!.text).toContain('"Archive done"')
      expect(result.findings[0]!.text).toContain('No archive is set up for this list')
    }, 60_000)

    test("the list without keys: React's advice, and nothing else", async () => {
      const result = await checkApp(KEY_WARNING_APP)
      expect(kinds(result.findings), shown(result)).toEqual(['react'])
      expect(result.findings[0]!.text).toContain('Each child in a list should have a unique "key" prop: the <li> items in <ul>')
    }, 60_000)

    test('the 400-line app: every step within its limit (no note), in well under the 15 s of the criterion', async () => {
      const result = await checkApp(longApp())
      expect(result.findings.filter(finding => /did not finish|took longer/.test(finding.text)), shown(result)).toEqual([])
      expect(result.ms).toBeLessThan(15_000)
      console.log(`[render-check] longApp checked in ${result.ms} ms`)
    }, 60_000)

    test('rows an app writes as it renders are a note; a click\'s are not', async () => {
      const writesOnLoad = taskApp({ body: '<RowsOnLoad />' }).replace(
        'export default function App() {',
        `import { useEffect } from 'react'
function RowsOnLoad() {
  useEffect(() => { (window as any).nexgile.db.add('tasks', { title: 'Example' }) }, [])
  return <main className="ui-container"><h1 className="ui-h1">Tasks</h1><button className="ui-btn" onClick={() => (window as any).nexgile.db.add('tasks', { title: 'Clicked' })}>Add</button></main>
}

export default function App() {`,
      )
      const result = await checkApp(writesOnLoad)
      const notes = result.findings.filter(finding => finding.text.includes('writes rows'))
      expect(notes).toHaveLength(1)
      expect(notes[0]!.text).toContain('The app writes rows as it renders (1 write: add tasks)')
    }, 60_000)
  })

  describe('each of the 9 checked types is drawn, and server-core says so', () => {
    const cases: Array<[ArtifactType, string]> = [
      ['html', 'page.html'],
      ['svg', 'logo.svg'],
      ['mermaid', 'flow.mmd'],
      ['slides', 'deck.json'],
      ['design', 'design.json'],
      ['data', 'data.json'],
      ['sheet', 'sheet.json'],
      ['whiteboard', 'whiteboard.json'],
      ['app', 'app-todo.tsx'],
    ]
    for (const [type, file] of cases) {
      test(`${type}: four JPEG pictures, no finding, and a checked result with no "unavailable"`, async () => {
        const source = readFileSync(join(FIXTURES, file), 'utf8')
        const content = type === 'app' ? await built(source) : source
        let result: RenderCheckResult | undefined
        const outcome = await runVersionRenderCheck({
          workspaceRootPath: join(import.meta.dir, 'no-such-workspace'),
          id: 'fixture',
          version: 1,
          type,
          name: file,
          content,
          enabled: true,
          checker: async (request) => (result = await runBrowserRenderCheck(pool, { ...request, kit })),
        })
        expect(outcome.record.status).toBe('checked')
        expect(outcome.text).toContain('drawn at')
        expect(outcome.text).not.toMatch(/unavailable|not available|not checked/)
        expect(result!.findings, shown(result!)).toEqual([])
        expect(result!.pictures).toHaveLength(4)
        for (const picture of result!.pictures) {
          expect(picture.mimeType).toBe('image/jpeg')
          expect(Buffer.from(picture.data, 'base64').subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]))
        }
      }, 60_000)
    }
  })

  /**
   * The label of a box in a diagram an agent drew was wider than the box and lay over the next one, and the
   * check said nothing (#1120, E15): it measured the text of HTML boxes only.
   */
  test('a diagram whose labels run out of their boxes, or past its edge: those texts, and no other', async () => {
    const drawing = (body: string) =>
      `<!doctype html><html><head><style>:root{color-scheme:light dark;--ink:light-dark(#1b2420,#e8efec);--ground:light-dark(#f4f7f5,#141a17);--line:light-dark(#1f6f4a,#6fd3a2)}
      body{margin:0;padding:24px;background:var(--ground);color:var(--ink);font:16px/1.5 system-ui,sans-serif}svg{display:block;width:100%;max-width:800px}
      rect{fill:none;stroke:var(--line)}text{fill:var(--ink);font:12px monospace;text-anchor:middle}</style></head>
      <body><main><h1>How a search travels</h1><p>Each box is a service, each line a message between two of them.</p>
      <svg viewBox="0 0 400 200" role="img" aria-label="Services">${body}</svg></main></body></html>`
    const spills = (result: RenderCheckResult) => result.findings.filter(finding => finding.text.includes('in a drawing'))

    const broken = await check('html', drawing(`
      <rect x="10" y="10" width="380" height="180"/>
      <rect x="40" y="40" width="90" height="40"/><text id="long" x="85" y="65">wildcard-updater · SearchActor</text>
      <rect x="220" y="40" width="90" height="40"/><text id="fits" x="265" y="65">things</text>
      <rect x="40" y="110" width="90" height="50"/><text id="lines" x="85"><tspan x="85" y="130">search</tspan><tspan x="85" y="148">updater</tspan></text>
      <text id="free" x="250" y="140">a label of no box of its own</text>
      <text id="edge" x="380" y="170">past the edge 搜索</text>`))
    expect(spills(broken).map(finding => finding.kind), shown(broken)).toEqual(['cut-off'])
    expect(spills(broken)[0]!.text).toStartWith('Text out of its box in a drawing at 390 and 1280 px: text#long "wildcard-updater · SearchActor"; text#edge "past the edge 搜索": ')

    // The same drawing with room for the text; an invisible rectangle (a click area) is no box.
    const repaired = await check('html', drawing(`
      <rect x="10" y="10" width="380" height="180"/>
      <rect x="20" y="40" width="230" height="40"/><text x="135" y="65">wildcard-updater · SearchActor</text>
      <rect x="80" y="110" width="20" height="50" style="stroke:none"/><text x="90" y="140">over a click area</text>`))
    expect(spills(repaired), shown(repaired)).toEqual([])
  }, 60_000)

  /**
   * The figure's change on the accent tile was white on an accent made lighter: 3.7 to 4.4:1 in half of the
   * styles, in two templates an agent starts from (#1120, E15), so its first render check already had a finding.
   */
  describe('the tiles of the figures keep WCAG AA in every design style', () => {
    const template = readFileSync(join(import.meta.dir, '..', '..', '..', 'agent-resources', 'resources', 'docs', 'artifact-templates', 'kpi-cards.html'), 'utf8')

    for (const { id } of DESIGN_STYLES) {
      test(id, async () => {
        const result = await check('html', template.replace(/kit:styles\/[\w-]+\.css/, `kit:styles/${id}.css`))
        expect(result.findings, shown(result)).toEqual([])
      }, 60_000)
    }
  })

  test('server-core sends the checker only these 9 types (a doc or code artifact is never drawn)', () => {
    expect([...RENDER_CHECKED_TYPES].sort()).toEqual(['app', 'data', 'design', 'html', 'mermaid', 'sheet', 'slides', 'svg', 'whiteboard'])
  })

  test('slides whose content is no deck: not checked, with why the page could not be made (the desktop\'s same code), and nothing opened', async () => {
    const opened = pool.stats().peakOpenPages
    const outcome = await runVersionRenderCheck({
      workspaceRootPath: join(import.meta.dir, 'no-such-workspace'),
      id: 'fixture',
      version: 1,
      type: 'slides',
      name: 'Broken deck',
      content: '{}',
      enabled: true,
      checker: (request) => runBrowserRenderCheck(pool, { ...request, kit }),
    })
    expect(outcome.record.status).toBe('failed')
    expect(outcome.record.detail).toBe('"slides" must be a non-empty array')
    expect(pool.stats().peakOpenPages).toBe(opened)
  })

  describe('sealing', () => {
    test('an artifact that tries the network, WebSockets, WebRTC, pop-ups, dialogs, print and a navigation: the blocked loads listed, no dialog, the check done', async () => {
      const started = Date.now()
      const result = await check('html', `<!doctype html><html><head><title>Leaky</title></head><body><h1>Leaky</h1>
<img src="http://169.254.169.254/" alt="">
<script>
fetch('https://example.com').catch(() => {});
try { new WebSocket('wss://example.com') } catch (e) {}
try { const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }); pc.createDataChannel('x'); pc.createOffer().then(o => pc.setLocalDescription(o)) } catch (e) {}
window.open('https://example.com/popup');
alert('hello'); print();
setTimeout(() => { location = 'https://example.com' }, 30);
</script></body></html>`)
      const blocked = result.findings.filter(finding => finding.kind === 'blocked').map(finding => finding.text).join('\n')
      expect(blocked, shown(result)).toContain('https://example.com/')
      expect(blocked).toContain('http://169.254.169.254/')
      expect(blocked).toContain('wss://example.com/')
      expect(result.pictures).toHaveLength(4)
      expect(Date.now() - started).toBeLessThan(10_000)
      expect(launched.at(-1)!.browser.contexts()).toHaveLength(0)
    }, 60_000)

    test('the loads the page\'s policy refuses are kept with what they were (the refusal watcher, before the page\'s own scripts)', async () => {
      const result = await check('html', `<!doctype html><html><head><link rel="stylesheet" href="https://example.com/a.css"><script src="https://example.com/s.js"></script></head>
<body><h1>Refused</h1><img src="https://example.com/pic.png" alt=""></body></html>`)
      const blocked = result.findings.filter(finding => finding.kind === 'blocked').map(finding => finding.text).join('\n')
      expect(blocked, shown(result)).toContain('Blocked load: https://example.com/a.css (a stylesheet)')
      expect(blocked).toContain('Blocked load: https://example.com/s.js (a script)')
      expect(blocked).toContain('Blocked load: https://example.com/pic.png (an image)')
    }, 60_000)

    test('file: frames, images and fetches are blocked loads, and the file\'s text is in no result', async () => {
      const hostname = readFileSync('/etc/hostname', 'utf8').trim()
      const result = await check('html', `<!doctype html><html><head></head><body><h1>Files</h1>
<iframe src="file:///etc/hostname"></iframe><img src="file:///data/config/config.json" alt="">
<script>fetch('file:///etc/passwd').then(r => r.text()).then(t => { document.body.append(t) }, () => {})</script></body></html>`)
      const blocked = result.findings.filter(finding => finding.kind === 'blocked').map(finding => finding.text).join('\n')
      expect(blocked, shown(result)).toContain('file:///etc/hostname')
      expect(blocked).toContain('file:///data/config/config.json')
      expect(blocked).toMatch(/Blocked load: file\b/)
      if (hostname.length >= 4) expect(JSON.stringify(result.findings)).not.toContain(hostname)
    }, 60_000)
  })

  describe('a page that never finishes, crashes or loses its browser', () => {
    test('an app that loops on load: a timeout note after the 10 s step limit at each width; the next check is clean', async () => {
      const started = Date.now()
      const result = await checkApp(`export default function App() {\n  while (true) {}\n  return null\n}\n`)
      const elapsed = Date.now() - started
      const notes = result.findings.filter(finding => finding.text.includes('took longer than 10 s'))
      expect(notes.length, shown(result)).toBeGreaterThanOrEqual(1)
      expect(notes[0]!.text).toContain('The artifact did not finish drawing at 390 px: Loading the artifact took longer than 10 s')
      expect(elapsed).toBeGreaterThanOrEqual(10_000)
      expect(elapsed).toBeLessThan(30_000)
      expect((await checkApp(CLEAN_APP)).findings).toEqual([])
    }, 90_000)

    test('an artifact that allocates without end fails its check within 30 s, naming the step; the next check is clean', async () => {
      const started = Date.now()
      const error = await check('html', '<script>const a = []; while (true) a.push(new Array(100000).fill(Math.random()))</script>').then(() => null, (e: Error) => e)
      expect(error?.message).toBe('The page crashed while loading the artifact; it may have used too much memory.')
      expect(Date.now() - started).toBeLessThan(30_000)
      expect((await checkApp(CLEAN_APP)).findings).toEqual([])
    }, 90_000)

    test('kill -9 of Chromium during a check fails it with a clear error; the next check is clean', async () => {
      const running = checkApp(longApp())
      // Once its first page is open, Chromium goes
      for (let i = 0; i < 400 && !(launched.at(-1)?.browser.isConnected() && launched.at(-1)!.browser.contexts().length > 0); i++) await new Promise(resolve => setTimeout(resolve, 10))
      expect(killChromium(launched.at(-1)!.marker)).toBe(true)
      const error = await running.then(() => null, (e: Error) => e)
      expect(error?.message).toMatch(/^The browser stopped while .+\. It starts again for the next one\.$/)
      expect((await checkApp(CLEAN_APP)).findings).toEqual([])
    }, 90_000)
  })

  test('25 checks at once: 20 drawn, 5 busy; never more than 2 sealed pages open', async () => {
    let most = 0
    let sampling = true
    const sample = (async () => {
      while (sampling) {
        const browser = launched.at(-1)?.browser
        if (browser?.isConnected()) most = Math.max(most, browser.contexts().length)
        await new Promise(resolve => setTimeout(resolve, 5))
      }
    })()
    const page = '<!doctype html><html><head><title>One</title></head><body><main><h1>One page</h1><p>A short paragraph of text.</p></main></body></html>'
    const results = await Promise.all(Array.from({ length: 25 }, () => check('html', page).then(r => ({ ok: r }), (e: Error) => ({ error: e.message }))))
    sampling = false
    await sample
    const drawn = results.filter(r => 'ok' in r)
    const busy = results.filter(r => 'error' in r)
    expect(drawn).toHaveLength(20)
    expect(busy.map(r => (r as { error: string }).error)).toEqual(Array(5).fill(RENDER_CHECK_BUSY))
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThanOrEqual(2)
  }, 120_000)
})
