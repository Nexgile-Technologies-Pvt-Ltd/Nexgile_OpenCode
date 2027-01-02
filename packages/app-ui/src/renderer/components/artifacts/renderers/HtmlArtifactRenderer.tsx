/**
 * An `html` artifact (ART-18, #251): the page in the Pages frame, unchanged in security.
 *
 * - The latest version of an html artifact that is a page (every page became one in ART-10, and
 *   the page tools make them) draws in `PageFrame`: an opaque-origin sandbox (never
 *   `allow-same-origin`), the exact content its render lease is bound to, grants, and the live data
 *   bridge, so `write_artifact_data` shows while it is open.
 * - An older version, or an html artifact with no page record, draws the version's own content in
 *   the same kind of sandbox (scripts, no same origin), with no bridge: it can show, never act.
 *
 * Neither frame reaches the network (ART-60): `PageFrame` and the frame below put the no-network
 * policy (`withArtifactFramePolicy`) first in the document, since a srcdoc frame otherwise inherits
 * the app window's policy, which allows https: images and https:/wss: connections.
 *
 * A page that declares capabilities (ART-45) gets the bridge's one script first in its head
 * (`injectCapabilityShim`), outside a card, and `useArtifactCapabilityHost` answers its
 * `window.nexgile` calls; a question at first use shows above the page.
 *
 * Either way the frame gets the ART-12 theme signal: `data-theme`, `color-scheme`, the paper, and
 * the main process answers its `prefers-color-scheme` with the viewer's theme
 * (`setArtifactFrameTheme`), so a page written to the contract switches without a reload. A page
 * whose script draws in the theme it finds at load (the kit's Mermaid, a chart) is drawn again in a
 * new frame, as for a new version (`frame-theme.ts`).
 *
 * What the person typed into the page's form survives a new version (ART-39): the frame on screen
 * stays until the next one is ready, the main process reads its changed fields (by the frame's
 * name, nothing injected into the page), and puts them back into the new frame once it loads. A
 * field the new version no longer has, or one with neither id nor name, is named in a warning.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ArtifactState, ensureArtifactFonts, ensureArtifactTheme } from '@nexgile/ui/artifacts'
import { IsolatedFrame } from '@nexgile/ui/frames'
import type { ArtifactRendererProps } from '@nexgile/ui/artifacts/registry'
import type { LoadedPage, PageDataSnapshot, PageRenderLease } from '@nexgile/shared/pages/types'
import { toast } from 'sonner'
import { isEmptyFormState, type FormState } from '@nexgile/shared/artifacts/form-state'
import { PageFrame } from '@/components/pages/PageFrame'
import { declaredCapabilities, injectCapabilityShim } from '@nexgile/shared/artifacts/capabilities'
import { withArtifactFramePolicy } from '@nexgile/shared/artifacts/frame-policy'
import { themedFrameKey } from '@nexgile/shared/artifacts/frame-theme'
import { useArtifactViewActions } from '../artifact-view-context'
import { ArtifactCapabilityQuestion, useArtifactCapabilityHost } from './artifact-capability-host'

/**
 * The frame fills its box by position, not by `h-full`: in a card the box's height comes from a `min-height` alone, which
 * gives a percentage nothing to count from, and the frame stayed at a browser's own 150 px.
 */
const FRAME_CLASS = 'absolute inset-0 block h-full w-full border-0'

/**
 * The page record of an html artifact (same id as its slug), kept current by `pages:changed`. Off
 * (`enabled: false`, an app's built page, ART-68) there is none to read: the page is drawn static.
 */
function useArtifactPage(workspaceId: string, id: string, enabled = true): { page: LoadedPage | null; loaded: boolean } {
  const [state, setState] = React.useState<{ id: string; page: LoadedPage | null; loaded: boolean }>({ id, page: null, loaded: false })
  React.useEffect(() => {
    if (!workspaceId || !enabled) return
    let stale = false
    window.electronAPI
      .getPage(workspaceId, id)
      .then(page => { if (!stale) setState({ id, page, loaded: true }) })
      .catch(() => { if (!stale) setState({ id, page: null, loaded: true }) })
    const off = window.electronAPI.onPagesChanged?.((changedWorkspace, list) => {
      if (stale || changedWorkspace !== workspaceId) return
      setState({ id, page: list.find(page => page.config.slug === id) ?? null, loaded: true })
    })
    return () => {
      stale = true
      off?.()
    }
  }, [workspaceId, id, enabled])
  if (!enabled) return { page: null, loaded: true }
  return state.id === id ? state : { page: null, loaded: false }
}

