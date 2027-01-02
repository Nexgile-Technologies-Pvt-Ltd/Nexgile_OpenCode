/**
 * The frame host (WEB-13, frames/frame-host.ts) against a stub window and document: the repository
 * has no DOM library, so the browser's part (document.open/write/close, the policy) is the
 * end-to-end test's (e2e/dev-runner/frames.e2e.ts). Every case runs twice: on the module function,
 * and on the text frame.html holds (`frameHostScript`), so a transpiler change that breaks the
 * stringified host fails here.
 */
import { describe, expect, test } from 'bun:test'
import { FRAME_PROTOCOL, FRAME_SIZE_MESSAGE, MAX_FRAME_HTML_LENGTH } from '@nexgile/shared/artifacts/frame-protocol'
import { runFrameHost, type FrameHostState } from '../frame-host'
import { frameHostConfig, frameHostScript, frameHtml } from '../frame-html'

const ID = '0123456789abcdef0123456789abcdef'
const APP = 'http://localhost:5180'
const OTHER_APP = 'http://127.0.0.1:5180'
const ORIGINS = [APP, OTHER_APP]

type Listener = (event: unknown) => void

function stubFrame(options: { hash?: string; readyState?: string; topLevel?: boolean } = {}) {
  const listeners = new Map<string, Set<Listener>>()
  const posted: Array<{ message: Record<string, unknown>; origin: string }> = []
  const timers: Array<() => void> = []
  const observed: unknown[] = []
  const parent = { postMessage: (message: Record<string, unknown>, origin: string) => { posted.push({ message, origin }) } }
  const body = {
    style: {} as Record<string, string>,
    // fit-content measures the page's own width, as on the desktop
    get scrollWidth() { return this.style.width === 'fit-content' ? 512 : 1280 },
    scrollHeight: 900,
  }
  const doc = {
    readyState: options.readyState ?? 'complete',
    written: [] as string[],
    opened: 0,
    closed: 0,
    documentElement: { style: {} as Record<string, string> },
    body,
    open() {
      this.opened++
      this.written = []
      // The HTML standard's document open steps erase the window's listeners
      listeners.clear()
      this.readyState = 'loading'
    },
    write(html: string) { this.written.push(html) },
    close() { this.closed++; this.readyState = 'interactive' },
  }
  const win: Record<string, unknown> = {
    location: { hash: options.hash ?? `#id=${ID}` },
    document: doc,
    addEventListener: (type: string, fn: Listener) => { (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn) },
    removeEventListener: (type: string, fn: Listener) => { listeners.get(type)?.delete(fn) },
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length },
    ResizeObserver: class { constructor(private report: () => void) {} observe(target: unknown) { observed.push(target) } },
  }
  win.parent = options.topLevel ? win : parent
  const dispatch = (type: string, event: unknown = {}) => { for (const fn of [...(listeners.get(type) ?? [])]) fn(event) }
  const message = (data: unknown, origin = APP, source: unknown = parent) => dispatch('message', { data, origin, source })
  return { win, doc, parent, posted, timers, observed, listeners, dispatch, message }
}

const render = (html: string, scripts = true, extra: Record<string, unknown> = {}) => ({ type: FRAME_PROTOCOL, op: 'render', id: ID, html, scripts, ...extra })

type Runner = (win: unknown) => FrameHostState
const RUNNERS: Array<[string, Runner]> = [
  ['the module function', win => runFrameHost(win as Window, frameHostConfig(ORIGINS))],
  [
    'the text frame.html holds',
    win => {
      // The page's script ends with the call; its result is the state, read back for the checks
      const script = frameHostScript(ORIGINS).replace(/;$/, '')
      return new Function('window', `return ${script}`)(win) as FrameHostState
    },
  ],
]

