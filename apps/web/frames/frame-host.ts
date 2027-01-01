/**
 * The frame host (WEB-13): the one script of the frames origin's `frame.html`. The app page holds a
 * frame of `<frames origin>/frame.html#id=<id>&app=<app origin>`; this script tells it `ready`,
 * takes exactly one `render` from an app origin it was built with, writes that document over its
 * own and says `rendered` (`nexgile-frame/v1`, `packages/shared/src/artifacts/frame-protocol.ts`).
 *
 * `frame-html.ts` writes `runFrameHost.toString()` into the page, so this function uses nothing
 * outside its own body and arguments: no imports, no module constants, no helpers. The tests run it
 * both as the module function and as the text the page holds.
 *
 * - The id comes from the address's fragment (`#id=<32 hex>`). Without one the host does nothing.
 * - `ready` goes to `parent` once the page has loaded. The app names its own origin in the address
 *   (`#id=<id>&app=<origin>`, `IsolatedFrame`); when that origin is an allowed one, `ready` goes
 *   only to it and a render counts only from it. Otherwise (an address without it) `ready` goes
 *   once per allowed app origin: the referrer is empty (`no-referrer`), so the host cannot tell
 *   which one holds it, and the browser drops a message for another origin (Firefox and WebKit
 *   log each one dropped as an error in the console).
 * - A message counts only from `parent`, from an allowed origin, of this protocol, with this id.
 *   Anything else is ignored and counted. A message from the app with the id that is no render is
 *   answered `bad_message`; a render over the limit `too_large`. The first render, accepted or
 *   refused, is the only one: later messages change nothing.
 * - The document is written from the message handler with `document.open/write/close` (the HTML
 *   standard ignores `document.open()` from a script the parser runs, and erases the window's and
 *   document's listeners, so the size observer is set up after `close()`). The document object
 *   stays the same, so the frames origin's header policy stays in force for what is written.
 * - Before a page with scripts is written, the window loses `RTCPeerConnection`: a call between browsers goes past every
 *   content policy, also past `connect-src 'none'`, and its first packet can carry a text to any server. Chrome and Edge
 *   refuse such a call themselves, wherever the page takes the interface from (`Connection-Allowlist`, ./headers.ts).
 * - The written page starts with `<!doctype html>`, as a `srcdoc` document never renders in quirks
 *   mode (the content's own doctype after it is ignored).
 * - `scripts: false`: `<meta http-equiv="Content-Security-Policy" content="script-src 'none'">`
 *   goes first, so no script of the content runs, and the in-page links the desktop pointed at
 *   `about:srcdoc#…` (`withArtifactFramePolicy`) point back at `#…` (this page is no srcdoc one).
 *   With `measure`, the host reports the page's size as HTML previews read it on the desktop.
 */

export interface FrameHostConfig {
  /** App origins allowed to send content (`NEXGILE_FRAMES_APP_ORIGINS`). */
  appOrigins: string[]
  /** `FRAME_PROTOCOL`. */
  protocol: string
  /** `MAX_FRAME_HTML_LENGTH`. */
  maxHtmlLength: number
  /** `HTML_PREVIEW_SIZE_MESSAGE`. */
  sizeMessage: string
}

/** What the host did, for the tests (nothing of it is put on the window, where content would see it). */
export interface FrameHostState {
  id: string | null
  /** The one render was taken (written or refused). */
  done: boolean
  /** The document was written. */
  written: boolean
  /** Messages that were not this frame's one render. */
  ignored: number
}

export function runFrameHost(win: Window, config: FrameHostConfig): FrameHostState {
  const state: FrameHostState = { id: null, done: false, written: false, ignored: 0 }
  const match = /^#(?:[^#]*&)?id=([0-9a-f]{32})(?:&|$)/.exec(win.location.hash)
  if (!match || win.parent === win) return state
  const id = match[1]!
  state.id = id
  let origins = config.appOrigins.slice()
  const named = /^#(?:[^#]*&)?app=([^&#]*)/.exec(win.location.hash)
  if (named) {
    let app = ''
    try { app = decodeURIComponent(named[1]!) } catch { /* not an origin */ }
    if (origins.indexOf(app) >= 0) origins = [app]
  }
  const parent = win.parent

  const postTo = (message: unknown, origin: string) => {
    try { parent.postMessage(message, origin) } catch { /* the app went away */ }
  }

  const measure = (origin: string) => {
    const doc = win.document
    let width = 0
    let started = false
    const report = () => {
      const body = doc.body
      if (!body) return
      doc.documentElement.style.overflow = 'hidden'
      body.style.overflow = 'hidden'
      if (!width) {
        const original = body.style.width
        body.style.width = 'fit-content'
        width = body.scrollWidth
        body.style.width = original
      }
      postTo({ type: config.sizeMessage, width, height: body.scrollHeight }, origin)
    }
    const start = () => {
      if (started) return
      started = true
      report()
      const Observer = (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver
      if (Observer && doc.body) new Observer(report).observe(doc.body)
    }
    if (doc.readyState === 'complete') start()
    else {
      win.addEventListener('load', start)
      // A written document fires load; should one not, its size still goes out
      win.setTimeout(start, 1000)
    }
  }

  const render = (html: string, scripts: boolean, measured: boolean, origin: string) => {
    let page = '<!doctype html>'
    if (scripts) page += html
    else {
      page += `<meta http-equiv="Content-Security-Policy" content="script-src 'none'">`
      page += html.replace(/(<(?:a|area)\b[^>]*?\shref\s*=\s*)(["'])about:srcdoc#/gi, '$1$2#')
    }
    if (scripts) {
      for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
        try { Object.defineProperty(win, name, { value: undefined }) } catch { /* it has none */ }
      }
    }
    const doc = win.document
    doc.open()
    doc.write(page)
    doc.close()
    state.written = true
    postTo({ type: config.protocol, op: 'rendered', id }, origin)
    if (measured && !scripts) measure(origin)
  }

  const onMessage = (event: MessageEvent) => {
    const data = event.data as Record<string, unknown> | null
    if (
      state.done
      || event.source !== parent
      || origins.indexOf(event.origin) < 0
      || !data || typeof data !== 'object'
      || data.type !== config.protocol
      || data.id !== id
    ) {
      state.ignored++
      return
    }
    if (data.op !== 'render' || typeof data.html !== 'string' || typeof data.scripts !== 'boolean') {
      state.ignored++
      postTo({ type: config.protocol, op: 'error', id, code: 'bad_message' }, event.origin)
      return
    }
    state.done = true
    win.removeEventListener('message', onMessage)
    if (data.html.length > config.maxHtmlLength) {
      postTo({ type: config.protocol, op: 'error', id, code: 'too_large' }, event.origin)
      return
    }
    render(data.html, data.scripts, data.measure === true, event.origin)
  }
  win.addEventListener('message', onMessage)

  const ready = () => {
    if (state.done) return
    for (const origin of origins) postTo({ type: config.protocol, op: 'ready', id }, origin)
  }
  if (win.document.readyState === 'complete') ready()
  else win.addEventListener('load', ready)
  return state
}
