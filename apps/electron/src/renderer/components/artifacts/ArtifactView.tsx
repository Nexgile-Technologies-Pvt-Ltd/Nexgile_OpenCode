import * as React from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  CopyPlus,
  Download,
  FileQuestion,
  History,
  Maximize2,
  MessageSquare,
  Minimize2,
  Moon,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  ScanLine,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAtomValue, useSetAtom } from 'jotai'
import { chatScrollTargetAtom } from '@/atoms/artifact-panel'
import { useTranslation } from 'react-i18next'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { useArtifactRenderer, artifactDownloadExtension, type ArtifactZoom } from '@nexgile/ui/artifacts/registry'
import { LoadingIndicator } from '@nexgile/ui'
import { useArtifactTheme } from '@nexgile/ui/artifacts'
import { useAppShellContext } from '@/context/AppShellContext'
import { useCompensateForStoplight } from '@/context/StoplightContext'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { useTheme } from '@/hooks/useTheme'
import { artifactsAtom } from '@/atoms/artifacts'
import { Button, IconButton } from '@/components/ui/button'
import { ArtifactHistory } from './ArtifactHistory'
import { ArtifactCompare } from './ArtifactCompare'
import { comparePairFor } from './artifact-history-model'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
} from '@/components/ui/styled-dropdown'
import { cn } from '@/lib/utils'
import { formatShortAge } from '@/utils/session'
import {
  artifactContentState,
  artifactFileName,
  artifactTime,
  followedVersion,
  formatArtifactBytes,
  newerVersionBanner,
  stepVersion,
} from './artifact-view-model'
import { artifactTypeIcon } from './artifact-icons'
import { artifactExportersFor } from './artifact-exporters'
import { useArtifactChecksPanel } from './artifact-slots'
import { ArtifactChecks } from './ArtifactChecks'
import { DeleteArtifactDialog } from './DeleteArtifactDialog'
import { ArtifactPermissions } from './ArtifactPermissions'
import { declaredCapabilities } from '@nexgile/shared/artifacts/capabilities'
import { ArtifactAskToChange, ArtifactChangeBar } from './ArtifactAskToChange'

export interface ArtifactViewProps {
  artifactId: string
  /** The version the route names (`artifacts/<id>/v/<n>`); absent follows the latest. */
  version?: number
  /**
   * `panel`: beside a chat (ART-22): a compact header (name, versions, Copy, Download, Open full
   * page, Close), no toolbar, the renderer told it draws in the panel.
   */
  surface?: 'viewer' | 'panel'
  /** The panel's Close */
  onClose?: () => void
  /** What the view shows now (name and version), for the composer's "Looking at" chip */
  onShown?: (shown: { name: string; version: number } | null) => void
  /** The panel's chat (ART-49): Ask to change about the person's own artifact goes there, Ask agent quotes into it */
  besideSessionId?: string
}

interface LoadedVersion {
  artifactId: string
  version: ArtifactVersion
  content: string | null
  unreadable: boolean
}

/**
 * The full page artifact viewer (ART-16, #249): one view for every artifact, whatever its type
 * and wherever it was made. The header names it and carries its actions; the content is drawn by
 * the renderer registered for its type (`registerArtifactRenderer`), on paper, in the artifact's
 * own light or dark theme.
 *
 * Live: an `artifacts:changed` push for this artifact re-reads it. While the person follows the
 * latest version the new one replaces the content in place (the scroll container stays mounted,
 * so its position is kept); when they chose an older one, a banner offers the newer version.
 */