for (const [name, run] of RUNNERS) {
  describe(`frame host: ${name}`, () => {
    test('says ready to each allowed app origin once the page has loaded', () => {
      const frame = stubFrame({ readyState: 'loading' })
      const state = run(frame.win)
      expect(state.id).toBe(ID)
      expect(frame.posted).toEqual([])
      frame.dispatch('load')
      expect(frame.posted).toEqual([
        { message: { type: FRAME_PROTOCOL, op: 'ready', id: ID }, origin: APP },
        { message: { type: FRAME_PROTOCOL, op: 'ready', id: ID }, origin: OTHER_APP },
      ])
    })

    test('the address names its app origin: ready goes only to it, and a render counts only from it', () => {
      for (const hash of [`#id=${ID}&app=${encodeURIComponent(OTHER_APP)}`, `#app=${encodeURIComponent(OTHER_APP)}&id=${ID}`, `#id=${ID}&app=${OTHER_APP}`]) {
        const frame = stubFrame({ hash, readyState: 'loading' })
        const state = run(frame.win)
        expect(state.id).toBe(ID)
        frame.dispatch('load')
        expect(frame.posted).toEqual([{ message: { type: FRAME_PROTOCOL, op: 'ready', id: ID }, origin: OTHER_APP }])
        frame.posted.length = 0
        // The other allowed origin is not the one that holds the frame
        frame.message(render('<p>from the other origin</p>'), APP)
        expect(state.ignored).toBe(1)
        expect(state.done).toBe(false)
        expect(frame.posted).toEqual([])
        frame.message(render('<p>Hello</p>'), OTHER_APP)
        expect(frame.doc.written.join('')).toBe('<!doctype html><p>Hello</p>')
        expect(frame.posted).toEqual([{ message: { type: FRAME_PROTOCOL, op: 'rendered', id: ID }, origin: OTHER_APP }])
      }
    })

    test('an app origin in the address that is not allowed or not an origin is not used: ready goes to each allowed one', () => {
      for (const app of ['https://evil.example', encodeURIComponent('https://evil.example'), '%E0%A4%A', '', 'null', encodeURIComponent(`${APP}/path`)]) {
        const frame = stubFrame({ hash: `#id=${ID}&app=${app}` })
        const state = run(frame.win)
        expect(state.id).toBe(ID)
        expect(frame.posted.map(p => p.origin)).toEqual(ORIGINS)
        frame.posted.length = 0
        frame.message(render('<p>Hello</p>'), APP)
        expect(state.written).toBe(true)
      }
    })

    test('writes the one render with a doctype first and says rendered to the origin it came from', () => {
      const frame = stubFrame()
      const state = run(frame.win)
      frame.posted.length = 0
      frame.message(render('<html><body><p>Hello</p></body></html>'), OTHER_APP)
      expect(frame.doc.opened).toBe(1)
      expect(frame.doc.closed).toBe(1)
      expect(frame.doc.written.join('')).toBe('<!doctype html><html><body><p>Hello</p></body></html>')
      expect(frame.posted).toEqual([{ message: { type: FRAME_PROTOCOL, op: 'rendered', id: ID }, origin: OTHER_APP }])
      expect(state.written).toBe(true)
      expect(state.done).toBe(true)
    })

    test('a second render changes nothing', () => {
      const frame = stubFrame()
      const state = run(frame.win)
      frame.message(render('<p>first</p>'))
      frame.posted.length = 0
      frame.message(render('<p>second</p>'))
      expect(frame.doc.written.join('')).toBe('<!doctype html><p>first</p>')
      expect(frame.doc.opened).toBe(1)
      expect(frame.posted).toEqual([])
      expect(state.done).toBe(true)
    })

    test('ignores and counts a message from an origin not in the list, from another window, of another protocol or id', () => {
      const frame = stubFrame()
      const state = run(frame.win)
      frame.posted.length = 0
      frame.message(render('<p>x</p>'), 'https://evil.example')
      frame.message(render('<p>x</p>'), 'null')
      frame.message(render('<p>x</p>'), APP, { postMessage() {} })
      frame.message(render('<p>x</p>'), APP, frame.win)
      frame.message({ ...render('<p>x</p>'), type: 'nexgile-frame/v0' })
      frame.message({ ...render('<p>x</p>'), id: 'f'.repeat(32) })
      frame.message('render')
      frame.message(null)
      expect(state.ignored).toBe(8)
      expect(frame.doc.opened).toBe(0)
      expect(frame.posted).toEqual([])
      // The real one still renders
      frame.message(render('<p>ok</p>'))
      expect(frame.doc.written.join('')).toBe('<!doctype html><p>ok</p>')
    })

    test('answers a message of the app with this id that is no render with bad_message, and still takes the render', () => {
      const frame = stubFrame()
      const state = run(frame.win)
      frame.posted.length = 0
      frame.message({ type: FRAME_PROTOCOL, op: 'ready', id: ID })
      frame.message({ type: FRAME_PROTOCOL, op: 'render', id: ID, html: 42, scripts: true })
      frame.message({ type: FRAME_PROTOCOL, op: 'render', id: ID, html: '<p/>', scripts: 'yes' })
      expect(frame.posted.map(post => post.message)).toEqual([
        { type: FRAME_PROTOCOL, op: 'error', id: ID, code: 'bad_message' },
        { type: FRAME_PROTOCOL, op: 'error', id: ID, code: 'bad_message' },
        { type: FRAME_PROTOCOL, op: 'error', id: ID, code: 'bad_message' },
      ])
      expect(state.done).toBe(false)
      frame.message(render('<p>ok</p>'))
      expect(state.written).toBe(true)
    })

    test('scripts: false puts script-src none first and points srcdoc in-page links back at the page', () => {
      const frame = stubFrame()
      run(frame.win)
      frame.message(render('<!doctype html><a href="about:srcdoc#pricing">P</a><area shape="rect" href=\'about:srcdoc#top\'><a href="https://example.com/#x">E</a><script>document.title = "ran"</script>', false))
      const page = frame.doc.written.join('')
      expect(page.startsWith(`<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src 'none'">`)).toBe(true)
      expect(page).toContain('<a href="#pricing">')
      expect(page).toContain("href='#top'")
      expect(page).toContain('href="https://example.com/#x"')
      expect(page).not.toContain('about:srcdoc')
    })

    test('scripts: true writes the content as it came', () => {
      const frame = stubFrame()
      run(frame.win)
      const html = '<a href="about:srcdoc#x">x</a><script>1</script>'
      frame.message(render(html, true))
      expect(frame.doc.written.join('')).toBe(`<!doctype html>${html}`)
    })

    test('a page with scripts has no way to call other browsers, before its first line', () => {
      for (const scripts of [true, false]) {
        const frame = stubFrame()
        const before: unknown[] = []
        Object.assign(frame.win, { RTCPeerConnection: class {}, webkitRTCPeerConnection: class {} })
        const write = frame.doc.write.bind(frame.doc)
        frame.doc.write = (html: string) => { before.push(frame.win.RTCPeerConnection, frame.win.webkitRTCPeerConnection); write(html) }
        run(frame.win)
        frame.message(render('<p>x</p>', scripts))
        expect(before.map(one => one === undefined)).toEqual([scripts, scripts])
      }
    })

    test('measure: after the written page loads, reports its size as the desktop preview reads it, then on each resize', () => {
      const frame = stubFrame()
      run(frame.win)
      frame.message(render('<p>tall</p>', false, { measure: true }))
      const sizes = () => frame.posted.filter(post => post.message.type === FRAME_SIZE_MESSAGE)
      expect(sizes()).toEqual([])
      frame.dispatch('load')
      expect(sizes()).toEqual([{ message: { type: FRAME_SIZE_MESSAGE, width: 512, height: 900 }, origin: APP }])
      expect(frame.doc.documentElement.style.overflow).toBe('hidden')
      expect(frame.doc.body.style.overflow).toBe('hidden')
      expect(frame.doc.body.style.width).toBeUndefined()
      expect(frame.observed).toEqual([frame.doc.body])
      // The fallback timer after a load that already came does nothing more
      for (const timer of frame.timers) timer()
      expect(sizes()).toHaveLength(1)
    })

    test('measure: a written page that fires no load still reports its size (the timer)', () => {
      const frame = stubFrame()
      run(frame.win)
      frame.message(render('<p>x</p>', false, { measure: true }))
      for (const timer of frame.timers) timer()
      expect(frame.posted.filter(post => post.message.type === FRAME_SIZE_MESSAGE)).toHaveLength(1)
    })

    test('no measure for a scripted page (its own size report does it) or without the flag', () => {
      for (const [scripts, measure] of [[true, true], [false, false]] as const) {
        const frame = stubFrame()
        run(frame.win)
        frame.message(render('<p>x</p>', scripts, measure ? { measure } : {}))
        frame.dispatch('load')
        for (const timer of frame.timers) timer()
        expect(frame.posted.filter(post => post.message.type === FRAME_SIZE_MESSAGE)).toEqual([])
      }
    })

    test('refuses html over the limit (20 MB + 1) with too_large, writes nothing, and takes no other render', () => {
      const frame = stubFrame()
      const state = run(frame.win)
      frame.posted.length = 0
      frame.message(render('x'.repeat(MAX_FRAME_HTML_LENGTH + 1)))
      expect(frame.posted).toEqual([{ message: { type: FRAME_PROTOCOL, op: 'error', id: ID, code: 'too_large' }, origin: APP }])
      expect(frame.doc.opened).toBe(0)
      frame.message(render('<p>small</p>'))
      expect(frame.doc.opened).toBe(0)
      expect(state.written).toBe(false)
    })

    test('html of exactly the limit is written', () => {
      const frame = stubFrame()
      const state = run(frame.win)
      frame.message(render('x'.repeat(MAX_FRAME_HTML_LENGTH)))
      expect(state.written).toBe(true)
    })

    test('does nothing without an id in its address, with a malformed one, or opened on its own', () => {
      for (const options of [{ hash: '' }, { hash: '#id=XYZ' }, { hash: `#id=${ID}0` }, { hash: `#x=${ID}` }, { topLevel: true }]) {
        const frame = stubFrame(options)
        const state = run(frame.win)
        expect(state.id).toBeNull()
        expect(frame.posted).toEqual([])
        expect(frame.listeners.size).toBe(0)
      }
    })

    test('reads the id among other fragment parameters', () => {
      const frame = stubFrame({ hash: `#v=1&id=${ID}&x=2` })
      expect(run(frame.win).id).toBe(ID)
    })
  })
}

describe('frame.html', () => {
  test('is an empty document with one inline script that loads nothing', () => {
    const page = frameHtml(ORIGINS)
    expect(page.startsWith('<!doctype html><html><head><meta charset="utf-8"><script>')).toBe(true)
    expect(page.match(/<script/g)).toHaveLength(1)
    expect(page).not.toMatch(/\ssrc=|<link|@import/)
    expect(page).toContain('<body></body></html>')
  })

  test('names exactly the app origins it was built with', () => {
    const page = frameHtml(['https://app.example.test'])
    expect(page).toContain('"appOrigins":["https://app.example.test"]')
    expect(page).not.toContain('localhost')
  })

  test('an origin cannot end the script', () => {
    expect(frameHostScript(['http://a</script><script>x'])).not.toContain('</script>')
  })
})
