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
 * A page that declares capabilities (ART-45) gets the bridge's one script first in its head
 * (`injectCapabilityShim`), outside a card, and `useArtifactCapabilityHost` answers its
 * `window.nexgile` calls; a question at first use shows above the page.
 *
 * Either way the frame gets the ART-12 theme signal: `data-theme`, `color-scheme`, the paper, and
 * the main process answers its `prefers-color-scheme` with the viewer's theme
 * (`setArtifactFrameTheme`), so a page written to the contract switches without a reload.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ArtifactState, ensureArtifactFonts, ensureArtifactTheme } from '@nexgile/ui/artifacts'
import type { ArtifactRendererProps } from '@nexgile/ui/artifacts/registry'
import type { LoadedPage, PageDataSnapshot, PageRenderLease } from '@nexgile/shared/pages/types'
import { PageFrame } from '@/components/pages/PageFrame'
import { declaredCapabilities, injectCapabilityShim } from '@nexgile/shared/artifacts/capabilities'
import { ArtifactCapabilityQuestion, useArtifactCapabilityHost } from './artifact-capability-host'

const FRAME_CLASS = 'block h-full w-full border-0'

/** The page record of an html artifact (same id as its slug), kept current by `pages:changed`. */
function useArtifactPage(workspaceId: string, id: string): { page: LoadedPage | null; loaded: boolean } {
  const [state, setState] = React.useState<{ id: string; page: LoadedPage | null; loaded: boolean }>({ id, page: null, loaded: false })
  React.useEffect(() => {
    if (!workspaceId) return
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
  }, [workspaceId, id])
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
          void window.electronAPI.releasePageLease(workspaceId, result.lease.leaseId)
          return
        }
        held = result.lease.leaseId
        setState(result)
      })
      .catch(() => { if (!stale) setState('failed') })
    return () => {
      stale = true
      if (held) void window.electronAPI.releasePageLease(workspaceId, held)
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

export function HtmlArtifactRenderer({ workspaceId, artifact, version, content, theme, surface, isLatest }: ArtifactRendererProps) {
  const { t } = useTranslation()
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

  const { page, loaded } = useArtifactPage(workspaceId, artifact.id)
  const live = isLatest && !!page?.config.contentDigest
  const lease = usePageLease(workspaceId, live ? page : null)
  const snapshot = usePageSnapshot(workspaceId, live ? page : null)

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
  const leaseContent = lease && lease !== 'failed' ? lease.content : null
  const liveDoc = React.useMemo(() => (leaseContent === null ? null : injectCapabilityShim(leaseContent, declared)), [leaseContent, declared])
  const staticDoc = React.useMemo(() => injectCapabilityShim(content, declared), [content, declared])

  const frameBox = (children: React.ReactNode, mode: 'live' | 'static') => (
    <div className="flex h-full min-h-[480px] w-full flex-col" data-artifact-html="" data-art-theme={theme} data-mode={mode} data-theme={theme} data-capabilities={declared.join(' ') || undefined}>
      {host.question && <ArtifactCapabilityQuestion name={artifact.name} capability={host.question} onAnswer={host.answer} />}
      <div ref={frameBoxRef} className="min-h-0 flex-1">
        {children}
      </div>
    </div>
  )

  if (!loaded) return <ArtifactState kind="loading" theme={theme} />

  if (live) {
    if (lease === 'failed') return <ArtifactState kind="invalid" theme={theme} error={t('artifacts.html.leaseFailed')} source={content} />
    if (!lease || !snapshot.loaded) return <ArtifactState kind="loading" theme={theme} />
    return frameBox(
      <PageFrame
        key={lease.lease.leaseId}
        workspaceId={workspaceId}
        page={page!}
        lease={lease.lease}
        content={liveDoc ?? lease.content}
        snapshot={snapshot.data}
        theme={theme}
        className={FRAME_CLASS}
      />,
      'live',
    )
  }

  // An older version, or an html artifact that is not a page: shown, with no bridge to act through
  return frameBox(
    <iframe
      title={t('artifacts.html.frame', { name: artifact.name })}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      srcDoc={staticDoc}
      className={FRAME_CLASS}
      data-theme={theme}
      data-art-theme={theme}
      style={{ colorScheme: theme, background: 'var(--art-paper)' }}
    />,
    'static',
  )
}