export function ArtifactView({ artifactId, version: routeVersion, surface = 'viewer', onClose, onShown, besideSessionId }: ArtifactViewProps) {
  const inPanel = surface === 'panel'
  const { activeWorkspaceId } = useAppShellContext()
  const { t } = useTranslation()
  const { navigate } = useNavigation()
  const { isDark } = useTheme()
  const compensateForStoplight = useCompensateForStoplight()
  const artifacts = useAtomValue(artifactsAtom)

  // ------------------------------------------------------------------
  // The record: the live atom copy, or a direct read for a deep link.
  // ------------------------------------------------------------------
  const fromAtom = React.useMemo(() => artifacts.find(a => a.id === artifactId) ?? null, [artifacts, artifactId])
  const [direct, setDirect] = React.useState<{ id: string; config: ArtifactConfig | null } | null>(null)
  const [deleted, setDeleted] = React.useState(false)
  const config = fromAtom ?? (direct?.id === artifactId ? direct.config : null)
  const found: boolean | null = config ? true : direct?.id === artifactId ? false : null

  React.useEffect(() => {
    setDeleted(false)
  }, [artifactId])

  // Re-read the record on every push for it (a rename or new version also reaches the atom; the
  // direct read covers a window whose list has not loaded yet).
  const [changeStamp, setChangeStamp] = React.useState(0)
  React.useEffect(() => {
    if (!activeWorkspaceId) return
    const off = window.electronAPI.onArtifactsChanged((_ws, event) => {
      // A row change (ART-46) leaves the record as it is; the page hears of it itself
      if (event.id !== artifactId || event.change === 'rows') return
      if (event.change === 'deleted') setDeleted(true)
      else setChangeStamp(n => n + 1)
    })
    return () => { if (typeof off === 'function') off() }
  }, [activeWorkspaceId, artifactId])

  React.useEffect(() => {
    if (!activeWorkspaceId || deleted) return
    let stale = false
    window.electronAPI
      .getArtifact(activeWorkspaceId, artifactId)
      .then(loaded => { if (!stale) setDirect({ id: artifactId, config: loaded ?? null }) })
      .catch(() => { if (!stale) setDirect({ id: artifactId, config: null }) })
    return () => { stale = true }
  }, [activeWorkspaceId, artifactId, changeStamp, deleted])

  const current = config?.currentVersion ?? 0

  // ------------------------------------------------------------------
  // Which version: the route's, the person's choice from the arrows, or the latest.
  // ------------------------------------------------------------------
  const [chosen, setChosen] = React.useState<number | null>(routeVersion ?? null)
  React.useEffect(() => { setChosen(routeVersion ?? null) }, [artifactId, routeVersion])
  const viewing = chosen ?? current

  const [versions, setVersions] = React.useState<{ id: string; list: ArtifactVersion[] } | null>(null)
  React.useEffect(() => {
    if (!activeWorkspaceId || !config) return
    let stale = false
    window.electronAPI
      .listArtifactVersions(activeWorkspaceId, artifactId)
      .then(list => { if (!stale) setVersions({ id: artifactId, list }) })
      .catch(() => { if (!stale) setVersions({ id: artifactId, list: [] }) })
    return () => { stale = true }
  }, [activeWorkspaceId, artifactId, current, Boolean(config)])
  const versionList = versions?.id === artifactId ? versions.list : []
  const versionMeta = versionList.find(v => v.n === viewing) ?? null

  // ------------------------------------------------------------------
  // Content of the version shown. The previous content stays until the next one is read, so a
  // live update swaps in place without a loading flash.
  // ------------------------------------------------------------------
  const [loaded, setLoaded] = React.useState<LoadedVersion | null>(null)
  React.useEffect(() => {
    if (!activeWorkspaceId || !config || viewing < 1 || deleted) return
    let stale = false
    window.electronAPI
      .getArtifactVersion(activeWorkspaceId, artifactId, viewing)
      .then(result => {
        if (stale) return
        if ('error' in result) {
          // The version's file is missing: keep its number so the state can name it
          setLoaded({ artifactId, version: { n: result.version } as ArtifactVersion, content: null, unreadable: true })
        } else {
          setLoaded({ artifactId, version: result.version, content: result.content, unreadable: false })
        }
      })
      .catch(() => {
        if (!stale) setLoaded({ artifactId, version: { n: viewing } as ArtifactVersion, content: null, unreadable: true })
      })
    return () => { stale = true }
  }, [activeWorkspaceId, artifactId, viewing, Boolean(config), deleted, current])

  const shown = loaded?.artifactId === artifactId ? loaded : null
  const shownIsViewing = shown?.version.n === viewing

  // Tell the panel what it shows (the chip names it); nothing once the artifact is gone
  const shownName = config?.name
  const shownN = shown && !shown.unreadable ? shown.version.n : null
  const onShownRef = React.useRef(onShown)
  onShownRef.current = onShown
  React.useEffect(() => {
    onShownRef.current?.(!deleted && shownName && shownN ? { name: shownName, version: shownN } : null)
  }, [shownName, shownN, deleted])
  const renderer = useArtifactRenderer(config?.type ?? '')

  const state = artifactContentState({
    deleted,
    found,
    type: config?.type,
    version: versionMeta ?? (shown ? shown.version : null),
    read: shown ? (shown.unreadable && shownIsViewing ? 'unreadable' : 'loaded') : null,
    hasRenderer: Boolean(renderer),
  })
  const banner = newerVersionBanner(chosen, current)

  // ------------------------------------------------------------------
  // View controls: theme, zoom, fullscreen, tab.
  // ------------------------------------------------------------------
  const [themeOverride, setThemeOverride] = React.useState<'light' | 'dark' | null>(null)
  const artifactTheme: 'light' | 'dark' = themeOverride ?? (isDark ? 'dark' : 'light')
  // The scoped --art-* tokens (ART-12) the paper and the renderers draw with
  useArtifactTheme()
  const [zoom, setZoom] = React.useState<ArtifactZoom>('fit')
  const [fullscreen, setFullscreen] = React.useState(false)
  const [tab, setTab] = React.useState<'preview' | 'history' | 'checks' | 'permissions'>('preview')
  // History's compare view (ART-38): the two versions compared, or null for the list
  const [compare, setCompare] = React.useState<{ from: number; to: number } | null>(null)
  React.useEffect(() => { setCompare(null) }, [artifactId])
  const ChecksPanel = useArtifactChecksPanel()
  // Ask to change a part (ART-49): the bar is placed in the body, beside what the renderer drew
  const bodyRef = React.useRef<HTMLDivElement>(null)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const showChange = React.useCallback((from: number, to: number) => {
    setChosen(null)
    setCompare({ from, to })
    setTab('history')
  }, [])

  React.useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setFullscreen(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [fullscreen])

  // ------------------------------------------------------------------
  // Actions
  // ------------------------------------------------------------------
  const goToVersion = React.useCallback((n: number) => {
    const next = stepVersion(n, 0, current)
    setChosen(followedVersion(next, current))
  }, [current])

  const onVersionKey = React.useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); goToVersion(viewing - 1) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); goToVersion(viewing + 1) }
  }, [goToVersion, viewing])

  const [nameDraft, setNameDraft] = React.useState<string | null>(null)
  const commitRename = React.useCallback(async () => {
    const next = (nameDraft ?? '').trim()
    setNameDraft(null)
    if (!activeWorkspaceId || !config || !next || next === config.name) return
    try {
      await window.electronAPI.renameArtifact(activeWorkspaceId, config.id, next)
      setChangeStamp(n => n + 1)
    } catch (err) {
      toast.error(t('artifacts.viewer.renameFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [nameDraft, activeWorkspaceId, config, t])

  const content = shown && !shown.unreadable ? shown.content : null
  // ART-45: the capabilities the shown page declares get a Permissions tab
  const declared = React.useMemo(
    () => (config && content !== null ? declaredCapabilities(config, content) : []),
    [config, content],
  )
  React.useEffect(() => {
    if (tab === 'permissions' && declared.length === 0) setTab('preview')
  }, [tab, declared.length])

  // The person's edit in the renderer (ART-39 rules): written as a version by the person, built on
  // the version shown, so an edit made while another version was written is refused, not merged blind.
  const shownVersionN = shown?.version.n
  const editArtifact = React.useCallback(async (next: string) => {
    if (!activeWorkspaceId || !config || shownVersionN === undefined || next === content) return
    try {
      await window.electronAPI.updateArtifact(activeWorkspaceId, config.id, { base: shownVersionN, content: next })
      setChosen(null)
      setChangeStamp(n => n + 1)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes('stale_base')) {
        toast.error(t('artifacts.viewer.editStale'))
        setChosen(null)
        setChangeStamp(n => n + 1)
      } else {
        toast.error(t('artifacts.viewer.editFailed'), { description: message })
      }
    }
  }, [activeWorkspaceId, config, shownVersionN, content, t])

  const copyContent = React.useCallback(async () => {
    if (content === null) return
    try {
      await navigator.clipboard.writeText(content)
      toast.success(t('artifacts.viewer.copied'))
    } catch (err) {
      toast.error(t('artifacts.viewer.copyFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [content, t])

  const download = React.useCallback(async () => {
    if (!activeWorkspaceId || !config) return
    try {
      let text = content
      if (text === null) {
        const result = await window.electronAPI.getArtifactVersion(activeWorkspaceId, config.id, viewing)
        if ('error' in result) throw new Error(t('artifacts.viewer.unreadableTitle', { n: viewing }))
        text = result.content
      }
      const extension = artifactDownloadExtension(config.type, config.language)
      const saved = await window.electronAPI.saveTextFile({
        defaultFileName: artifactFileName(config.name, extension),
        content: text,
        title: t('artifacts.viewer.download'),
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      })
      if (saved) toast.success(t('artifacts.viewer.downloaded'), { description: saved.filePath })
    } catch (err) {
      toast.error(t('artifacts.viewer.downloadFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, config, content, viewing, t])

  const togglePin = React.useCallback(async () => {
    if (!activeWorkspaceId || !config) return
    try {
      await window.electronAPI.pinArtifact(activeWorkspaceId, config.id, !config.pinned)
      setChangeStamp(n => n + 1)
    } catch (err) {
      toast.error(t('artifacts.viewer.pinFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, config, t])

  const duplicate = React.useCallback(async () => {
    if (!activeWorkspaceId || !config) return
    try {
      const copy = await window.electronAPI.duplicateArtifact(activeWorkspaceId, config.id)
      toast.success(t('artifacts.viewer.duplicated', { name: copy.name }))
      navigate(routes.view.artifacts(copy.id))
    } catch (err) {
      toast.error(t('artifacts.viewer.duplicateFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, config, navigate, t])

  // Restore (ART-38): a new version equal to the chosen one, written as the person's
  const [restoring, setRestoring] = React.useState<number | null>(null)
  const restore = React.useCallback(async (n: number) => {
    if (!activeWorkspaceId || !config) return
    setRestoring(n)
    try {
      const next = await window.electronAPI.restoreArtifactVersion(activeWorkspaceId, config.id, n, config.currentVersion)
      setChosen(null)
      toast.success(t('artifacts.history.restored', { n, version: next.currentVersion }))
    } catch (err) {
      toast.error(t('artifacts.history.restoreFailed', { n }), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setRestoring(null)
    }
  }, [activeWorkspaceId, config, t])

  const openCompare = React.useCallback((n: number) => {
    const pair = comparePairFor(n, versionList, current)
    if (pair) setCompare(pair)
  }, [versionList, current])

  const [confirmingDelete, setConfirmingDelete] = React.useState(false)
  const confirmDelete = React.useCallback(async () => {
    setConfirmingDelete(false)
    if (!activeWorkspaceId || !config) return
    try {
      await window.electronAPI.deleteArtifact(activeWorkspaceId, config.id)
      setDeleted(true)
      setFullscreen(false)
    } catch (err) {
      toast.error(t('artifacts.viewer.deleteFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, config, t])

  const sessionId = config?.savedFrom?.sessionId || config?.provenance?.sessionId
  const savedFromMessage = config?.savedFrom?.messageId
  const setChatScrollTarget = useSetAtom(chatScrollTargetAtom)
  const openInChat = React.useCallback(() => {
    if (!sessionId) return
    // Saved from an answer (ART-31): the chat brings that answer into view
    if (savedFromMessage) setChatScrollTarget({ sessionId, messageId: savedFromMessage })
    navigate(routes.view.allSessions(sessionId))
  }, [sessionId, savedFromMessage, setChatScrollTarget, navigate])

  const goToGallery = React.useCallback(() => navigate(routes.view.artifacts()), [navigate])

  const exporters = config ? artifactExportersFor(config.type) : []
  const runExport = React.useCallback(async (id: string) => {
    if (!activeWorkspaceId || !config || !shown || content === null) return
    const exporter = exporters.find(e => e.id === id)
    if (!exporter) return
    try {
      await exporter.run({ workspaceId: activeWorkspaceId, artifact: config, version: shown.version, content })
    } catch (err) {
      toast.error(t('toast.exportFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, config, shown, content, exporters, t])

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  if (state.kind === 'deleted' || state.kind === 'not-found') {
    return (
      <div className="flex h-full items-center justify-center" data-testid="artifact-view-gone">
        <div className="flex max-w-sm flex-col items-center gap-3 text-center">
          <Trash2 className="size-6 text-tertiary" aria-hidden />
          <span className="text-label font-medium text-foreground">
            {state.kind === 'deleted' ? t('artifacts.viewer.deletedTitle') : t('artifacts.viewer.notFoundTitle')}
          </span>
          {inPanel && onClose ? (
            <Button type="button" variant="secondary" onClick={onClose}>
              <X /> {t('common.close')}
            </Button>
          ) : (
            <Button type="button" variant="secondary" onClick={goToGallery}>
              <ArrowLeft /> {t('artifacts.viewer.backToGallery')}
            </Button>
          )}
        </div>
      </div>
    )
  }

  if (!config) {
    return (
      <div className="flex h-full items-center justify-center">
        <LoadingIndicator label={t('common.loading')} />
      </div>
    )
  }

  const TypeIcon = artifactTypeIcon(config.type)
  const updated = artifactTime(config.updatedAt)
  const byline = [
    config.provenance?.createdBy === 'user' ? t('artifacts.viewer.byYou') : t('artifacts.viewer.byAgent'),
    updated ? t('artifacts.viewer.updatedAgo', { age: formatShortAge(updated) }) : null,
  ].filter(Boolean).join(' · ')

  const Renderer = renderer?.component
  const body = (
    <div
      ref={bodyRef}
      className={cn('relative min-h-0 flex-1', fullscreen ? 'p-0' : inPanel ? 'p-2 pt-0' : 'p-3')}
      data-artifact-theme={artifactTheme}
    >
      {tab === 'history' ? (
        <div className="h-full overflow-auto px-1" data-tab-scope="local">
          {compare ? (
            <ArtifactCompare
              workspaceId={activeWorkspaceId ?? ''}
              artifact={config}
              versions={versionList}
              from={compare.from}
              to={compare.to}
              onChange={setCompare}
              onBack={() => setCompare(null)}
            />
          ) : (
            <ArtifactHistory
              artifact={config}
              versions={versionList}
              viewing={viewing}
              onOpen={(n) => { goToVersion(n); setTab('preview') }}
              onCompare={openCompare}
              onRestore={(n) => void restore(n)}
              restoring={restoring}
            />
          )}
        </div>
      ) : tab === 'permissions' && declared.length > 0 ? (
        <div className="h-full overflow-auto px-1" data-tab-scope="local">
          <ArtifactPermissions workspaceId={activeWorkspaceId ?? ''} artifact={config} declared={declared} />
        </div>
      ) : tab === 'checks' ? (
        <div className="mx-auto max-w-2xl pt-8" data-testid="artifact-checks">
          {ChecksPanel && shown ? (
            <ChecksPanel workspaceId={activeWorkspaceId ?? ''} artifact={config} version={shown.version} />
          ) : shown ? (
            <ArtifactChecks version={shown.version} />
          ) : (
            <div className="flex flex-col items-center gap-1 text-center">
              <ScanLine className="size-6 text-tertiary" aria-hidden />
              <span className="text-label font-medium text-foreground">{t('artifacts.viewer.noChecksTitle')}</span>
              <span className="text-label-sm text-tertiary">{t('artifacts.viewer.noChecksDescription')}</span>
            </div>
          )}
        </div>
      ) : state.kind === 'loading' ? (
        <div className="flex h-full items-center justify-center">
          <LoadingIndicator label={t('common.loading')} />
        </div>
      ) : state.kind === 'ready' && Renderer && shown && content !== null ? (
        <>
        <div
          ref={contentRef}
          className={cn(
            'artifact-paper h-full w-full overflow-auto bg-[var(--art-paper)] text-[var(--art-ink)]',
            fullscreen ? '' : 'rounded-lg shadow-elev-1',
          )}
          data-art-theme={artifactTheme}
          data-testid="artifact-content"
          data-artifact-type={config.type}
          data-artifact-version={shown.version.n}
        >
          <Renderer
            workspaceId={activeWorkspaceId ?? ''}
            artifact={config}
            version={shown.version}
            content={content}
            theme={artifactTheme}
            zoom={zoom}
            surface={inPanel ? 'panel' : 'viewer'}
            isLatest={shown.version.n === current}
            onEdit={shown.version.n === current ? editArtifact : undefined}
          />
        </div>
        <ArtifactAskToChange
          workspaceId={activeWorkspaceId ?? ''}
          artifact={config}
          version={shown.version.n}
          isLatest={shown.version.n === current}
          contentRef={contentRef}
          boundsRef={bodyRef}
          besideSessionId={besideSessionId}
        />
        </>
      ) : (
        <ArtifactStateMessage state={state} typeLabel={config.type} onDownload={() => void download()} />
      )}
    </div>
  )

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="artifact-view" data-surface={surface} data-tab-scope="local" data-artifact-id={config.id} data-renderer={renderer ? 'registered' : 'none'}>
      {/* Header: back, icon, name, versions, byline, actions */}
      <div
        data-panel-header=""
        className={cn('flex shrink-0 items-center gap-1.5 px-2.5 @max-mobile/shell:px-1.5', inPanel ? 'h-11 border-b border-subtle' : 'h-12')}
        style={compensateForStoplight && !inPanel ? { paddingLeft: 'var(--titlebar-left-inset, 84px)' } : undefined}
      >
        {!inPanel && <IconButton icon={<ArrowLeft />} aria-label={t('artifacts.viewer.backToGallery')} tooltip onClick={goToGallery} />}
        <TypeIcon className="size-4 shrink-0 text-secondary" aria-hidden />
        {nameDraft !== null ? (
          <Input
            autoFocus
            value={nameDraft}
            onChange={e => setNameDraft(e.target.value)}
            onBlur={() => void commitRename()}
            onKeyDown={e => {
              if (e.key === 'Enter') void commitRename()
              else if (e.key === 'Escape') { e.preventDefault(); setNameDraft(null) }
            }}
            aria-label={t('artifacts.viewer.rename')}
            className="h-control flex-1 px-2 text-label-lg font-semibold md:text-label-lg"
          />
        ) : (
          <button
            type="button"
            className="titlebar-no-drag min-w-0 truncate rounded px-1 text-left text-label-lg font-semibold hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            title={t('artifacts.viewer.rename')}
            aria-label={t('artifacts.viewer.renameNamed', { name: config.name })}
            onClick={() => setNameDraft(config.name)}
            data-testid="artifact-name"
          >
            {config.name}
          </button>
        )}

        {/* Versions: arrows move between them; the arrow keys too while the control has focus */}
        <div
          role="group"
          aria-label={t('artifacts.viewer.versions')}
          className="flex shrink-0 items-center"
          onKeyDown={onVersionKey}
          data-testid="artifact-versions"
        >
          {/* aria-disabled, not disabled: a disabled button drops focus, and the arrow keys need it kept */}
          <IconButton
            icon={<ChevronLeft />}
            aria-label={t('artifacts.viewer.previousVersion')}
            aria-disabled={viewing <= 1}
            className={viewing <= 1 ? 'opacity-40' : undefined}
            onClick={() => { if (viewing > 1) goToVersion(viewing - 1) }}
          />
          <span className="px-1 text-label-sm tabular-nums text-secondary" aria-live="polite" data-testid="artifact-version-label">
            {t('artifacts.viewer.versionOf', { n: viewing, total: current })}
          </span>
          <IconButton
            icon={<ChevronRight />}
            aria-label={t('artifacts.viewer.nextVersion')}
            aria-disabled={viewing >= current}
            className={viewing >= current ? 'opacity-40' : undefined}
            onClick={() => { if (viewing < current) goToVersion(viewing + 1) }}
          />
        </div>
        {!inPanel && (
          <span className="hidden min-w-0 truncate text-label-sm text-tertiary @[40rem]/panel:inline" data-testid="artifact-byline">
            {byline}
          </span>
        )}

        {inPanel ? (
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            <IconButton
              icon={<History />}
              aria-label={t('artifacts.history.tab')}
              aria-pressed={tab === 'history'}
              tooltip
              onClick={() => { setCompare(null); setTab(tab === 'history' ? 'preview' : 'history') }}
            />
            {declared.length > 0 && (
              <IconButton
                icon={<ShieldCheck />}
                aria-label={t('artifacts.capabilities.tab')}
                aria-pressed={tab === 'permissions'}
                tooltip
                onClick={() => setTab(tab === 'permissions' ? 'preview' : 'permissions')}
                data-testid="artifact-permissions-toggle"
              />
            )}
            <IconButton icon={<Copy />} aria-label={t('artifacts.viewer.copy')} tooltip disabled={content === null} onClick={() => void copyContent()} />
            <IconButton icon={<Download />} aria-label={t('artifacts.viewer.download')} tooltip onClick={() => void download()} />
            <IconButton
              icon={<Maximize2 />}
              aria-label={t('artifacts.card.openFullPage')}
              tooltip
              onClick={() => navigate(routes.view.artifacts(config.id, chosen ?? undefined))}
            />
            {onClose && <IconButton icon={<X />} aria-label={t('artifacts.panel.close')} tooltip onClick={onClose} />}
          </div>
        ) : (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton icon={<Copy />} aria-label={t('artifacts.viewer.copy')} tooltip disabled={content === null} onClick={() => void copyContent()} />
          <IconButton icon={<Download />} aria-label={t('artifacts.viewer.download')} tooltip onClick={() => void download()} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton icon={<Upload />} aria-label={t('artifacts.viewer.export')} tooltip />
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end">
              <StyledDropdownMenuItem onClick={() => void download()}>
                <Download />
                {t('artifacts.viewer.downloadAs', { extension: artifactDownloadExtension(config.type, config.language) })}
              </StyledDropdownMenuItem>
              {exporters.map(exporter => (
                <StyledDropdownMenuItem key={exporter.id} disabled={content === null} onClick={() => void runExport(exporter.id)}>
                  <Upload />
                  {t(exporter.labelKey)}
                </StyledDropdownMenuItem>
              ))}
            </StyledDropdownMenuContent>
          </DropdownMenu>
          {sessionId && (
            <IconButton icon={<MessageSquare />} aria-label={t('artifacts.viewer.openInChat')} tooltip onClick={openInChat} />
          )}
          <IconButton
            icon={config.pinned ? <PinOff /> : <Pin />}
            aria-label={config.pinned ? t('artifacts.viewer.unpin') : t('artifacts.viewer.pin')}
            aria-pressed={Boolean(config.pinned)}
            tooltip
            onClick={() => void togglePin()}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton icon={<MoreHorizontal />} aria-label={t('common.more')} />
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end">
              <StyledDropdownMenuItem onClick={() => setNameDraft(config.name)}>
                <Pencil />
                {t('artifacts.viewer.rename')}
              </StyledDropdownMenuItem>
              <StyledDropdownMenuItem onClick={() => void duplicate()}>
                <CopyPlus />
                {t('artifacts.viewer.duplicate')}
              </StyledDropdownMenuItem>
              <StyledDropdownMenuSeparator />
              <StyledDropdownMenuItem variant="destructive" onClick={() => setConfirmingDelete(true)}>
                <Trash2 />
                {t('artifacts.viewer.delete')}
              </StyledDropdownMenuItem>
            </StyledDropdownMenuContent>
          </DropdownMenu>
        </div>
        )}
      </div>

      {/* Toolbar: Preview / Checks, theme, zoom, fullscreen (the full page only) */}
      {!inPanel && (
      <div className="flex h-10 shrink-0 items-center gap-1 px-3">
        <div role="tablist" aria-label={t('artifacts.viewer.viewTabs')} className="flex items-center gap-0.5">
          {(declared.length > 0 ? (['preview', 'history', 'checks', 'permissions'] as const) : (['preview', 'history', 'checks'] as const)).map(id => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'h-7 rounded-md px-2.5 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tab === id ? 'bg-foreground/8 font-medium text-foreground' : 'text-secondary hover:text-foreground',
              )}
            >
              {id === 'preview' ? t('artifacts.viewer.previewTab') : id === 'history' ? t('artifacts.history.tab') : id === 'permissions' ? t('artifacts.capabilities.tab') : t('artifacts.viewer.checksTab')}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <IconButton
            icon={artifactTheme === 'dark' ? <Sun /> : <Moon />}
            aria-label={artifactTheme === 'dark' ? t('artifacts.viewer.showLight') : t('artifacts.viewer.showDark')}
            tooltip
            onClick={() => setThemeOverride(artifactTheme === 'dark' ? 'light' : 'dark')}
          />
          <Button
            type="button"
            variant="ghost"
            aria-pressed={zoom === 'fit'}
            onClick={() => setZoom('fit')}
            className={cn('h-7 px-2 text-label-sm', zoom === 'fit' ? 'text-foreground' : 'text-secondary')}
          >
            {t('artifacts.viewer.zoomFit')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            aria-pressed={zoom === 1}
            onClick={() => setZoom(1)}
            className={cn('h-7 px-2 text-label-sm tabular-nums', zoom === 1 ? 'text-foreground' : 'text-secondary')}
          >
            {t('artifacts.viewer.zoomActual')}
          </Button>
          <IconButton icon={<Maximize2 />} aria-label={t('artifacts.viewer.fullscreen')} tooltip onClick={() => setFullscreen(true)} />
        </div>
      </div>
      )}

      {banner !== null && (
        <div
          role="status"
          className="mx-3 my-1 flex items-center gap-2 rounded-md bg-info/10 px-3 py-1.5 text-label-sm text-foreground"
          data-testid="artifact-newer-banner"
        >
          <span className="flex-1">{t('artifacts.viewer.viewingOlder', { viewing, n: banner })}</span>
          <Button type="button" variant="secondary" className="h-7" onClick={() => setChosen(null)}>
            {t('artifacts.viewer.showLatest')}
          </Button>
        </div>
      )}

      <ArtifactChangeBar
        workspaceId={activeWorkspaceId ?? ''}
        artifact={config}
        shown={shown && content !== null ? { n: shown.version.n, content } : null}
        versions={versionList}
        contentRef={contentRef}
        onShowChange={showChange}
      />

      {fullscreen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('artifacts.viewer.fullscreenNamed', { name: config.name })}
          className="fixed inset-0 z-50 flex flex-col bg-background"
          data-testid="artifact-fullscreen"
        >
          <div className="absolute right-3 top-3 z-10">
            <IconButton icon={<Minimize2 />} aria-label={t('artifacts.viewer.exitFullscreen')} tooltip autoFocus onClick={() => setFullscreen(false)} />
          </div>
          {body}
        </div>
      ) : body}

      <DeleteArtifactDialog
        artifactName={confirmingDelete ? config.name : null}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setConfirmingDelete(false)}
      />
    </div>
  )
}

/** The designed states: an unknown type, a version too large to show, or one that cannot be read. */
function ArtifactStateMessage({
  state,
  typeLabel,
  onDownload,
}: {
  state: ReturnType<typeof artifactContentState>
  typeLabel: string
  onDownload: () => void
}) {
  const { t } = useTranslation()
  let title = ''
  let description = ''
  let Icon = FileQuestion
  if (state.kind === 'unknown-type') {
    title = t('artifacts.viewer.unknownTypeTitle')
    description = t('artifacts.viewer.unknownTypeDescription', { type: typeLabel })
  } else if (state.kind === 'too-large') {
    title = t('artifacts.viewer.tooLargeTitle')
    description = t('artifacts.viewer.tooLargeDescription', { size: formatArtifactBytes(state.sizeBytes) })
  } else if (state.kind === 'unreadable') {
    Icon = AlertTriangle
    title = t('artifacts.viewer.unreadableTitle', { n: state.version })
    description = t('artifacts.viewer.unreadableDescription')
  }
  return (
    <div className="flex h-full items-center justify-center" data-testid={`artifact-state-${state.kind}`}>
      <div className="flex max-w-sm flex-col items-center gap-1 text-center">
        <Icon className="size-6 text-tertiary" aria-hidden />
        <span className="text-label font-medium text-foreground">{title}</span>
        <span className="text-label-sm text-tertiary">{description}</span>
        {state.kind !== 'unreadable' && (
          <Button type="button" variant="secondary" className="mt-3" onClick={onDownload}>
            <Download /> {t('artifacts.viewer.download')}
          </Button>
        )}
      </div>
    </div>
  )
}
