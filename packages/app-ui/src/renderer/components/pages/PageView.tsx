import * as React from 'react'
import { AlertTriangle, ArrowLeft, Check, ExternalLink, FileCode, FileText, FolderKanban, FolderOpen, KeyRound, Moon, MoreHorizontal, Pencil, RefreshCw, Sparkles, Sun, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { useAppShellContext } from '@/context/AppShellContext'
import { useArtifactsPolicy } from '@/hooks/useArtifactsPolicy'
import { useNavigation } from '@/contexts/NavigationContext'
import { navigateFromHere, routes } from '@/lib/navigate'
import { showFileLabel } from '@/lib/file-place'
import { pagesAtom } from '@/atoms/pages'
import { LoadingIndicator, Spinner } from '@nexgile/ui'
import { focusSoon } from '@nexgile/ui/focus-soon'
import {
  ArtifactState,
  ensureArtifactFonts,
  ensureArtifactTheme,
  otherArtifactTheme,
  resolveArtifactTheme,
} from '@nexgile/ui/artifacts'
import type { ArtifactTheme } from '@nexgile/shared/artifacts/design-tokens'
import { themedFrameKey } from '@nexgile/shared/artifacts/frame-theme'
import { isPersonNameFit } from '@nexgile/shared/artifacts/name-words'
import { ARTIFACT_LIMITS } from '@nexgile/core'
import { useTheme } from '@/context/ThemeContext'
import { Info_Alert } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { PanelHeaderRow } from '@/components/app-shell/PanelHeaderRow'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuSub,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
  StyledDropdownMenuSubContent,
  StyledDropdownMenuSubTrigger,
} from '@/components/ui/styled-dropdown'
import { useProjects } from '@/hooks/useProjects'
import { hostShowsSavedFiles, useHostCapabilities } from '@/host'
import type { LoadedPage, PageDataSnapshot, PageRenderLease } from '@nexgile/shared/pages/types'
import { PageFrame } from './PageFrame'
import { PageFreshness, PageKindBadge } from './page-visuals'
import { DeletePageDialog } from './DeletePageDialog'
import { PageGrantsDialog } from './PageGrantsDialog'
import { PageSourceAuthBanner } from './PageSourceAuthBanner'
import { isClaudeAccountConnection } from '@config/llm-connections'
import claudeIcon from '@/assets/provider-icons/claude.svg'

/** The most a page view renders: an artifact version's own limit (ART-07). Larger shows the too-large state. */
export const PAGE_VIEW_MAX_BYTES = ARTIFACT_LIMITS.maxVersionBytes

function contentBytes(content: string): number {
  return new TextEncoder().encode(content).length
}

interface PageViewProps {
  pageSlug: string
}

interface LeaseState {
  lease: PageRenderLease
  content: string
}

/**
 * One page, rendered embedded in the main content area.
 *
 * Owns the render-lease lifecycle: a lease is created per (page, content
 * digest) and released on unmount or when the digest changes — a content
 * change (agent edit, refresh script rewriting index.html) re-leases and
 * remounts the frame with the new exact content. The data snapshot is
 * re-read whenever page.json is stamped (refresh completion), which for
 * live pages flows into the frame as a replacement snapshot.
 */