/** A render lease for the page's current content, released when the content or the view goes. */
function usePageLease(workspaceId: string, page: LoadedPage | null): { lease: PageRenderLease; content: string } | null | 'failed' {
  const slug = page?.config.slug
  const digest = page?.config.contentDigest
  const [state, setState] = React.useState<{ lease: PageRenderLease; content: string } | null | 'failed'>(null)
  React.useEffect(() => {
    if (!workspaceId || !slug || !digest) return
    let stale = false
    let held: string | null = null
    setState(null)
    window.electronAPI
      .createPageLease(workspaceId, slug)
      .then(result => {
        if (stale) {
          void window.electronAPI.releasePageLease(workspaceId, result.lease.leaseId).catch(() => { /* it runs out by itself */ })
          return
        }
        held = result.lease.leaseId
        setState(result)
      })
      .catch(() => { if (!stale) setState('failed') })
    return () => {
      stale = true
      if (held) void window.electronAPI.releasePageLease(workspaceId, held).catch(() => { /* it runs out by itself */ })
    }
  }, [workspaceId, slug, digest])
  return state
}

/** The page's data snapshot, read again whenever a write or a refresh stamps page.json. */
function usePageSnapshot(workspaceId: string, page: LoadedPage | null): { data: PageDataSnapshot | null; loaded: boolean } {
  const slug = page?.config.slug
  const stamp = `${page?.config.lastRefresh?.at ?? 0}:${page?.config.updatedAt ?? 0}`
  const [state, setState] = React.useState<{ key: string; data: PageDataSnapshot | null } | null>(null)
  React.useEffect(() => {
    if (!workspaceId || !slug) return
    let stale = false
    window.electronAPI
      .getPageData(workspaceId, slug)
      .then(data => { if (!stale) setState({ key: `${slug}`, data }) })
      .catch(() => { if (!stale) setState({ key: `${slug}`, data: null }) })
    return () => { stale = true }
  }, [workspaceId, slug, stamp])
  return state && state.key === slug ? { data: state.data, loaded: true } : { data: null, loaded: false }
}

/** Must match the main process's ARTIFACT_FRAME_NAME_PREFIX: only such frames are reached. */
const FRAME_NAME_PREFIX = 'nexgile-artifact-'

