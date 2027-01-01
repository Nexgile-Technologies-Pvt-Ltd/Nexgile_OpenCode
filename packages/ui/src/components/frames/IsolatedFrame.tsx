/**
 * The frame every agent- and person-made document is drawn in (WEB-13): creations, pages, app
 * previews, HTML previews, HTML blocks in Markdown, SVG pictures and Office previews.
 *
 * - No host set (the desktop app): `<iframe srcDoc={html} sandbox={sandbox} …>`, exactly as each
 *   component rendered it before. The app window's own policy and the page's frame policy apply. Where the
 *   page's scripts run, `WITHOUT_CALLS_SCRIPT` goes first.
 * - A host set (the web app, `setIsolatedFrameHost({ framesOrigin })`): a frame of
 *   `<frames origin>/frame.html#id=<id>&app=<this page's origin>`, a separate site with no
 *   session, no API and no app code.
 *   The frame host there says `ready`; this component sends the document once (`frame-session.ts`,
 *   `nexgile-frame/v1`) and calls `onLoad` when the host says `rendered`. The sandbox keeps the
 *   caller's tokens but always has `allow-scripts` (the host must run) and never
 *   `allow-same-origin`; whether the content's scripts run is `scripts` (the host puts
 *   `script-src 'none'` first in a script-free document). A new document is a new frame, so a page
 *   that navigated its own frame away never receives the next one. The page's own bridges
 *   (capabilities, size reports, comments) post to the app window as before.
 *
 * In the web, a frame the frames origin never answers shows `web.frames.unavailable` after
 * `FRAME_READY_TIMEOUT_MS`, with Retry; a document over `MAX_FRAME_HTML_LENGTH` shows
 * `web.frames.tooLarge` and is never sent. The host's `onProblem` gets each (no content).
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { ArtifactTheme } from '@nexgile/shared/artifacts/design-tokens'
import { MAX_FRAME_HTML_LENGTH, newFrameId } from '@nexgile/shared/artifacts/frame-protocol'
import { ArtifactState } from '../artifacts/ArtifactState'
import { createFrameSession, frameRunsScripts, framesOriginSandbox, WITHOUT_CALLS_SCRIPT, type FrameProblem } from './frame-session'

export type { FrameProblem } from './frame-session'

export interface FrameProblemReport {
  problem: FrameProblem
  /** The component that drew the frame (its `component` prop), never the content. */
  component?: string
  /** The document's length in UTF-16 code units. */
  size: number
}

export interface IsolatedFrameHost {
  /** `https://frames.<domain>`, no path. */
  framesOrigin: string
  /**
   * This page's origin (`location.origin`). The frame's address names it (`&app=<origin>`), so the
   * frame host says `ready` only to it, not to each origin it allows (with several, Firefox and
   * WebKit log every message the browser drops for another origin as an error).
   */
  appOrigin?: string
  /** Each frame that never became ready, and each refused as too large. */
  onProblem?: (report: FrameProblemReport) => void
}

let frameHost: IsolatedFrameHost | null = null

/** Null (the default, the desktop): `srcdoc`. Set once at startup by the web host. */
const ORIGIN = /^https?:\/\/[^/\s"';]+$/

export function setIsolatedFrameHost(host: IsolatedFrameHost | null): void {
  if (!host || !ORIGIN.test(host.framesOrigin)) {
    frameHost = null
    return
  }
  if (host.appOrigin !== undefined && !ORIGIN.test(host.appOrigin)) {
    const { appOrigin: _notAnOrigin, ...rest } = host
    frameHost = rest
    return
  }
  frameHost = host
}

export function isolatedFrameHost(): IsolatedFrameHost | null {
  return frameHost
}

export interface IsolatedFrameProps
  extends Omit<React.IframeHTMLAttributes<HTMLIFrameElement>, 'src' | 'srcDoc' | 'sandbox' | 'onLoad'> {
  /** The document, already prepared (policy, shims, size report) as the component did before. */
  html: string
  /** As before, e.g. `htmlPreviewSandbox(allowScripts)`. */
  sandbox: string
  /** Whether the content may run scripts (in the web, only when the sandbox allows them too). */
  scripts: boolean
  /** A script-free page whose viewer grows the frame to it: the frame host reports its size (web). */
  measure?: boolean
  /** Desktop: the frame's load. Web: the frame host wrote the document. */
  onLoad?: () => void
  /** Web: the frame could not show the document. */
  onFrameProblem?: (problem: FrameProblem) => void
  /** The component's name, for the host's problem reports. */
  component?: string
  /** The theme of the error states (default: the app's). */
  stateTheme?: ArtifactTheme
}

/** The props that are this component's, never the iframe's. */
const OWN_PROPS = new Set(['scripts', 'measure', 'onFrameProblem', 'component', 'stateTheme'])

export const IsolatedFrame = React.forwardRef<HTMLIFrameElement, IsolatedFrameProps>(function IsolatedFrame(props, ref) {
  const { html, sandbox, scripts, measure = false, onLoad, onFrameProblem, component, stateTheme, ...rest } = props
  const host = frameHost
  const [attempt, setAttempt] = React.useState(0)
  const id = React.useMemo(() => (host ? newFrameId() : ''), [host, html, sandbox, scripts, measure, attempt])
  if (!host) {
    // The element as the caller wrote it, `html` back in `srcDoc`'s place: the same markup as before
    const attributes: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(props)) {
      if (key === 'html') attributes.srcDoc = frameRunsScripts(scripts, sandbox) ? WITHOUT_CALLS_SCRIPT + html : html
      else if (!OWN_PROPS.has(key)) attributes[key] = value
    }
    return <iframe ref={ref} {...attributes} />
  }
  return (
    <FramesOriginFrame
      key={id}
      id={id}
      host={host}
      html={html}
      sandbox={sandbox}
      scripts={scripts}
      measure={measure}
      onLoad={onLoad}
      onFrameProblem={onFrameProblem}
      component={component}
      stateTheme={stateTheme}
      forwardedRef={ref}
      onRetry={() => setAttempt(n => n + 1)}
      rest={rest}
    />
  )
})

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