export function PageView({ pageSlug }: PageViewProps) {
  const { activeWorkspaceId, onOpenFile, enabledSources, llmConnections } = useAppShellContext()
  const { t } = useTranslation()
  // PDF export prints in the desktop app; the web app adds it with WEB-09
  const canSavePdf = useHostCapabilities().isMethodAvailable('savePdfFile')
  const { navigate } = useNavigation()
  const pages = useAtomValue(pagesAtom)

  // Prefer the live atom copy; fall back to a direct fetch for deep links
  // that land before the initial pages load.
  const pageFromAtom = React.useMemo(
    () => pages.find(p => p.config.slug === pageSlug) ?? null,
    [pages, pageSlug],
  )
  const [fallback, setFallback] = React.useState<{ slug: string; page: LoadedPage | null } | null>(null)
  const page = pageFromAtom ?? (fallback?.slug === pageSlug ? fallback.page : null)
  const fallbackResolved = fallback?.slug === pageSlug

  React.useEffect(() => {
    if (pageFromAtom || !activeWorkspaceId) return
    let stale = false
    window.electronAPI
      .getPage(activeWorkspaceId, pageSlug)
      .then(loaded => { if (!stale) setFallback({ slug: pageSlug, page: loaded }) })
      .catch(() => { if (!stale) setFallback({ slug: pageSlug, page: null }) })
    return () => { stale = true }
  }, [activeWorkspaceId, pageSlug, pageFromAtom])

  // ------------------------------------------------------------------
  // Render lease (keyed by content digest; released on cleanup)
  // ------------------------------------------------------------------
  // ------------------------------------------------------------------
  // Theme (ART-12): the page follows the app's light/dark unless this view picked one
  // ------------------------------------------------------------------
  const { isDark } = useTheme()
  const [themeOverride, setThemeOverride] = React.useState<{ slug: string; theme: ArtifactTheme } | null>(null)
  const frameTheme = resolveArtifactTheme(isDark, themeOverride?.slug === pageSlug ? themeOverride.theme : null)
  React.useEffect(() => {
    ensureArtifactTheme()
    ensureArtifactFonts()
  }, [])
  // Sandboxed frames run in a process of their own: the main process sets what they answer to
  // prefers-color-scheme, so pages switch with the app (or this view's toggle) without a reload. A page
  // whose script draws in the theme it finds at load is drawn again (`frameKey` below)
  React.useEffect(() => {
    void window.electronAPI.setArtifactFrameTheme?.(frameTheme)?.catch(() => {})
  }, [frameTheme])
  React.useEffect(() => () => {
    void window.electronAPI.setArtifactFrameTheme?.(null)?.catch(() => {})
  }, [])

  const contentDigest = page?.config.contentDigest
  const hasContent = Boolean(contentDigest)
  const pageLoaded = Boolean(page)
  const [leaseState, setLeaseState] = React.useState<LeaseState | null>(null)
  const [leaseError, setLeaseError] = React.useState<string | null>(null)
  const [leaseRetry, setLeaseRetry] = React.useState(0)
  const leaseBytes = React.useMemo(() => (leaseState ? contentBytes(leaseState.content) : 0), [leaseState])
  const frameKey = React.useMemo(() => leaseState && themedFrameKey(leaseState.lease.leaseId, leaseState.content, frameTheme), [leaseState, frameTheme])

  React.useEffect(() => {
    if (!activeWorkspaceId || !pageLoaded || !hasContent) return
    let stale = false
    let heldLeaseId: string | null = null
    setLeaseState(null)
    setLeaseError(null)

    window.electronAPI
      .createPageLease(activeWorkspaceId, pageSlug)
      .then(result => {
        if (stale) {
          void window.electronAPI.releasePageLease(activeWorkspaceId, result.lease.leaseId).catch(() => { /* it runs out by itself */ })
          return
        }
        heldLeaseId = result.lease.leaseId
        setLeaseState(result)
      })
      .catch(err => {
        if (!stale) setLeaseError(err instanceof Error ? err.message : String(err))
      })

    return () => {
      stale = true
      if (heldLeaseId) void window.electronAPI.releasePageLease(activeWorkspaceId, heldLeaseId).catch(() => { /* it runs out by itself */ })
    }
  }, [activeWorkspaceId, pageSlug, contentDigest, hasContent, pageLoaded, leaseRetry])

  // ------------------------------------------------------------------
  // Data snapshot (re-read when a refresh stamps page.json)
  // ------------------------------------------------------------------
  const refreshStamp = page?.config.lastRefresh?.at ?? 0
  const updatedStamp = page?.config.updatedAt ?? 0
  const [snapshotState, setSnapshotState] = React.useState<{
    slug: string
    loaded: boolean
    data: PageDataSnapshot | null
  }>({ slug: pageSlug, loaded: false, data: null })

  React.useEffect(() => {
    if (!activeWorkspaceId || !pageLoaded) return
    let stale = false
    window.electronAPI
      .getPageData(activeWorkspaceId, pageSlug)
      .then(data => { if (!stale) setSnapshotState({ slug: pageSlug, loaded: true, data }) })
      .catch(() => { if (!stale) setSnapshotState({ slug: pageSlug, loaded: true, data: null }) })
    return () => { stale = true }
  }, [activeWorkspaceId, pageSlug, pageLoaded, refreshStamp, updatedStamp])

  const snapshotReady = snapshotState.slug === pageSlug && snapshotState.loaded

  // ------------------------------------------------------------------
  // Actions
  // ------------------------------------------------------------------
  const [confirmingDelete, setConfirmingDelete] = React.useState(false)
  const [grantsOpen, setGrantsOpen] = React.useState(false)
  const { projects } = useProjects(activeWorkspaceId)
  // Claude artifacts need a claude.ai account; the server picks the connection by the same rule.
  // Desktop only: in the Web UI the server's Claude account would publish, not the viewer's.
  // ART-37: and the organisation (artifacts.publishToClaude) lets pages be published
  const { publishToClaude } = useArtifactsPolicy()
  const canPublishClaudeArtifact = React.useMemo(
    () => publishToClaude && llmConnections.some(isClaudeAccountConnection),
    [llmConnections, publishToClaude],
  )
  const [publishingArtifact, setPublishingArtifact] = React.useState(false)

  // Export to a local file (issue #4): the page with its current data, as offline HTML or a PDF
  const [exporting, setExporting] = React.useState(false)
  const exportPage = React.useCallback(async (format: 'html' | 'pdf'): Promise<void> => {
    if (!activeWorkspaceId || !page || exporting) return
    setExporting(true)
    try {
      const { html, fileName } = await window.electronAPI.exportPageHtml(activeWorkspaceId, page.config.slug)
      const saved = format === 'html'
        ? await window.electronAPI.saveTextFile({
            defaultFileName: fileName,
            content: html,
            title: t('pages.export.htmlTitle'),
            filters: [{ name: 'HTML', extensions: ['html'] }],
          })
        : await window.electronAPI.savePdfFile({
            defaultFileName: fileName.replace(/\.html$/, '.pdf'),
            html,
            title: t('pages.export.pdfTitle'),
          })
      if (!saved) return
      toast.success(t('pages.export.done'), {
        description: saved.filePath,
        action: hostShowsSavedFiles() ? {
          label: showFileLabel(t),
          onClick: () => { void window.electronAPI.showInFolder(saved.filePath) },
        } : undefined,
      })
    } catch (error) {
      toast.error(t('toast.exportFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setExporting(false)
    }
  }, [activeWorkspaceId, page, exporting, t])

  // Inline rename: null = display mode, string = the draft being edited.
  const [nameDraft, setNameDraft] = React.useState<string | null>(null)
  const nameField = React.useRef<HTMLInputElement>(null)
  // The field is there while the menu still holds the focus: it gets the keyboard as soon as the menu lets go
  const renameFromMenu = () => {
    if (!page) return
    setNameDraft(page.config.name)
    focusSoon(() => nameField.current)
  }

  const commitRename = React.useCallback(async () => {
    const next = (nameDraft ?? '').trim()
    setNameDraft(null)
    if (!activeWorkspaceId || !page || !next || next === page.config.name) return
    if (!isPersonNameFit(next)) {
      toast.error(t('artifacts.viewer.renameFailed'), { description: t('artifacts.viewer.renameRule') })
      return
    }
    try {
      await window.electronAPI.updatePage(activeWorkspaceId, page.config.slug, { name: next })
    } catch (err) {
      toast.error(t('toast.pageUpdateFailed'), {
        description: err instanceof Error ? err.message : String(err),
      })
    }
  }, [nameDraft, activeWorkspaceId, page, t])

  const moveToProject = React.useCallback(async (projectId: string | null) => {
    if (!activeWorkspaceId || !page) return
    if ((page.config.projectId ?? null) === projectId) return
    try {
      // Explicit null clears the binding (updatePage normalizes null → absent).
      await window.electronAPI.updatePage(activeWorkspaceId, page.config.slug, { projectId })
    } catch (err) {
      toast.error(t('toast.pageUpdateFailed'), {
        description: err instanceof Error ? err.message : String(err),
      })
    }
  }, [activeWorkspaceId, page, t])

  const handleDesignWithAgent = React.useCallback(() => {
    if (!page) return
    navigate(routes.action.newSession({
      input: t('pages.designWithAgentPrompt', { name: page.config.name, slug: page.config.slug }),
    }))
  }, [page, navigate, t])

  const handleBack = React.useCallback(() => navigate(routes.view.artifacts()), [navigate])

  const openClaudeArtifact = React.useCallback((url: string) => {
    void window.electronAPI.openUrl(url)
  }, [])

  // One click: publish (first time) or update the same artifact in place, with the
  // Claude account connection chats use. A rejected credential offers Reconnect.
  const handlePublishClaudeArtifact = React.useCallback(async (): Promise<void> => {
    if (!activeWorkspaceId || !page || publishingArtifact) return
    setPublishingArtifact(true)
    try {
      const updated = await window.electronAPI.publishPageAsClaudeArtifact(activeWorkspaceId, page.config.slug)
      const url = updated.claudeArtifact?.url
      toast.success(t('toast.pageClaudeArtifactPublished'), {
        description: url,
        ...(url ? { action: { label: t('common.open'), onClick: () => openClaudeArtifact(url) } } : {}),
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      toast.error(t('toast.pageClaudeArtifactFailed'), {
        description: message.replace(/^(Error: )?[A-Z_]+: /, ''),
        ...(message.includes('ARTIFACT_AUTH_REQUIRED')
          ? { action: { label: t('common.reconnect'), onClick: () => navigate(routes.view.settings('ai')) } }
          : {}),
      })
    } finally {
      setPublishingArtifact(false)
    }
  }, [activeWorkspaceId, page, publishingArtifact, t, openClaudeArtifact, navigate])

  const handleOpenFolder = React.useCallback(() => {
    if (page) onOpenFile(page.folderPath)
  }, [page, onOpenFile])

  const handleRefreshPreview = React.useCallback(() => {
    if (!activeWorkspaceId || !page) return
    void window.electronAPI
      .regeneratePageThumbnail(activeWorkspaceId, page.config.slug)
      .then((queued) => {
        if (queued) toast.success(t('toast.pagePreviewQueued'))
        else toast.error(t('toast.pagePreviewFailed'))
      })
      .catch(() => toast.error(t('toast.pagePreviewFailed')))
  }, [activeWorkspaceId, page, t])

  const handleConfirmDelete = React.useCallback(async () => {
    if (!activeWorkspaceId || !page) return
    setConfirmingDelete(false)
    const goFromHere = navigateFromHere()
    try {
      const result = await window.electronAPI.deletePage(activeWorkspaceId, page.config.slug)
      if (result?.publicCopyMayRemain) {
        toast.warning(t('toast.pageDeleted', { name: page.config.name }), {
          description: t('toast.pagePublicCopyMayRemain'),
        })
      } else {
        toast.success(t('toast.pageDeleted', { name: page.config.name }))
      }
      goFromHere(routes.view.artifacts())
    } catch (err) {
      toast.error(t('toast.pageDeleteFailed'), {
        description: err instanceof Error ? err.message : String(err),
      })
    }
  }, [activeWorkspaceId, page, t])

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  if (!page) {
    return (
      <div className="flex h-full items-center justify-center">
        {fallbackResolved ? (
          <div className="flex flex-col items-center gap-3 text-label text-tertiary">
            <span>{t('pages.notFound')}</span>
            <Button type="button" variant="secondary" onClick={handleBack}>
              <ArrowLeft /> {t('artifacts.viewer.backToGallery')}
            </Button>
          </div>
        ) : (
          <LoadingIndicator label={t('common.loading')} />
        )}
      </div>
    )
  }

  const { config } = page
  const refreshFailed = config.lastRefresh && !config.lastRefresh.ok

  return (
    // No surface of its own: the panel card (paper) shows through.
    <div className="flex h-full flex-col">
      {/* Header (48px, like the panel headers): back, title, kind, freshness, share, overflow. The end
          glyphs sit on the 16px gutter (28px icon buttons pad 6px; 36px compact ones 10px). It is the
          panel's title row (PanelHeaderRow): at the window's right edge it keeps the corner free for
          the title-bar controls, and its labels and freshness respond to the room left beside it (the
          widths are the panel's former ones less the row's 20px of padding). */}
      <PanelHeaderRow className="px-2.5 @max-mobile/shell:px-1.5" contentClassName="gap-1.5">
        <IconButton icon={<ArrowLeft />} aria-label={t('artifacts.viewer.backToGallery')} tooltip onClick={handleBack} />
        {nameDraft !== null ? (
          <Input
            ref={nameField}
            autoFocus
            value={nameDraft}
            onChange={e => setNameDraft(e.target.value)}
            onBlur={() => void commitRename()}
            enterKeyHint="done"
            onKeyDown={e => {
              if (e.key === 'Enter') void commitRename()
              else if (e.key === 'Escape') setNameDraft(null)
            }}
            aria-label={t('pages.renamePage')}
            className="h-control flex-1 px-2 text-label-lg font-semibold md:text-label-lg"
          />
        ) : (
          <span
            className="titlebar-no-drag min-w-0 truncate px-1 text-label-lg font-semibold"
            title={t('pages.renamePage')}
            onDoubleClick={() => setNameDraft(config.name)}
          >
            {config.name}
          </span>
        )}
        <PageKindBadge kind={config.kind} />
        <PageFreshness config={config} className="hidden @[26.75rem]/header:inline-flex" />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {canPublishClaudeArtifact && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => void handlePublishClaudeArtifact()}
              disabled={publishingArtifact}
              aria-label={config.claudeArtifact ? t('pages.claudeArtifact.update') : t('pages.claudeArtifact.publish')}
              title={publishingArtifact
                ? t('pages.claudeArtifact.publishing')
                : config.claudeArtifact ? `${t('pages.claudeArtifact.update')} — ${config.claudeArtifact.url}` : t('pages.claudeArtifact.publish')}
              className="px-1.5 text-secondary hover:text-foreground @max-mobile/shell:h-9 @max-mobile/shell:min-w-9"
            >
              {publishingArtifact
                ? <Spinner className="text-sm" />
                : <img src={claudeIcon} alt="" aria-hidden className="size-4" />}
              <span className="hidden pr-0.5 @[34.75rem]/header:inline">
                {publishingArtifact
                  ? t('pages.claudeArtifact.publishing')
                  : config.claudeArtifact ? t('pages.claudeArtifact.update') : t('pages.claudeArtifact.publish')}
              </span>
            </Button>
          )}
          {/* Light/dark for this view only; the app's theme otherwise */}
          {hasContent && (
            <IconButton
              icon={frameTheme === 'dark' ? <Sun /> : <Moon />}
              aria-label={frameTheme === 'dark' ? t('artifacts.theme.showLight') : t('artifacts.theme.showDark')}
              tooltip
              data-testid="page-theme-toggle"
              data-theme-now={frameTheme}
              onClick={() => setThemeOverride({ slug: pageSlug, theme: otherArtifactTheme(frameTheme) })}
            />
          )}
          {/* Export: an offline HTML file or a PDF, saved where the user picks (issue #4) */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                disabled={exporting}
                aria-label={t('pages.export.title')}
                title={t('pages.export.title')}
                className="px-1.5 text-secondary hover:text-foreground @max-mobile/shell:h-9 @max-mobile/shell:min-w-9"
              >
                {exporting ? <Spinner className="text-sm" /> : <FileText />}
                <span className="hidden pr-0.5 @[26.75rem]/header:inline">{t('pages.export.button')}</span>
              </Button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end">
              <StyledDropdownMenuItem onClick={() => void exportPage('html')}>
                <FileCode />
                {t('pages.export.html')}
              </StyledDropdownMenuItem>
              {canSavePdf && (
                <StyledDropdownMenuItem onClick={() => void exportPage('pdf')}>
                  <FileText />
                  {t('pages.export.pdf')}
                </StyledDropdownMenuItem>
              )}
            </StyledDropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton icon={<MoreHorizontal />} aria-label={t('common.more')} />
            </DropdownMenuTrigger>
            {/* Rename opens a field in the header: the closing menu leaves the keyboard to it, not to its own button */}
            <StyledDropdownMenuContent align="end" onCloseAutoFocus={e => { if (nameDraft !== null) e.preventDefault() }}>
              <StyledDropdownMenuItem onClick={renameFromMenu}>
                <Pencil />
                {t('pages.renamePage')}
              </StyledDropdownMenuItem>
              {projects.length > 0 && (
                <DropdownMenuSub>
                  <StyledDropdownMenuSubTrigger>
                    <FolderKanban />
                    <span className="flex-1">{t('pages.moveToProject')}</span>
                  </StyledDropdownMenuSubTrigger>
                  <StyledDropdownMenuSubContent>
                    {/* Unchecked rows indent by the check (16px) + the row gap (8px) so labels align */}
                    <StyledDropdownMenuItem onClick={() => void moveToProject(null)}>
                      {!config.projectId && <Check />}
                      <span className={config.projectId ? 'flex-1 ml-6' : 'flex-1'}>
                        {t('sessionMenu.noProject')}
                      </span>
                    </StyledDropdownMenuItem>
                    <StyledDropdownMenuSeparator />
                    {projects.map(p => {
                      const isBound = config.projectId === p.config.id
                      return (
                        <StyledDropdownMenuItem key={p.config.id} onClick={() => void moveToProject(p.config.id)}>
                          {isBound && <Check />}
                          <span className={isBound ? 'flex-1' : 'flex-1 ml-6'}>{p.config.name}</span>
                        </StyledDropdownMenuItem>
                      )
                    })}
                  </StyledDropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {config.claudeArtifact && (
                <StyledDropdownMenuItem onClick={() => openClaudeArtifact(config.claudeArtifact!.url)}>
                  <ExternalLink />
                  {t('pages.claudeArtifact.open')}
                </StyledDropdownMenuItem>
              )}
              <StyledDropdownMenuItem onClick={handleOpenFolder}>
                <FolderOpen />
                {t('pages.openFolder')}
              </StyledDropdownMenuItem>
              <StyledDropdownMenuItem onClick={handleRefreshPreview}>
                <RefreshCw />
                {t('pages.refreshPreview')}
              </StyledDropdownMenuItem>
              {(config.grants?.length ?? 0) > 0 && (
                <StyledDropdownMenuItem onClick={() => setGrantsOpen(true)}>
                  <KeyRound />
                  {t('pages.grants.manage')}
                </StyledDropdownMenuItem>
              )}
              <StyledDropdownMenuItem variant="destructive" onClick={() => setConfirmingDelete(true)}>
                <Trash2 />
                {t('pages.deletePage')}
              </StyledDropdownMenuItem>
            </StyledDropdownMenuContent>
          </DropdownMenu>
        </div>
      </PanelHeaderRow>

      {/* Granted sources that lost auth get a reconnect row above the frame */}
      {activeWorkspaceId && (
        <PageSourceAuthBanner
          workspaceId={activeWorkspaceId}
          page={page}
          sources={enabledSources ?? []}
          className="mx-3 mt-2"
        />
      )}

      {/* Last-refresh failure surfaces above the frame, not inside it */}
      {refreshFailed && (
        <Info_Alert
          variant="error"
          inline
          icon={<AlertTriangle className="h-4 w-4" />}
          className="mx-3 mt-2"
        >
          <Info_Alert.Title>{t('pages.refreshFailed')}</Info_Alert.Title>
          {config.lastRefresh?.error && (
            <Info_Alert.Description className="break-all">
              {config.lastRefresh.error}
            </Info_Alert.Description>
          )}
        </Info_Alert>
      )}

      {/* Body: the sandboxed frame as a raised card on the paper */}
      <div className="relative min-h-0 flex-1 p-3">
        {!hasContent ? (
          <ArtifactState
            kind="empty"
            theme={frameTheme}
            title={t('pages.noContentTitle')}
            description={t('pages.noContentDescription')}
            className="rounded-lg"
            actions={
              <>
                <Button type="button" variant="primary" onClick={handleDesignWithAgent}>
                  <Sparkles />
                  {t('pages.designWithAgent')}
                </Button>
                <Button type="button" variant="secondary" onClick={handleOpenFolder}>
                  <FolderOpen />
                  {t('pages.openFolder')}
                </Button>
              </>
            }
          />
        ) : leaseError ? (
          <ArtifactState
            kind="invalid"
            theme={frameTheme}
            title={t('pages.loadFailed')}
            error={leaseError}
            className="rounded-lg"
            actions={
              <Button type="button" variant="secondary" onClick={() => setLeaseRetry(n => n + 1)}>
                {t('common.retry')}
              </Button>
            }
          />
        ) : !leaseState || !snapshotReady || !activeWorkspaceId ? (
          <ArtifactState kind="loading" theme={frameTheme} className="rounded-lg" />
        ) : leaseBytes > PAGE_VIEW_MAX_BYTES ? (
          <ArtifactState
            kind="too-large"
            theme={frameTheme}
            size={leaseBytes}
            limit={PAGE_VIEW_MAX_BYTES}
            className="rounded-lg"
            actions={
              <Button type="button" variant="secondary" onClick={handleOpenFolder}>
                <FolderOpen />
                {t('pages.openFolder')}
              </Button>
            }
          />
        ) : (
          <div className="h-full w-full overflow-hidden rounded-lg shadow-elev-1">
            <PageFrame
              key={frameKey}
              workspaceId={activeWorkspaceId}
              page={page}
              lease={leaseState.lease}
              content={leaseState.content}
              snapshot={snapshotState.data}
              theme={frameTheme}
            />
          </div>
        )}
      </div>

      <DeletePageDialog
        pageName={confirmingDelete ? config.name : null}
        shared={Boolean(config.share)}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmingDelete(false)}
      />

      {activeWorkspaceId && (
        <PageGrantsDialog
          workspaceId={activeWorkspaceId}
          page={page}
          open={grantsOpen}
          onOpenChange={setGrantsOpen}
        />
      )}
    </div>
  )
}
