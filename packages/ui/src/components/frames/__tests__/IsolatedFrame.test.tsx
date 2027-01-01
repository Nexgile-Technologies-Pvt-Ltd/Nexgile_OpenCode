/**
 * IsolatedFrame and its session (WEB-13): `srcDoc` passes through unchanged on the desktop; with a
 * host, a frames-origin frame with the right sandbox and one `render` per id. Rendered with
 * `react-dom/server` (no DOM library in the repository); the browser's part is the web e2e.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  FRAME_PROTOCOL,
  FRAME_READY_TIMEOUT_MS,
  FRAME_SIZE_MESSAGE,
  MAX_FRAME_HTML_LENGTH,
  newFrameId,
  readFrameHostMessage,
} from '@nexgile/shared/artifacts/frame-protocol'
import { HTML_PREVIEW_SIZE_MESSAGE } from '../../overlay/html-preview-frame'
import { IsolatedFrame, isolatedFrameHost, setIsolatedFrameHost } from '../IsolatedFrame'
import { createFrameSession, frameRunsScripts, framesOriginSandbox, type FrameProblem, WITHOUT_CALLS_SCRIPT } from '../frame-session'

const FRAMES = 'http://127.0.0.1:5181'

afterEach(() => setIsolatedFrameHost(null))

describe('IsolatedFrame without a host (the desktop)', () => {
  it('renders exactly the srcdoc frame each component rendered before; a page with scripts cannot call other browsers', () => {
    const cases: Array<[React.ReactElement, React.ReactElement]> = [
      [
        <IsolatedFrame title="Page" sandbox="allow-scripts allow-forms" scripts referrerPolicy="no-referrer" html={'<p>a & "b"</p>'} className="block h-full w-full border-0" data-theme="dark" style={{ colorScheme: 'dark' }} component="HtmlArtifactRenderer" />,
        <iframe title="Page" sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" srcDoc={`${WITHOUT_CALLS_SCRIPT}<p>a & "b"</p>`} className="block h-full w-full border-0" data-theme="dark" style={{ colorScheme: 'dark' }} />,
      ],
      [
        <IsolatedFrame sandbox="" scripts={false} html="<svg/>" width={300} height={150} className="artifact-visual-frame" />,
        <iframe sandbox="" srcDoc="<svg/>" width={300} height={150} className="artifact-visual-frame" />,
      ],
      [
        <IsolatedFrame sandbox="allow-same-origin allow-top-navigation-by-user-activation" scripts={false} measure html="<p>x</p>" title="Preview" />,
        <iframe sandbox="allow-same-origin allow-top-navigation-by-user-activation" srcDoc="<p>x</p>" title="Preview" />,
      ],
      [
        <IsolatedFrame sandbox="" scripts={false} html="<p>x</p>" tabIndex={-1} aria-hidden data-testid="office-file-thumbnail" />,
        <iframe sandbox="" srcDoc="<p>x</p>" tabIndex={-1} aria-hidden data-testid="office-file-thumbnail" />,
      ],
    ]
    for (const [mine, before] of cases) {
      const html = renderToStaticMarkup(mine)
      expect(html).toBe(renderToStaticMarkup(before))
      expect(html).toContain('srcDoc=')
    }
  })

  it('a document over the web limit is still drawn as before', () => {
    const big = 'x'.repeat(MAX_FRAME_HTML_LENGTH + 1)
    expect(renderToStaticMarkup(<IsolatedFrame sandbox="" scripts={false} html={big} />).length).toBeGreaterThan(MAX_FRAME_HTML_LENGTH)
  })

  it('a host with an origin that is not one is not set', () => {
    for (const framesOrigin of ['', 'frames.example.test', 'https://frames.example.test/', 'javascript:alert(1)', 'https://a.test"']) {
      setIsolatedFrameHost({ framesOrigin })
      expect(isolatedFrameHost()).toBeNull()
    }
  })
})

describe('IsolatedFrame with a host (the web)', () => {
  const draw = (element: React.ReactElement) => {
    setIsolatedFrameHost({ framesOrigin: FRAMES })
    return renderToStaticMarkup(element)
  }
  const attribute = (html: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(html)?.[1]

  it('loads frame.html on the frames origin with a fresh id, and no srcdoc', () => {
    const html = draw(<IsolatedFrame title="Page" sandbox="allow-scripts allow-forms" scripts html="<p>secret</p>" className="frame" />)
    expect(html.startsWith('<iframe')).toBe(true)
    expect(attribute(html, 'src')).toMatch(new RegExp(`^${FRAMES.replace(/\./g, '\\.')}/frame\\.html#id=[0-9a-f]{32}$`))
    expect(html).not.toMatch(/srcdoc/i)
    expect(html).not.toContain('secret')
    expect(attribute(html, 'referrerPolicy')).toBe('no-referrer')
    expect(attribute(html, 'class')).toBe('frame')
    expect(attribute(html, 'data-frame-id')).toBe(attribute(html, 'src')!.split('#id=')[1])
  })

  it('names the app\'s origin in the address when the host gives it, so the frame says ready only to it', () => {
    setIsolatedFrameHost({ framesOrigin: FRAMES, appOrigin: 'http://localhost:5180' })
    const src = attribute(renderToStaticMarkup(<IsolatedFrame sandbox="" scripts={false} html="<p/>" />), 'src')!
    expect(src).toMatch(new RegExp(`^${FRAMES.replace(/\./g, '\\.')}/frame\\.html#id=[0-9a-f]{32}&amp;app=http%3A%2F%2Flocalhost%3A5180$`))
    // Not an origin: the address names none, the frames origin still works
    for (const appOrigin of ['http://localhost:5180/path', 'javascript:alert(1)', 'null', '']) {
      setIsolatedFrameHost({ framesOrigin: FRAMES, appOrigin })
      expect(isolatedFrameHost()).toEqual({ framesOrigin: FRAMES })
      expect(attribute(renderToStaticMarkup(<IsolatedFrame sandbox="" scripts={false} html="<p/>" />), 'src')).toMatch(/#id=[0-9a-f]{32}$/)
    }
  })

  it('keeps the caller\'s sandbox tokens, always allow-scripts, never allow-same-origin', () => {
    const sandboxes: Array<[string, string]> = [
      ['', 'allow-scripts'],
      ['allow-scripts allow-forms', 'allow-scripts allow-forms'],
      ['allow-same-origin allow-top-navigation-by-user-activation', 'allow-scripts allow-top-navigation-by-user-activation'],
      ['allow-scripts allow-top-navigation-by-user-activation', 'allow-scripts allow-top-navigation-by-user-activation'],
    ]
    for (const [given, drawn] of sandboxes) {
      const html = draw(<IsolatedFrame sandbox={given} scripts={given.includes('allow-scripts')} html="<p/>" />)
      expect(attribute(html, 'sandbox')).toBe(drawn)
      expect(attribute(html, 'sandbox')).not.toContain('allow-same-origin')
    }
  })

  it('a caller\'s referrer policy cannot loosen the frame\'s', () => {
    const html = draw(<IsolatedFrame sandbox="" scripts={false} html="<p/>" referrerPolicy="unsafe-url" />)
    expect(attribute(html, 'referrerPolicy')).toBe('no-referrer')
  })

  it('a document over 20 MB shows the too-large state and no frame', () => {
    const html = draw(<IsolatedFrame sandbox="" scripts={false} html={'x'.repeat(MAX_FRAME_HTML_LENGTH + 1)} style={{ height: 400 }} />)
    expect(html).not.toContain('<iframe')
    expect(html).toContain('data-frame-problem="too_large"')
    expect(html).toContain('data-art-state="too-large"')
    expect(html).toContain('web.frames.tooLarge')
    expect(html).toContain('height:400px')
  })

  it('each new id is 16 random bytes in hex', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newFrameId()))
    expect(ids.size).toBe(50)
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/)
  })
})

describe('frame session', () => {
  const ID = '0123456789abcdef0123456789abcdef'
  function setup(options: { html?: string; scripts?: boolean; measure?: boolean } = {}) {
    const posted: Array<{ message: unknown; origin: string }> = []
    const frameWindow = { postMessage: (message: unknown, origin: string) => { posted.push({ message, origin }) } }
    const timers: Array<{ run: () => void; ms: number; cleared: boolean }> = []
    const problems: FrameProblem[] = []
    let rendered = 0
    let present = true
    const session = createFrameSession({
      id: ID,
      html: options.html ?? '<p>doc</p>',
      scripts: options.scripts ?? true,
      measure: options.measure ?? false,
      frameWindow: () => (present ? frameWindow : null),
      onRendered: () => { rendered++ },
      onProblem: problem => problems.push(problem),
      setTimer: (run, ms) => { const timer = { run, ms, cleared: false }; timers.push(timer); return timer },
      clearTimer: timer => { (timer as { cleared: boolean }).cleared = true },
    })
    const from = (data: unknown, source: unknown = frameWindow) => session.onMessage({ source, data })
    const host = (op: string, extra: Record<string, unknown> = {}) => ({ type: FRAME_PROTOCOL, op, id: ID, ...extra })
    return { session, posted, timers, problems, from, host, frameWindow, rendered: () => rendered, remove: () => { present = false } }
  }

  it('answers ready with the one render, posted to the frame with target *', () => {
    const t = setup({ html: '<p>doc</p>', scripts: false, measure: true })
    t.session.start()
    expect(t.timers[0]!.ms).toBe(FRAME_READY_TIMEOUT_MS)
    expect(t.from(t.host('ready'))).toBe(true)
    expect(t.posted).toEqual([{ message: { type: FRAME_PROTOCOL, op: 'render', id: ID, html: '<p>doc</p>', scripts: false, measure: true }, origin: '*' }])
    expect(t.timers[0]!.cleared).toBe(true)
    // A second ready (content that read its id) gets nothing
    expect(t.from(t.host('ready'))).toBe(false)
    expect(t.posted).toHaveLength(1)
  })

  it('calls onRendered once, and only after the render was sent', () => {
    const t = setup()
    t.session.start()
    expect(t.from(t.host('rendered'))).toBe(false)
    t.from(t.host('ready'))
    expect(t.from(t.host('rendered'))).toBe(true)
    expect(t.from(t.host('rendered'))).toBe(false)
    expect(t.rendered()).toBe(1)
  })

  it('ignores messages from another window, with another id or protocol, and before the frame is there', () => {
    const t = setup()
    t.session.start()
    expect(t.from(t.host('ready'), { postMessage() {} })).toBe(false)
    expect(t.from(t.host('ready'), null)).toBe(false)
    expect(t.from({ ...t.host('ready'), id: 'f'.repeat(32) })).toBe(false)
    expect(t.from({ ...t.host('ready'), type: 'other' })).toBe(false)
    expect(t.from({ type: FRAME_PROTOCOL, op: 'ready', id: 'short' })).toBe(false)
    expect(t.from(t.host('error', { code: 'nope' }))).toBe(false)
    t.remove()
    expect(t.from(t.host('ready'))).toBe(false)
    expect(t.posted).toEqual([])
  })

  it('no ready in time: unavailable once, and a late ready gets nothing', () => {
    const t = setup()
    t.session.start()
    t.timers[0]!.run()
    expect(t.problems).toEqual(['unavailable'])
    expect(t.from(t.host('ready'))).toBe(false)
    expect(t.posted).toEqual([])
    expect(t.session.problem).toBe('unavailable')
  })

  it('a document over the limit is never sent: too_large at once, no timer', () => {
    const t = setup({ html: 'x'.repeat(MAX_FRAME_HTML_LENGTH + 1) })
    t.session.start()
    expect(t.problems).toEqual(['too_large'])
    expect(t.timers).toEqual([])
    expect(t.from(t.host('ready'))).toBe(false)
    expect(t.posted).toEqual([])
  })

  it('the host\'s errors: too_large, and bad_message read as unavailable', () => {
    const a = setup()
    a.session.start()
    a.from(a.host('ready'))
    expect(a.from(a.host('error', { code: 'too_large' }))).toBe(true)
    expect(a.problems).toEqual(['too_large'])
    const b = setup()
    b.session.start()
    b.from(b.host('error', { code: 'bad_message' }))
    expect(b.problems).toEqual(['unavailable'])
    expect(b.timers[0]!.cleared).toBe(true)
  })

  it('after dispose nothing is sent and the timer is stopped', () => {
    const t = setup()
    t.session.start()
    t.session.dispose()
    expect(t.timers[0]!.cleared).toBe(true)
    expect(t.from(t.host('ready'))).toBe(false)
    expect(t.posted).toEqual([])
  })
})

describe('sandbox and scripts', () => {
  it('framesOriginSandbox', () => {
    expect(framesOriginSandbox('allow-same-origin  allow-forms allow-forms')).toBe('allow-scripts allow-forms')
  })

  it('content runs scripts only when the caller says so and its sandbox allows them', () => {
    expect(frameRunsScripts(true, 'allow-scripts allow-forms')).toBe(true)
    expect(frameRunsScripts(true, '')).toBe(false)
    expect(frameRunsScripts(true, 'allow-same-origin')).toBe(false)
    expect(frameRunsScripts(false, 'allow-scripts')).toBe(false)
  })
})

describe('protocol', () => {
  it('the size message the frame host sends is the scripted preview\'s', () => {
    expect(FRAME_SIZE_MESSAGE).toBe(HTML_PREVIEW_SIZE_MESSAGE)
  })

  it('readFrameHostMessage takes only host messages', () => {
    const id = '0123456789abcdef0123456789abcdef'
    expect(readFrameHostMessage({ type: FRAME_PROTOCOL, op: 'ready', id, extra: 1 })).toEqual({ type: FRAME_PROTOCOL, op: 'ready', id })
    expect(readFrameHostMessage({ type: FRAME_PROTOCOL, op: 'error', id, code: 'too_large' })).toEqual({ type: FRAME_PROTOCOL, op: 'error', id, code: 'too_large' })
    expect(readFrameHostMessage({ type: FRAME_PROTOCOL, op: 'render', id, html: '' })).toBeNull()
    expect(readFrameHostMessage({ type: FRAME_PROTOCOL, op: 'ready', id: id.toUpperCase() })).toBeNull()
    expect(readFrameHostMessage('ready')).toBeNull()
    expect(readFrameHostMessage(null)).toBeNull()
  })
})