interface FramesOriginFrameProps {
  id: string
  host: IsolatedFrameHost
  html: string
  sandbox: string
  scripts: boolean
  measure: boolean
  onLoad?: () => void
  onFrameProblem?: (problem: FrameProblem) => void
  component?: string
  stateTheme?: ArtifactTheme
  forwardedRef: React.ForwardedRef<HTMLIFrameElement>
  onRetry: () => void
  rest: Omit<React.IframeHTMLAttributes<HTMLIFrameElement>, 'src' | 'srcDoc' | 'sandbox' | 'onLoad'>
}

function FramesOriginFrame({ id, host, html, sandbox, scripts, measure, onLoad, onFrameProblem, component, stateTheme, forwardedRef, onRetry, rest }: FramesOriginFrameProps) {
  const frame = React.useRef<HTMLIFrameElement | null>(null)
  const [problem, setProblem] = React.useState<FrameProblem | null>(() => (html.length > MAX_FRAME_HTML_LENGTH ? 'too_large' : null))
  const callbacks = React.useRef({ onLoad, onFrameProblem })
  callbacks.current = { onLoad, onFrameProblem }

  const setRef = React.useCallback((node: HTMLIFrameElement | null) => {
    frame.current = node
    if (typeof forwardedRef === 'function') forwardedRef(node)
    else if (forwardedRef) forwardedRef.current = node
  }, [forwardedRef])

  useIsomorphicLayoutEffect(() => {
    const session = createFrameSession({
      id,
      html,
      scripts: frameRunsScripts(scripts, sandbox),
      measure,
      frameWindow: () => frame.current?.contentWindow ?? null,
      onRendered: () => callbacks.current.onLoad?.(),
      onProblem: found => {
        setProblem(found)
        callbacks.current.onFrameProblem?.(found)
        try { host.onProblem?.({ problem: found, component, size: html.length }) } catch { /* reporting never breaks the view */ }
      },
    })
    const listener = (event: MessageEvent) => { session.onMessage(event) }
    window.addEventListener('message', listener)
    session.start()
    return () => {
      window.removeEventListener('message', listener)
      session.dispose()
    }
    // One session per frame: everything it sends is fixed by the id (a new document is a new id)
  }, [id])

  if (problem) {
    return (
      <FrameProblemState
        problem={problem}
        theme={stateTheme}
        size={html.length}
        className={rest.className}
        style={rest.style}
        hidden={rest.hidden}
        ariaHidden={rest['aria-hidden']}
        onRetry={problem === 'unavailable' ? onRetry : undefined}
      />
    )
  }
  return (
    <iframe
      ref={setRef}
      {...rest}
      src={`${host.framesOrigin}/frame.html#id=${id}${host.appOrigin ? `&app=${encodeURIComponent(host.appOrigin)}` : ''}`}
      sandbox={framesOriginSandbox(sandbox)}
      referrerPolicy="no-referrer"
      data-frame-id={id}
    />
  )
}

const RETRY_STYLE: React.CSSProperties = {
  font: 'inherit',
  padding: '6px 14px',
  borderRadius: 'var(--art-radius-md)',
  border: '1px solid var(--art-rule)',
  background: 'var(--art-well)',
  color: 'var(--art-ink)',
  cursor: 'pointer',
}

function appTheme(): ArtifactTheme {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function FrameProblemState({ problem, theme, size, className, style, hidden, ariaHidden, onRetry }: {
  problem: FrameProblem
  theme?: ArtifactTheme
  size: number
  className?: string
  style?: React.CSSProperties
  hidden?: boolean
  ariaHidden?: React.AriaAttributes['aria-hidden']
  onRetry?: () => void
}) {
  const { t } = useTranslation()
  // The frame's own size is kept (a fixed height, a hidden tab), but never a transparent or scaled one
  const kept = style ? { height: style.height, minHeight: style.minHeight, width: style.width, display: style.display } : undefined
  return (
    <div className={className} style={{ ...kept, overflow: 'auto' }} hidden={hidden} aria-hidden={ariaHidden} data-frame-problem={problem}>
      {problem === 'too_large' ? (
        <ArtifactState kind="too-large" theme={theme ?? appTheme()} description={t('web.frames.tooLarge')} size={size} />
      ) : (
        <ArtifactState
          kind="invalid"
          theme={theme ?? appTheme()}
          title={t('web.frames.unavailableTitle')}
          description={t('web.frames.unavailable')}
          actions={onRetry ? <button type="button" style={RETRY_STYLE} onClick={onRetry}>{t('web.shell.retry')}</button> : undefined}
        />
      )}
    </div>
  )
}