function newFrameName(): string {
  return `${FRAME_NAME_PREFIX}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
}

interface ShownFrame<T> {
  key: string
  value: T
  /** The iframe's name */
  name: string
}

/**
 * The frame on screen for `key` (a lease or a content, and the theme for a page that draws in one), swapped for the next one only once it is
 * ready, after reading what the person typed into the old one; `onLoad` puts it back into the new
 * frame. Off (`keep: false`), frames are swapped at once and nothing is read.
 */
export function useFrameKeepingFormState<T>(key: string | null, value: T | null, keep: boolean): { shown: ShownFrame<T> | null; onLoad: (name: string) => void } {
  const { t } = useTranslation()
  const [shown, setShown] = React.useState<ShownFrame<T> | null>(null)
  const shownRef = React.useRef(shown)
  shownRef.current = shown
  const pending = React.useRef(new Map<string, FormState>())

  React.useEffect(() => {
    if (key === null || value === null) return
    const before = shownRef.current
    if (before?.key === key) {
      if (before.value !== value) setShown({ ...before, value })
      return
    }
    const next: ShownFrame<T> = { key, value, name: newFrameName() }
    if (!before || !keep) {
      setShown(next)
      return
    }
    let stale = false
    void (async () => {
      const state = await window.electronAPI.collectArtifactFrameFormState?.(before.name).catch(() => null)
      if (stale) return
      if (state && !isEmptyFormState(state)) pending.current.set(next.name, state)
      setShown(next)
    })()
    return () => { stale = true }
  }, [key, value, keep])

  const onLoad = React.useCallback((name: string) => {
    const state = pending.current.get(name)
    if (!state) return
    pending.current.delete(name)
    void window.electronAPI.restoreArtifactFrameFormState?.(name, state).then(result => {
      if (!result) return
      const lost = result.missing.length + result.unkeyed
      if (lost > 0) toast.warning(t('artifacts.html.formStateLost', { count: lost }), { description: t('artifacts.html.formStateLostDescription') })
    }).catch(() => {})
  }, [t])

  return { shown, onLoad }
}

export interface HtmlArtifactRendererProps extends ArtifactRendererProps {
  /**
   * Whether the artifact may have a page record (an html artifact; the default). An app (ART-68)
   * has none: its built page is drawn in the static frame, with the same sandbox, theme signal,
   * capability bridge and form-state keeping.
   */
  pageRecord?: boolean
}

export function HtmlArtifactRenderer({ workspaceId, artifact, version, content, theme, surface, isLatest, pageRecord = true }: HtmlArtifactRendererProps) {
  const { t } = useTranslation()
  const pointing = useArtifactViewActions()?.pointing
  React.useEffect(() => {
    ensureArtifactTheme()
    ensureArtifactFonts()
  }, [])
  // The frame runs in a process of its own: the main process answers its prefers-color-scheme
  React.useEffect(() => {
    if (surface === 'card') return
    void window.electronAPI.setArtifactFrameTheme?.(theme)?.catch(() => {})
  }, [theme, surface])
  React.useEffect(() => () => {
    if (surface !== 'card') void window.electronAPI.setArtifactFrameTheme?.(null)?.catch(() => {})
  }, [surface])

  const { page, loaded } = useArtifactPage(workspaceId, artifact.id, pageRecord)
  const live = isLatest && !!page?.config.contentDigest
  const lease = usePageLease(workspaceId, live ? page : null)
  const snapshot = usePageSnapshot(workspaceId, live ? page : null)
  const keep = surface !== 'card'
  const liveLease = live && lease && lease !== 'failed' && snapshot.loaded ? lease : null
  const liveKey = React.useMemo(() => (liveLease ? themedFrameKey(liveLease.lease.leaseId, liveLease.content, theme) : null), [liveLease, theme])
  const liveFrame = useFrameKeepingFormState(liveKey, liveLease, keep && live)
  // A content's own text is its key: the same text keeps its frame
  const staticContentKey = !live && loaded ? content : null
  const staticKey = React.useMemo(() => (staticContentKey === null ? null : themedFrameKey(staticContentKey, staticContentKey, theme)), [staticContentKey, theme])
  const staticFrame = useFrameKeepingFormState(staticKey, staticContentKey, keep && !live)

  // ART-45: capabilities the shown version declares; the bridge is never drawn on a card
  const bridged = surface !== 'card'
  const declared = React.useMemo(
    () => (bridged ? declaredCapabilities({ type: artifact.type, capabilities: artifact.capabilities }, content) : []),
    [bridged, artifact.type, artifact.capabilities, content],
  )
  const frameBoxRef = React.useRef<HTMLDivElement>(null)
  const host = useArtifactCapabilityHost({
    frameBoxRef,
    workspaceId,
    artifactId: artifact.id,
    version: version.n,
    isLatest,
    declared,
    enabled: bridged,
  })
  // The page with the viewer's script first in its head, for the frame on screen
  const liveContent = liveFrame.shown ? liveFrame.shown.value.content : null
  const liveDoc = React.useMemo(() => (liveContent === null ? null : injectCapabilityShim(liveContent, declared)), [liveContent, declared])
  const staticContent = staticFrame.shown ? staticFrame.shown.value : null
  // An older version or a card: the policy goes in here (a live page's goes in in PageFrame)
  const staticDoc = React.useMemo(() => (staticContent === null ? null : withArtifactFramePolicy(injectCapabilityShim(staticContent, declared))), [staticContent, declared])

  const frameBox = (children: React.ReactNode, mode: 'live' | 'static') => (
    <div className="flex h-full min-h-[480px] w-full flex-col" data-artifact-html="" data-art-theme={theme} data-mode={mode} data-theme={theme} data-capabilities={declared.join(' ') || undefined}>
      {host.question && <ArtifactCapabilityQuestion name={artifact.name} capability={host.question} onAnswer={host.answer} />}
      <div ref={frameBoxRef} className="relative min-h-0 flex-1">
        {children}
      </div>
    </div>
  )

  if (!loaded) return <ArtifactState kind="loading" theme={theme} />

  if (live) {
    if (lease === 'failed') return <ArtifactState kind="invalid" theme={theme} error={t('artifacts.html.leaseFailed')} source={content} />
    if (!liveFrame.shown) return <ArtifactState kind="loading" theme={theme} />
    const { name, value } = liveFrame.shown
    return frameBox(
      <PageFrame
        key={name}
        workspaceId={workspaceId}
        page={page!}
        lease={value.lease}
        content={liveDoc ?? value.content}
        snapshot={snapshot.data}
        theme={theme}
        className={FRAME_CLASS}
        frameName={name}
        onFrameLoad={() => liveFrame.onLoad(name)}
        pointing={pointing}
      />,
      'live',
    )
  }

  // An older version, or an html artifact that is not a page: shown, with no bridge to act through
  if (!staticFrame.shown) return <ArtifactState kind="loading" theme={theme} />
  const staticName = staticFrame.shown.name
  return frameBox(
    <IsolatedFrame
      key={staticName}
      name={staticName}
      title={t('artifacts.html.frame', { name: artifact.name })}
      sandbox="allow-scripts allow-forms"
      scripts
      component="HtmlArtifactRenderer"
      stateTheme={theme}
      referrerPolicy="no-referrer"
      html={staticDoc ?? withArtifactFramePolicy(staticFrame.shown.value)}
      onLoad={() => staticFrame.onLoad(staticName)}
      className={FRAME_CLASS}
      data-theme={theme}
      data-art-theme={theme}
      style={{ colorScheme: theme, background: 'var(--art-paper)' }}
    />,
    'static',
  )
}
