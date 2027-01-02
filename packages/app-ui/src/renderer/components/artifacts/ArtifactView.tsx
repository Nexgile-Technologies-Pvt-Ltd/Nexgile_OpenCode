import { latinOf } from '@nexgile/ui/letter-key'
import * as React from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  CopyPlus,
  Download,
  Eye,
  FilePen,
  FileQuestion,
  Globe,
  History,
  Info,
  Maximize2,
  MessageSquare,
  Minimize2,
  Moon,
  MoreHorizontal,
  Pencil,
  PenLine,
  Pin,
  PinOff,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { pagesAtom } from '@/atoms/pages'
import { useOpenArtifactInChat } from './artifact-navigation'
import { useTranslation } from 'react-i18next'
import { ARTIFACT_DRAFT_INTERVAL_MS, type ArtifactConfig, type ArtifactVersion } from '@nexgile/core/types'
import { useArtifactRenderer, artifactDownloadExtension, type ArtifactEditOutcome, type ArtifactZoom } from '@nexgile/ui/artifacts/registry'
import { LoadingIndicator } from '@nexgile/ui'
import { ArtifactExportGateProvider, useArtifactTheme } from '@nexgile/ui/artifacts'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { useAppShellContext } from '@/context/AppShellContext'
import { useNavigation } from '@/contexts/NavigationContext'
import { navigateFromHere, routes } from '@/lib/navigate'
import { onPageLeaving } from '@/lib/settled-save'
import { useTheme } from '@/hooks/useTheme'
import { useArtifactPaperTheme } from '@/hooks/useArtifactPaperTheme'
import { artifactEditOnOpenAtom, artifactsAtom } from '@/atoms/artifacts'
import { Button, IconButton } from '@/components/ui/button'
import {
  HEADER_HIDE_BELOW,
  HEADER_ICON_ONLY_BELOW,
  HEADER_VISUALLY_HIDE_BELOW,
  PanelHeaderOverflowMenu,
  PanelHeaderRow,
} from '@/components/app-shell/PanelHeaderRow'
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
import { isMac } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { formatShortAge } from '@/utils/session'
import {
  artifactContentState,
  artifactFileName,
  artifactTime,
  followedVersion,
  formatArtifactBytes,
  newerVersionBanner,
  readableIpcError,
  stepVersion,
  artifactSourceLanguage,
} from './artifact-view-model'
import { ArtifactViewActionsContext, type ArtifactViewActions } from './artifact-view-context'
import { artifactTypeIcon, artifactTypeTint } from './artifact-icons'
import { selectionKindFor } from '@nexgile/shared/artifacts/selection'
import { allowedArtifactExportersFor, checkArtifactMayLeave, downloadedExtension, downloadExportFormat, runArtifactExport } from './artifact-exporters'
import { ArtifactExportMenuItems } from './ArtifactExportMenu'
import { useArtifactShareMenu } from './useArtifactShareMenu'
import { STYLED_EXPORT_MENU_PARTS, copyArtifactToClipboard } from './artifact-export-ui'
import type { ArtifactExportDestination } from '@nexgile/shared/artifacts/export-formats'
import { useArtifactsPolicy } from '@/hooks/useArtifactsPolicy'
import { useArtifactRights } from '@/hooks/useArtifactRights'
import { useMemberId } from '@/host'
import { otherAuthor } from '@/lib/message-author'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import { isExportFormatAllowed } from '@nexgile/shared/artifacts/policy'
import { useArtifactChecksPanel } from './artifact-slots'
import { ArtifactChecks } from './ArtifactChecks'
import { DeleteArtifactDialog } from './DeleteArtifactDialog'
import { ArtifactPermissions } from './ArtifactPermissions'
import { declaredCapabilities } from '@nexgile/shared/artifacts/capabilities'
import { ArtifactAskToChange, ArtifactChangeBar } from './ArtifactAskToChange'
import { APP_COMMENT_SPLIT_IDS, ArtifactCommentCapture, ArtifactCommentPins, ArtifactCommentsList, CommentSplit, showCommentPart } from './ArtifactComments'
import { ArtifactEditor } from './ArtifactEditor'
import { artifactEditorKind, draftAction, editAfterNewVersion, editIsDirty, editStartsByHand, type ArtifactEdit } from './artifact-edit-model'
import { merge3 } from '@nexgile/shared/artifacts/merge3'
import { hostNow } from '@nexgile/ui/host-clock'
import { useDrawnEachMinute } from '@nexgile/ui/each-minute'
import { openArtifactInBrowser } from './artifact-open'
import { ArtifactBrowserToolbar, type BrowserThemeChoice } from './ArtifactBrowserToolbar'
import { ArtifactPreviewStage } from './ArtifactPreviewStage'
import { compareChoices, comparePair, restoreState, versionChoices, versionCaption, type PreviewWidth } from './artifact-browser-model'
import { openCommentCount } from './artifact-comments-model'
import { isValidArtifactName } from './save-as-artifact-model'

export interface ArtifactViewProps {
  artifactId: string
  /** The version the route names (`artifacts/<id>/v/<n>`); absent follows the latest. */
  version?: number
  /**
   * `panel`: beside a chat (ART-22): a compact header (name, versions, Copy, Download, Open in
   * browser, Open full page, Close), no toolbar, the renderer told it draws in the panel.
   * `browser`: the creation's own window (Open in browser), with the Coding Agent's browser
   * toolbar (`ArtifactBrowserToolbar`) and its preview widths (`ArtifactPreviewStage`).
   */
  surface?: 'viewer' | 'panel' | 'browser'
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
/** The app bar's ⋯ while the creation can be edited by hand: **Edit by hand** (the editor) */
/**
 * A menu item that opens an editor keeps the keyboard there: the menu, closing, would otherwise
 * give the focus back to its ⋯ button, and the first keys typed in the editor would go to it.
 * Escape and a click outside still give it back.
 */
function useKeepFocusAfter(): { chose: () => void; onCloseAutoFocus: (event: Event) => void } {
  const chosen = React.useRef(false)
  return React.useMemo(() => ({
    chose: () => { chosen.current = true },
    onCloseAutoFocus: (event: Event) => {
      if (!chosen.current) return
      chosen.current = false
      event.preventDefault()
    },
  }), [])
}

function EditByHandMenu({ onEditByHand }: { onEditByHand: () => void }) {
  const { t } = useTranslation()
  const keepFocus = useKeepFocusAfter()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton icon={<MoreHorizontal />} aria-label={t('artifacts.browser.more')} tooltip data-testid="artifact-more-actions" />
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align="end" onCloseAutoFocus={keepFocus.onCloseAutoFocus}>
        <StyledDropdownMenuItem onSelect={() => { keepFocus.chose(); onEditByHand() }} data-testid="artifact-edit-by-hand">
          <FilePen />
          {t('artifacts.edit.byHand')}
        </StyledDropdownMenuItem>
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}

export function ArtifactView({ artifactId, version: routeVersion, surface = 'viewer', onClose, onShown, besideSessionId }: ArtifactViewProps) {
  const inPanel = surface === 'panel'
  const inBrowser = surface === 'browser'
  useDrawnEachMinute() // "updated 5m ago" under the title
  const { activeWorkspaceId } = useAppShellContext()
  const { t } = useTranslation()
  const { navigate } = useNavigation()
  const { isDark } = useTheme()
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
  const reconnects = useReconnectCount()
  // The browser view's Reload: the record, versions and content read again, the content drawn anew
  const [reloadStamp, setReloadStamp] = React.useState(0)
  // What the agent's passes left was recorded on a version (its Checks tab and byline read it again)
  const [checkedStamp, setCheckedStamp] = React.useState(0)
  React.useEffect(() => {
    if (!activeWorkspaceId) return
    const off = window.electronAPI.onArtifactsChanged((_ws, event) => {
      // A row change (ART-46) leaves the record as it is; the page hears of it itself
      if (event.id !== artifactId || event.change === 'rows') return
      if (event.change === 'checked') setCheckedStamp(n => n + 1)
      else if (event.change === 'deleted') setDeleted(true)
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
  }, [activeWorkspaceId, artifactId, changeStamp, reloadStamp, deleted, reconnects])

  const current = config?.currentVersion ?? 0
  // The agent's fix pass replaces the current version in place: its time says the content changed
  const revisedAt = config?.currentRevisedAt ?? null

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
  }, [activeWorkspaceId, artifactId, current, revisedAt, checkedStamp, reloadStamp, Boolean(config)])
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
  }, [activeWorkspaceId, artifactId, viewing, Boolean(config), deleted, current, revisedAt, checkedStamp, reloadStamp])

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
  // ART-35: Settings → Artifacts → Default theme for artifacts, until the person flips this one
  const paperTheme = useArtifactPaperTheme()
  const artifactTheme: 'light' | 'dark' = themeOverride ?? paperTheme
  // The scoped --art-* tokens (ART-12) the paper and the renderers draw with
  useArtifactTheme()
  const [zoom, setZoom] = React.useState<ArtifactZoom>('fit')
  const [fullscreen, setFullscreen] = React.useState(false)
  const ownsFullscreen = React.useRef(false)
  const enterFullscreen = async () => {
    setFullscreen(true)
    if (document.fullscreenElement) return
    ownsFullscreen.current = true
    try {
      await document.documentElement.requestFullscreen()
      if (!ownsFullscreen.current && document.fullscreenElement === document.documentElement) {
        await document.exitFullscreen()
      }
    } catch (err) {
      ownsFullscreen.current = false
      setFullscreen(false)
      toast.error(t('artifacts.viewer.fullscreen'), { description: err instanceof Error ? err.message : String(err) })
    }
  }
  const [tab, setTab] = React.useState<'preview' | 'history' | 'checks' | 'permissions'>('preview')
  // The browser view's Preview width (Mobile, Tablet, Desktop, Phone + desktop, Fit)
  const [previewWidth, setPreviewWidth] = React.useState<PreviewWidth>('fit')
  // ART-68: an app's Preview / Code switch (the built page, or its TSX)
  const [view, setView] = React.useState<'preview' | 'code'>('preview')
  React.useEffect(() => { setView('preview') }, [artifactId])
  const sourceLanguage = artifactSourceLanguage(config?.type)
  const codeRenderer = useArtifactRenderer('code')
  const showCode = Boolean(sourceLanguage) && view === 'code'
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
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setFullscreen(false)
    }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('fullscreenchange', onFullscreenChange)
      if (ownsFullscreen.current) {
        ownsFullscreen.current = false
        if (document.fullscreenElement === document.documentElement) {
          void document.exitFullscreen().catch(err => console.warn('Could not exit artifact fullscreen', err))
        }
      }
    }
  }, [fullscreen])

  // ------------------------------------------------------------------
  // Actions
  // ------------------------------------------------------------------
  const goToVersion = React.useCallback((n: number) => {
    // While editing, the editor holds the latest version: the arrows wait
    if (editRef.current) return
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
    if (!isValidArtifactName(next)) { toast.error(t('artifacts.viewer.renameFailed'), { description: t('artifacts.viewer.renameRule') }); return }
    try {
      await window.electronAPI.renameArtifact(activeWorkspaceId, config.id, next)
      setChangeStamp(n => n + 1)
    } catch (err) {
      toast.error(t('artifacts.viewer.renameFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [nameDraft, activeWorkspaceId, config, t])

  const content = shown && !shown.unreadable ? shown.content : null
  // ART-68: an app's capabilities are declared by its built page, not its TSX: read that page
  const pageShownN = shown && !shown.unreadable && sourceLanguage ? shown.version.n : null
  const [builtPage, setBuiltPage] = React.useState<{ key: string; html: string } | null>(null)
  const builtPageKey = pageShownN !== null ? `${artifactId}:${pageShownN}:${shown?.version.digest ?? ''}` : null
  React.useEffect(() => {
    if (!activeWorkspaceId || builtPageKey === null || pageShownN === null) return
    let stale = false
    window.electronAPI
      .getArtifactPage(activeWorkspaceId, artifactId, pageShownN)
      .then(result => { if (!stale && result.ok) setBuiltPage({ key: builtPageKey, html: result.html }) })
      .catch(() => {})
    return () => { stale = true }
  }, [activeWorkspaceId, artifactId, pageShownN, builtPageKey])
  const capabilitySource = sourceLanguage ? (builtPage?.key === builtPageKey ? builtPage.html : null) : content
  // ART-45: the capabilities the shown page declares get a Permissions tab
  const declared = React.useMemo(
    () => (config && capabilitySource !== null ? declaredCapabilities(config, capabilitySource) : []),
    [config, capabilitySource],
  )
  // A page that asked for actions has a record of what was allowed (empty once all are removed)
  const askedPage = useAtomValue(pagesAtom).find(page => page.config.slug === config?.id && page.config.grants !== undefined)
  const hasPermissions = declared.length > 0 || askedPage !== undefined
  React.useEffect(() => {
    if (tab === 'permissions' && !hasPermissions) setTab('preview')
  }, [tab, hasPermissions])

  // The person's edit in the renderer (ART-39 rules): written as a version by the person, built on
  // the version shown, so an edit made while another version was written is refused, not written over it.
  const shownVersionN = shown?.version.n
  const shownDigest = shown?.version.digest
  const editArtifact = React.useCallback(async (next: string): Promise<ArtifactEditOutcome> => {
    if (!activeWorkspaceId || !config || shownVersionN === undefined || next === content) return 'saved'
    try {
      await window.electronAPI.updateArtifact(activeWorkspaceId, config.id, {
        base: shownVersionN,
        // A fix pass that replaced the shown version meanwhile makes this stale, not overwritten
        ...(shownDigest ? { baseDigest: shownDigest } : {}),
        content: next,
      })
      setChosen(null)
      setChangeStamp(n => n + 1)
      return 'saved'
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes('stale_base')) {
        // The newer version is read, and the renderer puts the edit into it (`useArtifactEdits`)
        setChosen(null)
        setChangeStamp(n => n + 1)
        return 'stale'
      }
      toast.error(t('artifacts.viewer.editFailed'), { description: message })
      return 'failed'
    }
  }, [activeWorkspaceId, config, shownVersionN, shownDigest, content, t])

  // ------------------------------------------------------------------
  // Editing in place (ART-39): the editor's text, written as a draft every few seconds (it
  // survives a restart), saved as a version by the person. An agent's version saved meanwhile
  // keeps the draft and shows the conflict banner.
  // ------------------------------------------------------------------
  const editorKind = config ? artifactEditorKind(config.type) : null
  const [edit, setEdit] = React.useState<ArtifactEdit | null>(null)
  const editRef = React.useRef(edit)
  editRef.current = edit
  /** The text last written as the draft (null: no draft) */
  const lastDraft = React.useRef<string | null>(null)
  /** When the server wrote it: this window removes only its own draft, never one that another window wrote since */
  const lastDraftAt = React.useRef<string | undefined>(undefined)
  /** The write of a draft that is on its way */
  const draftWrite = React.useRef<Promise<boolean>>(Promise.resolve(true))
  const [draftSavedAt, setDraftSavedAt] = React.useState<number | null>(null)
  const [confirmingCancel, setConfirmingCancel] = React.useState(false)
  const [editBusy, setEditBusy] = React.useState(false)
  // Why the last Save wrote no version (an app's build errors, ART-68), shown under the edit bar
  const [editError, setEditError] = React.useState<string | null>(null)
  const currentRef = React.useRef(current)
  currentRef.current = current

  React.useEffect(() => {
    setEdit(null)
    lastDraft.current = null
    setDraftSavedAt(null)
    setConfirmingCancel(false)
  }, [artifactId])

  /** Version `n`'s text and its digest (the edit's `baseDigest`) */
  const readVersionText = React.useCallback(async (n: number): Promise<{ text: string; digest: string }> => {
    const result = await window.electronAPI.getArtifactVersion(activeWorkspaceId ?? '', artifactId, n)
    if ('error' in result) throw new Error(t('artifacts.viewer.unreadableTitle', { n }))
    return { text: result.content, digest: result.version.digest }
  }, [activeWorkspaceId, artifactId, t])

  // A draft left from before (a restart, another window): the editor opens on it
  const hasConfig = Boolean(config)
  React.useEffect(() => {
    if (!activeWorkspaceId || !hasConfig || !editorKind) return
    let stale = false
    void (async () => {
      try {
        const state = await window.electronAPI.getArtifactDraft(activeWorkspaceId, artifactId)
        if (stale || !state || editRef.current) return
        const base = await readVersionText(state.draft.base)
        if (stale || editRef.current) return
        lastDraft.current = state.draft.content
        lastDraftAt.current = state.draft.savedAt
        setDraftSavedAt(Date.parse(state.draft.savedAt) || hostNow())
        setChosen(null)
        setTab('preview')
        setEdit({ base: state.draft.base, baseText: base.text, baseDigest: base.digest, start: state.draft.content, text: state.draft.content, stamp: Date.now() })
        toast.info(t('artifacts.edit.resumed'))
      } catch {
        // No draft to resume
      }
    })()
    return () => { stale = true }
  }, [activeWorkspaceId, artifactId, hasConfig, editorKind, readVersionText, t])

  const writeDraft = React.useCallback((): Promise<boolean> => {
    // The text of this moment: the view may be on another creation when its turn comes
    const now = editRef.current
    const currentNow = currentRef.current
    if (!activeWorkspaceId || !now) return Promise.resolve(true)
    const write = async (): Promise<boolean> => {
      const action = draftAction(now, lastDraft.current, currentNow)
      if (action === 'none') return true
      try {
        if (action === 'discard') {
          await window.electronAPI.discardArtifactDraft(activeWorkspaceId, artifactId, lastDraftAt.current)
          lastDraft.current = null
          setDraftSavedAt(null)
        } else {
          const written = await window.electronAPI.saveArtifactDraft(activeWorkspaceId, artifactId, now.base, now.text)
          lastDraft.current = now.text
          lastDraftAt.current = written.savedAt
          setDraftSavedAt(hostNow())
        }
        return true
      } catch (err) {
        toast.error(t('artifacts.edit.draftFailed'), { description: err instanceof Error ? err.message : String(err) })
        return false
      }
    }
    // One after the other: each knows what the one before wrote
    draftWrite.current = draftWrite.current.then(write)
    return draftWrite.current
  }, [activeWorkspaceId, artifactId, t])

  const editing = edit !== null
  // Comment mode (ART-40): pins on the content, a side list, and a click or selection makes a comment
  const [commentMode, setCommentMode] = React.useState(false)
  const [focusedComment, setFocusedComment] = React.useState<string | null>(null)
  // Edit in place (the bar's Edit, as the Coding Agent's): pick a part, type the change (ART-49)
  const [editMode, setEditMode] = React.useState(false)
  React.useEffect(() => {
    setCommentMode(false)
    setEditMode(false)
    setFocusedComment(null)
  }, [artifactId])
  React.useEffect(() => {
    if (!editing) return
    setCommentMode(false)
    setEditMode(false)
  }, [editing])
  const toggleEditMode = React.useCallback(() => {
    setEditMode(on => !on)
    setCommentMode(false)
    setTab('preview')
    setView('preview')
    setCompare(null)
  }, [])
  // Comment shows the comments' pins on the creation; All comments waits for ⌄ → Show all comments
  // (as the Coding Agent's)
  const toggleComments = React.useCallback(() => {
    setCommentMode(on => !on)
    setCommentListOpen(false)
    setEditMode(false)
    setTab('preview')
    setView('preview')
    setCompare(null)
  }, [])
  // Comment's ⌄ (as the Coding Agent's): Show all comments
  const [commentListOpen, setCommentListOpen] = React.useState(false)
  const startComments = React.useCallback(() => {
    setCommentMode(true)
    setEditMode(false)
    setTab('preview')
    setView('preview')
    setCompare(null)
  }, [])
  const toggleCommentList = React.useCallback(() => {
    if (!commentMode) {
      startComments()
      setCommentListOpen(true)
    } else {
      setCommentListOpen(open => !open)
    }
  }, [commentMode, startComments])
  const chooseView = React.useCallback((next: 'preview' | 'code') => {
    setView(next)
    setTab('preview')
    // Comments are pinned on what the app draws, not on its code
    if (next === 'code') setCommentMode(false)
  }, [])
  const commented = React.useRef(config)
  commented.current = config
  const focusComment = React.useCallback((id: string) => {
    setFocusedComment(id)
    if (commented.current) showCommentPart(contentRef.current, commented.current, id)
    document.querySelector(`[data-testid="artifact-comment-pin"][data-comment-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [])
  React.useEffect(() => {
    if (!editing) return
    const timer = setInterval(() => { void writeDraft() }, ARTIFACT_DRAFT_INTERVAL_MS)
    // A reload or a closed tab: the words of the last seconds go out before the page does
    const stopLeaving = onPageLeaving(() => { void writeDraft() })
    return () => {
      clearInterval(timer)
      stopLeaving()
      // Leaving the view keeps what was typed since the last write
      void writeDraft()
    }
  }, [editing, writeDraft])

  // A version written while editing: untouched, the editor moves to it; changed, the banner shows
  const afterNewVersion = editAfterNewVersion(edit, current)
  // Another window of the same person that saved a version removed the draft that both wrote to: what was
  // typed here becomes the draft again, as the banner says
  React.useEffect(() => {
    if (afterNewVersion !== 'conflict') return
    lastDraft.current = null
    void writeDraft()
  }, [afterNewVersion, current, writeDraft])
  // An untouched editor on the current version also follows a fix pass that replaced it
  const editsCurrent = edit !== null && edit.base === current && !editIsDirty(edit)
  React.useEffect(() => {
    if (afterNewVersion !== 'follow' && !(editsCurrent && revisedAt)) return
    let stale = false
    void readVersionText(current).then(({ text, digest }) => {
      if (stale) return
      setEdit(e => (e && !editIsDirty(e) && (e.base !== current || e.baseDigest !== digest) ? { base: current, baseText: text, baseDigest: digest, start: text, text, stamp: e.stamp + 1 } : e))
    }).catch(() => {})
    return () => { stale = true }
  }, [afterNewVersion, editsCurrent, revisedAt, current, readVersionText])

  // The viewer's ⋯ menu: Edit by hand and Rename keep the keyboard in what they open. The name's field is there while the
  // menu still holds the focus, so it gets the focus as soon as the menu lets go.
  const keepMenuFocus = useKeepFocusAfter()
  const nameField = React.useRef<HTMLInputElement>(null)
  const rename = () => {
    if (!config) return
    keepMenuFocus.chose()
    setNameDraft(config.name)
    focusSoon(() => nameField.current)
  }
  const startEditing = React.useCallback(() => {
    if (content === null || shownVersionN !== current) return
    setTab('preview')
    setChosen(null)
    setConfirmingCancel(false)
    setEdit({ base: current, baseText: content, baseDigest: shownDigest, start: content, text: content, stamp: Date.now(), takesKeyboard: true })
  }, [content, shownVersionN, shownDigest, current])

  /** **Edit**: words to select and change; on a text that is still empty, the editor itself. */
  const pressEdit = React.useCallback(() => {
    if (editStartsByHand(config?.type ?? '', content)) startEditing()
    else toggleEditMode()
  }, [config?.type, content, startEditing, toggleEditMode])

  const onEditorChange = React.useCallback((text: string) => {
    setEdit(e => (e ? { ...e, text } : e))
  }, [])
  React.useEffect(() => { if (!edit) setEditError(null) }, [edit])

  const leaveEditing = React.useCallback(async () => {
    setEdit(null)
    editRef.current = null
    setConfirmingCancel(false)
    setDraftSavedAt(null)
    setChosen(null)
    // A draft that is on its way is written first: only then is it known, and can be removed
    await draftWrite.current
    if (activeWorkspaceId && lastDraft.current !== null) {
      lastDraft.current = null
      await window.electronAPI.discardArtifactDraft(activeWorkspaceId, artifactId, lastDraftAt.current).catch(() => {})
    }
  }, [activeWorkspaceId, artifactId])

  /** Writes the editor's text as the person's version on top of `base`. */
  const saveVersion = React.useCallback(async (base: number) => {
    const now = editRef.current
    if (!activeWorkspaceId || !config || !now) return
    setEditBusy(true)
    setEditError(null)
    try {
      const written = await window.electronAPI.updateArtifact(activeWorkspaceId, config.id, {
        base,
        // Built on the text the editor started from: a fix pass that replaced it meanwhile is stale
        ...(base === now.base && now.baseDigest ? { baseDigest: now.baseDigest } : {}),
        content: now.text,
      })
      await leaveEditing()
      setChangeStamp(n => n + 1)
      toast.success(t('artifacts.edit.saved', { n: written.version.n }))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes('stale_base') && base === now.base && currentRef.current === now.base) {
        // The agent's fix pass replaced this version meanwhile (same number, other text): merge the
        // edits onto it here, from the text the editor started on, for the person to look at and save
        const theirs = await readVersionText(now.base).catch(() => null)
        if (theirs) {
          const merged = merge3(now.baseText, now.text, theirs.text, { mine: t('artifacts.edit.mergeMine'), theirs: t('artifacts.edit.mergeTheirs', { n: now.base }), markdown: config.type === 'doc' })
          const next: ArtifactEdit = { base: now.base, baseText: theirs.text, baseDigest: theirs.digest, start: merged.text, text: merged.text, stamp: now.stamp + 1 }
          editRef.current = next
          setEdit(next)
          await writeDraft()
          if (merged.conflicts > 0) toast.warning(t('artifacts.edit.mergedConflicts', { count: merged.conflicts }))
          else toast.success(t('artifacts.edit.merged', { n: now.base }))
        }
        setChangeStamp(n => n + 1)
      } else if (message.includes('stale_base')) {
        // The agent saved meanwhile: keep the edits as the draft, and the banner takes over
        await writeDraft()
        setChangeStamp(n => n + 1)
      } else {
        // Shown under the edit bar (an app's build errors name their lines), the editor kept as it is
        setEditError(readableIpcError(err))
      }
    } finally {
      setEditBusy(false)
    }
  }, [activeWorkspaceId, config, leaveEditing, writeDraft, readVersionText, t])

  const saveEdit = React.useCallback(async () => {
    const now = editRef.current
    if (!now) return
    if (!editIsDirty(now)) { await leaveEditing(); return }
    await saveVersion(now.base)
  }, [leaveEditing, saveVersion])

  // Ctrl/Cmd+S saves, as in the code editor beside it
  const onSaveKey = (e: React.KeyboardEvent) => {
    if (!edit || !(isMac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey || latinOf(e) !== 's') return
    e.preventDefault()
    if (!editBusy && !confirmingCancel && afterNewVersion !== 'conflict') void saveEdit()
  }

  const cancelEdit = React.useCallback(() => {
    const now = editRef.current
    if (now && editIsDirty(now)) setConfirmingCancel(true)
    else void leaveEditing()
  }, [leaveEditing])

  // The conflict banner's three answers; none of them loses text
  const mergeEdit = React.useCallback(async () => {
    if (!activeWorkspaceId || !editRef.current) return
    setEditBusy(true)
    try {
      // The server merges the draft: written again also when this window wrote it before, because the
      // same person's other window writes to the same draft
      lastDraft.current = null
      if (!(await writeDraft())) return
      const merged = await window.electronAPI.mergeArtifactDraft(activeWorkspaceId, artifactId, {
        mine: t('artifacts.edit.mergeMine'),
        theirs: t('artifacts.edit.mergeTheirs', { n: currentRef.current }),
      })
      const base = await readVersionText(merged.current)
      lastDraft.current = merged.text
      lastDraftAt.current = merged.savedAt
      setDraftSavedAt(hostNow())
      setEdit(e => ({ base: merged.current, baseText: base.text, baseDigest: base.digest, start: merged.text, text: merged.text, stamp: (e?.stamp ?? 0) + 1 }))
      if (merged.conflicts > 0) toast.warning(t('artifacts.edit.mergedConflicts', { count: merged.conflicts }))
      else toast.success(t('artifacts.edit.merged', { n: merged.current }))
    } catch (err) {
      toast.error(t('artifacts.edit.mergeFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setEditBusy(false)
    }
  }, [activeWorkspaceId, artifactId, writeDraft, readVersionText, t])

  const keepMine = React.useCallback(() => saveVersion(currentRef.current), [saveVersion])

  // ART-36: Copy and Download go through the secret check: Markdown, source or a PNG on the clipboard
  const copyContent = React.useCallback(async () => {
    if (content === null || !activeWorkspaceId || !config) return
    try {
      await copyArtifactToClipboard(activeWorkspaceId, config.id, shownVersionN ?? viewing)
      toast.success(t('artifacts.viewer.copied'))
    } catch (err) {
      toast.error(t('artifacts.viewer.copyFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [content, activeWorkspaceId, config, shownVersionN, viewing, t])

  const download = React.useCallback(async () => {
    if (!activeWorkspaceId || !config) return
    // A page as the offline page, a sheet as a workbook: a file that opens elsewhere (`downloadExportFormat`)
    const asExport = downloadExportFormat(config.type)
    if (asExport) {
      await runArtifactExport({ workspaceId: activeWorkspaceId, artifact: config, version: viewing ?? config.currentVersion, format: asExport, destination: 'download' })
      return
    }
    try {
      // The version as stored, once it passed the secret check (ART-36)
      const checked = await window.electronAPI.copyArtifact(activeWorkspaceId, config.id, viewing, 'source')
      const text = 'text' in checked ? checked.text : content ?? ''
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
    const goFromHere = navigateFromHere()
    try {
      const copy = await window.electronAPI.duplicateArtifact(activeWorkspaceId, config.id)
      toast.success(t('artifacts.viewer.duplicated', { name: copy.name }))
      goFromHere(routes.view.artifacts(copy.id))
    } catch (err) {
      toast.error(t('artifacts.viewer.duplicateFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, config, t])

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

  // Open in chat (ART-30): the session and turn that made the current version, at its card (or
  // the answer it was saved from, ART-31), in the chat, project chat or thread pane it was made in
  const sessionId = config?.savedFrom?.sessionId || config?.provenance?.sessionId
  const openArtifactInChat = useOpenArtifactInChat(activeWorkspaceId)
  const openInChat = React.useCallback(() => {
    if (config) void openArtifactInChat(config)
  }, [config, openArtifactInChat])

  const goToGallery = React.useCallback(() => navigate(routes.view.artifacts()), [navigate])

  // ART-37: the formats the policy offers, and read-only while artifacts are off (or the type is not allowed)
  const memberId = useMemberId()
  const policy = useArtifactsPolicy()
  const { mayChange, mayExport, mayWrite } = useArtifactRights()
  const exporters = React.useMemo(() => (config && mayExport ? allowedArtifactExportersFor(config.type, policy, config.language, content) : []), [config, policy, content, mayExport])
  // Where Download is an export, the workspace builds the file
  const canDownload = config ? isExportFormatAllowed(policy, downloadedExtension(config.type, config.language)) && (mayExport || !downloadExportFormat(config.type)) : false
  const writable = !!config && mayWrite(config.type)
  // A viewer of a shared workspace reads the comments others made; they make none
  const showsComments = writable || (!mayChange && (config?.comments?.length ?? 0) > 0)
  const runExport = React.useCallback(async (id: string, destination: ArtifactExportDestination = 'download') => {
    if (!activeWorkspaceId || !config || !shown || content === null) return
    const exporter = exporters.find(e => e.id === id)
    if (!exporter) return
    try {
      await exporter.run({ workspaceId: activeWorkspaceId, artifact: config, version: shown.version, content, destination })
    } catch (err) {
      toast.error(t('toast.exportFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, config, shown, content, exporters, t])

  // ART-36: the renderer's own export buttons (a deck's Export, a board's PDF) run the secret check first
  const exportGate = React.useCallback(async () => {
    if (!activeWorkspaceId || !config || shownVersionN === undefined) return
    await checkArtifactMayLeave(activeWorkspaceId, config.id, shownVersionN)
  }, [activeWorkspaceId, config, shownVersionN])

  // ART-41: Send a copy… and Publish to Claude, of the version shown
  const shareMenu = useArtifactShareMenu(activeWorkspaceId, config, shownVersionN ?? viewing)
  const canEdit = writable && Boolean(editorKind) && !edit && tab === 'preview' && state.kind === 'ready' && content !== null && shownVersionN === current && viewing === current
  const canEditInPlace = writable && Boolean(selectionKindFor(config?.type ?? '')) && !edit && tab === 'preview' && state.kind === 'ready' && content !== null && shownVersionN === current && viewing === current
  const pointing = commentMode || (editMode && canEditInPlace)
  const viewActions = React.useMemo((): ArtifactViewActions => ({ writable, besideSessionId, pointing }), [writable, besideSessionId, pointing])

  // Blank Doc (ART-29) opens straight into editing, once
  const [editOnOpen, setEditOnOpen] = useAtom(artifactEditOnOpenAtom)
  React.useEffect(() => {
    if (editOnOpen !== artifactId || !canEdit) return
    setEditOnOpen(null)
    startEditing()
  }, [editOnOpen, artifactId, canEdit, setEditOnOpen, startEditing])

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
          ) : inBrowser ? (
            // The browser view is its own window: nothing else to show in it
            <Button type="button" variant="secondary" onClick={() => void window.electronAPI.closeWindow()}>
              <X /> {t('artifacts.browser.closeWindow')}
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
  const maker = otherAuthor(config.provenance?.person, memberId)
  // Who saved the version that an unsaved edit does not have: the agent, somebody else, or this person elsewhere
  const newer = versionList.find(v => v.n === current)
  const newerWriter = otherAuthor(newer?.person, memberId)
  const newerSavedBy = newer?.author !== 'user' ? t('artifacts.edit.conflict', { n: current })
    : newerWriter ? t('artifacts.edit.conflictPerson', { n: current, name: newerWriter })
      : t('artifacts.edit.conflictOther', { n: current })
  const byline = [
    // An artifact opened from someone's copy (ART-41) was not made by the person or their agent
    config.shared
      ? (config.shared.from ? t('artifacts.viewer.sharedBy', { name: config.shared.from }) : t('artifacts.viewer.sharedWithYou'))
      : config.origin === 'imported'
        ? t('artifacts.viewer.imported')
        : config.provenance?.createdBy === 'user' ? (maker ? t('artifacts.viewer.byName', { name: maker }) : t('artifacts.viewer.byYou')) : t('artifacts.viewer.byAgent'),
    updated ? t('artifacts.viewer.updatedAgo', { age: formatShortAge(updated) }) : null,
  ].filter(Boolean).join(' · ')

  const Renderer = renderer?.component
  const hasCheckResults = tab === 'checks' && Boolean(shown && (ChecksPanel || shown.version.check))
  // The detail tabs share a scroll viewport sized by the space below the toolbar.
  // Empty states fill it; long results and version lists scroll inside it.
  let tabContent: React.ReactNode
  if (tab === 'checks') {
    tabContent = ChecksPanel && shown
      ? <ChecksPanel workspaceId={activeWorkspaceId ?? ''} artifact={config} version={shown.version} />
      : <ArtifactChecks workspaceId={activeWorkspaceId ?? ''} artifactId={config.id} type={config.type} version={shown?.version} />
  } else if (tab === 'history') {
    tabContent = compare ? (
      <ArtifactCompare
        workspaceId={activeWorkspaceId ?? ''}
        artifact={config}
        versions={versionList}
        from={compare.from}
        to={compare.to}
        onChange={setCompare}
        onBack={() => setCompare(null)}
        theme={artifactTheme}
      />
    ) : (
      <ArtifactHistory
        artifact={config}
        versions={versionList}
        viewing={viewing}
        onOpen={(n) => { goToVersion(n); setTab('preview') }}
        onCompare={openCompare}
        onRestore={writable ? (n) => void restore(n) : undefined}
        restoring={restoring}
      />
    )
  } else if (tab === 'permissions' && hasPermissions) {
    tabContent = <ArtifactPermissions workspaceId={activeWorkspaceId ?? ''} artifact={config} declared={declared} page={askedPage} />
  }

  // The browser view draws the page at the Preview width chosen; Phone + desktop adds the desktop
  // beside it, scaled to fit (read-only: comments and edits are made on the phone's copy)
  const stagePaper = (paper: React.ReactElement, version: ArtifactVersion, text: string): React.ReactNode => {
    if (!inBrowser || fullscreen || !Renderer || showCode) return paper
    return (
      <ArtifactPreviewStage
        width={previewWidth}
        theme={artifactTheme}
        desktop={previewWidth === 'both' ? (
          <Renderer
            key={`desktop-${reloadStamp}`}
            workspaceId={activeWorkspaceId ?? ''}
            artifact={config}
            version={version}
            content={text}
            theme={artifactTheme}
            zoom={zoom}
            surface="viewer"
            isLatest={version.n === current}
          />
        ) : null}
      >
        {paper}
      </ArtifactPreviewStage>
    )
  }

  // A page or an app that runs keeps running behind the other tabs: what the person typed in it is still there
  // when they come back from Permissions, where the page itself sends them
  const keepsRunning = (config.type === 'html' || config.type === 'app') && !showCode
  const body = (
    <div
      ref={bodyRef}
      // In the side panel the artifact keeps the same 8px from the header as from the panel's edges.
      // min-w-0: in the preview's row (beside All comments) it would otherwise grow to its content's
      // width, so a design's canvas, as wide as its frames side by side, ran out of the viewer.
      className={cn('relative min-h-0 min-w-0 flex-1', fullscreen ? 'p-0' : inPanel ? 'p-2' : 'p-3')}
      data-artifact-theme={artifactTheme}
    >
      {tabContent && (
        <div
          className={cn('h-full overflow-auto px-1', hasCheckResults && 'pt-8')}
          role={hasCheckResults ? 'region' : undefined}
          aria-label={hasCheckResults ? t('artifacts.viewer.checksTab') : undefined}
          tabIndex={hasCheckResults ? 0 : undefined}
          data-testid={tab === 'checks' ? 'artifact-checks' : undefined}
          data-tab-scope={tab === 'checks' ? undefined : 'local'}
        >
          {tabContent}
        </div>
      )}
      {(!tabContent || keepsRunning) && (
      <div className={tabContent ? 'hidden' : 'contents'}>
      {state.kind === 'loading' ? (
        <div className="flex h-full items-center justify-center">
          <LoadingIndicator label={t('common.loading')} />
        </div>
      ) : edit && shown ? (
        <div
          key={edit.stamp}
          className={cn(
            'h-full w-full',
            editorKind === 'doc' && 'artifact-paper overflow-auto bg-[var(--art-paper)] text-[var(--art-ink)]',
            editorKind === 'doc' && !fullscreen && 'rounded-lg shadow-elev-1',
          )}
          data-art-theme={artifactTheme}
          data-testid="artifact-editor"
          data-artifact-type={config.type}
          data-edit-base={edit.base}
        >
          <ArtifactEditor
            workspaceId={activeWorkspaceId ?? ''}
            artifact={config}
            version={shown.version}
            start={edit.text}
            takesKeyboard={edit.takesKeyboard}
            theme={artifactTheme}
            isDark={isDark}
            surface={inPanel ? 'panel' : 'viewer'}
            Renderer={Renderer}
            onChange={onEditorChange}
          />
        </div>
      ) : state.kind === 'ready' && Renderer && shown && content !== null ? (
        <>
        {stagePaper(<div
          key={reloadStamp}
          ref={contentRef}
          className={cn(
            'artifact-paper relative h-full w-full overflow-auto bg-[var(--art-paper)] text-[var(--art-ink)]',
            fullscreen ? '' : 'rounded-lg shadow-elev-1',
          )}
          data-art-theme={artifactTheme}
          data-comment-mode={commentMode ? 'true' : undefined}
          data-testid="artifact-content"
          data-artifact-type={config.type}
          data-artifact-version={shown.version.n}
          data-artifact-view={sourceLanguage ? view : undefined}
        >
          <ArtifactExportGateProvider check={exportGate}>
            <ArtifactViewActionsContext.Provider value={viewActions}>
              {showCode && codeRenderer ? (
                // ART-68: an app's TSX, highlighted as code; Copy and Download give the same text
                <codeRenderer.component
                  workspaceId={activeWorkspaceId ?? ''}
                  artifact={{ ...config, language: sourceLanguage ?? undefined }}
                  version={shown.version}
                  content={content}
                  theme={artifactTheme}
                  zoom={zoom}
                  surface={inPanel ? 'panel' : 'viewer'}
                  isLatest={shown.version.n === current}
                />
              ) : (
                <Renderer
                  workspaceId={activeWorkspaceId ?? ''}
                  artifact={config}
                  version={shown.version}
                  content={content}
                  theme={artifactTheme}
                  zoom={zoom}
                  surface={inPanel ? 'panel' : 'viewer'}
                  isLatest={shown.version.n === current}
                  onEdit={writable && shown.version.n === current ? editArtifact : undefined}
                />
              )}
            </ArtifactViewActionsContext.Provider>
          </ArtifactExportGateProvider>
          {commentMode && (
            <ArtifactCommentPins artifact={config} shown={shown.version.n} contentRef={contentRef} focused={focusedComment} onFocus={focusComment} />
          )}
        </div>, shown.version, content)}
        {commentMode ? (
          <ArtifactCommentCapture
            workspaceId={activeWorkspaceId ?? ''}
            artifact={config}
            version={shown.version.n}
            contentRef={contentRef}
            boundsRef={bodyRef}
            besideSessionId={besideSessionId}
            focused={focusedComment}
            onFocus={(id) => (id ? focusComment(id) : setFocusedComment(null))}
            readOnly={!mayChange}
          />
        ) : (
          <ArtifactAskToChange
            workspaceId={activeWorkspaceId ?? ''}
            artifact={config}
            version={shown.version.n}
            isLatest={shown.version.n === current}
            contentRef={contentRef}
            boundsRef={bodyRef}
            besideSessionId={besideSessionId}
            active={editMode && canEditInPlace}
          />
        )}
        </>
      ) : (
        <ArtifactStateMessage state={state} typeLabel={config.type} onDownload={() => void download()} />
      )}
      </div>
      )}
    </div>
  )

  // Comment mode: All comments, a card over the content's top right on every surface (as the Coding
  // Agent's), so the creation never moves; Comment's ⌄ → Show all comments opens it, × hides it
  // One wrapper on every tab, whether the list shows or not: wrapping the body only while it
  // shows had React draw the creation again, so a page's frame reloaded at each Comment click
  const withComments = (
    <div className="relative flex min-h-0 flex-1">
      {body}
      {tab === 'preview' && commentMode && commentListOpen && (
        <ArtifactCommentsList
          workspaceId={activeWorkspaceId ?? ''}
          artifact={config}
          shown={viewing}
          besideSessionId={besideSessionId}
          focused={focusedComment}
          onFocus={focusComment}
          // The list closes by itself, leaving the pins (Show all comments brings it back)
          onClose={() => setCommentListOpen(false)}
          readOnly={!mayChange}
        />
      )}
    </div>
  )

  const nameControl = (
    nameDraft !== null ? (
      <Input
        ref={nameField}
        autoFocus
        value={nameDraft}
        onChange={e => setNameDraft(e.target.value)}
        onBlur={() => void commitRename()}
        enterKeyHint="done"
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
        className="titlebar-no-drag min-w-8 truncate rounded px-1 text-left text-label-lg font-semibold hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={t('artifacts.viewer.rename')}
        aria-label={t('artifacts.viewer.renameNamed', { name: config.name })}
        onClick={() => { if (writable) setNameDraft(config.name) }}
        disabled={!writable}
        data-testid="artifact-name"
      >
        {config.name}
      </button>
    )
  )

  // The full page's More menu; crowded, the ⋯ menu that takes over the row's tools lists them too.
  // Edit by hand and Rename keep the keyboard in what they open (keepMenuFocus, on both menus).
  const moreMenuItems = (
    <>
      {canEdit && (
        <StyledDropdownMenuItem onClick={() => { keepMenuFocus.chose(); startEditing() }} data-testid="artifact-edit-by-hand">
          <FilePen />
          {t('artifacts.edit.byHand')}
        </StyledDropdownMenuItem>
      )}
      {writable && (
        <>
          <StyledDropdownMenuItem onClick={rename}>
            <Pencil />
            {t('artifacts.viewer.rename')}
          </StyledDropdownMenuItem>
          <StyledDropdownMenuItem onClick={() => void duplicate()}>
            <CopyPlus />
            {t('artifacts.viewer.duplicate')}
          </StyledDropdownMenuItem>
          <StyledDropdownMenuSeparator />
        </>
      )}
      {mayChange && (
        <StyledDropdownMenuItem variant="destructive" onClick={() => setConfirmingDelete(true)}>
          <Trash2 />
          {t('artifacts.viewer.delete')}
        </StyledDropdownMenuItem>
      )}
    </>
  )

  const openInBrowser = () => void openArtifactInBrowser(activeWorkspaceId, { id: config.id, ...(chosen ? { version: chosen } : {}), name: config.name })

  // The side panel's header: the width below which its less used tools move into one ⋯ menu, so that Close stays
  // in the panel. The source switch and Permissions take room of their own.
  const panelCrowdedBelow = (['md', 'lg', 'xl'] as const)[Number(!!sourceLanguage) + Number(hasPermissions)]!
  const toggleHistory = () => { setCompare(null); setTab(tab === 'history' ? 'preview' : 'history') }
  const togglePermissions = () => setTab(tab === 'permissions' ? 'preview' : 'permissions')

  return (
    <div className="flex h-full min-w-0 flex-col" onKeyDown={onSaveKey} data-testid="artifact-view" data-surface={surface} data-tab-scope="local" data-artifact-id={config.id} data-renderer={renderer ? 'registered' : 'none'}>
      {/* Header: back, icon, name, versions, byline, actions (the browser view: its own toolbar) */}
      {inBrowser ? (
        <ArtifactBrowserToolbar
          title={(
            <>
              {/* The type in its tinted tile, as on the creation's card */}
              <span
                aria-hidden
                data-art-theme={isDark ? 'dark' : 'light'}
                className="grid size-8 shrink-0 place-items-center rounded-lg"
                style={{ color: artifactTypeTint(config.type), background: `color-mix(in oklab, ${artifactTypeTint(config.type)} 14%, transparent)` }}
                data-testid="artifact-browser-type"
              >
                <TypeIcon className="size-[18px]" />
              </span>
              {nameControl}
              {sourceLanguage && <ArtifactSourceSwitch view={view} onChange={chooseView} disabled={editing} />}
            </>
          )}
          versions={{
            choices: versionChoices(versionList, current, viewing, t, memberId),
            viewing,
            onPick: (n) => { setCompare(null); setTab('preview'); goToVersion(n) },
            disabled: editing,
          }}
          comments={{
            available: showsComments,
            active: commentMode,
            count: openCommentCount(config, viewing),
            listOpen: commentListOpen,
            disabled: editing,
            onToggle: toggleComments,
            onToggleList: toggleCommentList,
          }}
          edit={{ available: canEditInPlace, active: editMode, onToggle: pressEdit, ...(canEdit ? { byHand: startEditing } : {}) }}
          exportItems={(canDownload || exporters.length > 0) ? (
            <ArtifactExportMenuItems
              parts={STYLED_EXPORT_MENU_PARTS}
              artifact={config}
              exporters={exporters}
              download={canDownload && !downloadExportFormat(config.type) ? { extension: artifactDownloadExtension(config.type, config.language), run: () => void download() } : undefined}
              disabled={content === null}
              onExport={(id, destination) => void runExport(id, destination)}
              {...shareMenu}
            />
          ) : null}
          theme={{
            value: (themeOverride ?? 'follow') as BrowserThemeChoice,
            onChange: (value) => setThemeOverride(value === 'follow' ? null : value),
          }}
          width={{ value: previewWidth, onChange: (value) => { setPreviewWidth(value); setTab('preview') }, disabled: showCode }}
          compare={{
            choices: compareChoices(versionList, viewing).map(n => {
              const version = versionList.find(v => v.n === n)
              return { n, label: version ? versionCaption(version, current, t, memberId) : t('artifacts.browser.versionOption', { n }) }
            }),
            onCompare: (n) => { setChosen(null); setCompare(comparePair(viewing, n)); setTab('history') },
          }}
          restore={{ state: restoreState(viewing, current, writable), busy: restoring !== null, onRestore: () => void restore(viewing) }}
          tab={{
            current: tab,
            permissions: hasPermissions,
            disabled: editing,
            onChange: (next) => { setCompare(null); setTab(next) },
          }}
          tools={{
            onCopy: () => void copyContent(),
            copyDisabled: content === null,
            ...(canDownload ? { onDownload: () => void download() } : {}),
            ...(sessionId ? { onOpenInChat: openInChat } : {}),
            pinned: Boolean(config.pinned),
            ...(mayChange ? { onTogglePin: () => void togglePin() } : {}),
            onFullscreen: () => void enterFullscreen(),
          }}
          onReload={() => { setChangeStamp(n => n + 1); setReloadStamp(n => n + 1) }}
        />
      ) : (
      // The full page's title row keeps the window's top-right corner free for the title-bar controls
      // (PanelHeaderRow); crowded, Edit and Comment drop their labels, then the tools after them move
      // into one ⋯ menu with the More entries. The side panel's header sits under its page's title
      // row: no corner to keep, no leading inset.
      <PanelHeaderRow
        titleRow={!inPanel}
        className={cn('px-2.5 @max-mobile/shell:px-1.5', inPanel ? 'h-11 border-b border-subtle' : 'h-12')}
        contentClassName={inPanel ? 'gap-1' : 'gap-1.5'}
      >
        {!inPanel && <IconButton icon={<ArrowLeft />} aria-label={t('artifacts.viewer.backToGallery')} tooltip onClick={goToGallery} />}
        <TypeIcon className="size-4 shrink-0 text-secondary" aria-hidden />
        {nameControl}

        {/* Versions: arrows move between them; the arrow keys too while the control has focus. On a phone they stand under
            History alone: with them in the row its ⋯ menu stood past the edge, and the name was one letter */}
        <div
          role="group"
          aria-label={t('artifacts.viewer.versions')}
          className={cn('flex shrink-0 items-center', HEADER_HIDE_BELOW[inPanel ? 'xs' : 'sm'])}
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
          <span className={cn('px-1 text-label-sm tabular-nums text-secondary', inPanel && HEADER_HIDE_BELOW.sm)} aria-live="polite" data-testid="artifact-version-label">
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
        {sourceLanguage && (
          <ArtifactSourceSwitch view={view} onChange={chooseView} disabled={editing} compact={inPanel} />
        )}
        {!inPanel && (
          <span className="hidden min-w-0 truncate text-label-sm text-tertiary @[38.75rem]/header:inline" data-testid="artifact-byline">
            {byline}
          </span>
        )}

        {inPanel ? (
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            {showsComments && (
<CommentSplit
                active={commentMode}
                count={openCommentCount(config, viewing)}
                listOpen={commentListOpen}
                disabled={editing}
                label={false}
                onToggle={toggleComments}
                onToggleList={toggleCommentList}
                ids={APP_COMMENT_SPLIT_IDS}
              />
            )}
            {canEditInPlace && (
              <IconButton
                icon={<PenLine />}
                aria-label={t('artifacts.edit.edit')}
                aria-pressed={editMode}
                tooltip
                onClick={pressEdit}
                className={cn(editMode && 'bg-accent-tint text-accent hover:bg-accent-tint')}
                data-testid="artifact-edit"
              />
            )}
            {/* Crowded, these leave the row for the ⋯ menu after them: Open full page and Close always show */}
            <div className={cn('contents', HEADER_HIDE_BELOW[panelCrowdedBelow])}>
              {canEdit && <EditByHandMenu onEditByHand={startEditing} />}
              <IconButton
                icon={<History />}
                aria-label={t('artifacts.history.tab')}
                aria-pressed={tab === 'history'}
                tooltip
                disabled={editing}
                onClick={toggleHistory}
              />
              {hasPermissions && (
                <IconButton
                  icon={<ShieldCheck />}
                  aria-label={t('artifacts.capabilities.tab')}
                  aria-pressed={tab === 'permissions'}
                  tooltip
                  onClick={togglePermissions}
                  data-testid="artifact-permissions-toggle"
                />
              )}
              <IconButton icon={<Copy />} aria-label={t('artifacts.viewer.copy')} tooltip disabled={content === null} onClick={() => void copyContent()} />
              {canDownload && <IconButton icon={<Download />} aria-label={t('artifacts.viewer.download')} tooltip onClick={() => void download()} />}
              <IconButton icon={<Globe />} aria-label={t('artifacts.browser.open')} tooltip onClick={openInBrowser} data-testid="artifact-open-in-browser" />
            </div>
            <PanelHeaderOverflowMenu
              showBelow={panelCrowdedBelow}
              onCloseAutoFocus={keepMenuFocus.onCloseAutoFocus}
              items={[
                ...(canEdit ? [{ key: 'by-hand', icon: <FilePen />, label: t('artifacts.edit.byHand'), onSelect: () => { keepMenuFocus.chose(); startEditing() } }] : []),
                { key: 'history', icon: <History />, label: t('artifacts.history.tab'), onSelect: toggleHistory, disabled: editing },
                ...(hasPermissions ? [{ key: 'permissions', icon: <ShieldCheck />, label: t('artifacts.capabilities.tab'), onSelect: togglePermissions }] : []),
                { key: 'copy', icon: <Copy />, label: t('artifacts.viewer.copy'), onSelect: () => void copyContent(), disabled: content === null },
                ...(canDownload ? [{ key: 'download', icon: <Download />, label: t('artifacts.viewer.download'), onSelect: () => void download() }] : []),
                { key: 'browser', icon: <Globe />, label: t('artifacts.browser.open'), onSelect: openInBrowser },
              ]}
            />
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
          {canEditInPlace && (
            <button
              type="button"
              aria-pressed={editMode}
              title={t('artifacts.browser.editTitle')}
              onClick={pressEdit}
              className={cn(
                'titlebar-no-drag inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[0.8125rem] font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4',
                editMode ? 'bg-accent-tint text-accent hover:bg-accent-tint' : 'text-foreground hover:bg-fill-hover',
                HEADER_ICON_ONLY_BELOW['2xl'],
              )}
              data-testid="artifact-edit"
            >
              <PenLine aria-hidden />
              <span className={HEADER_VISUALLY_HIDE_BELOW['2xl']}>{t('artifacts.edit.edit')}</span>
            </button>
          )}
          {showsComments && (
<CommentSplit
              active={commentMode}
              count={openCommentCount(config, viewing)}
              listOpen={commentListOpen}
              disabled={editing}
              label={true}
              crowded={{ toggle: '@max-2xl/header:pl-2 @max-2xl/header:pr-1.5', label: HEADER_VISUALLY_HIDE_BELOW['2xl'] }}
              onToggle={toggleComments}
              onToggleList={toggleCommentList}
              ids={APP_COMMENT_SPLIT_IDS}
            />
          )}
          {/* Crowded, these leave the row for the ⋯ menu after them */}
          <div className={cn('contents', HEADER_HIDE_BELOW.xl)}>
            <IconButton icon={<Copy />} aria-label={t('artifacts.viewer.copy')} tooltip disabled={content === null} onClick={() => void copyContent()} />
            {canDownload && <IconButton icon={<Download />} aria-label={t('artifacts.viewer.download')} tooltip onClick={() => void download()} />}
            {(canDownload || exporters.length > 0) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton icon={<Upload />} aria-label={t('artifacts.viewer.export')} tooltip data-testid="artifact-export-menu" />
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="end">
                <ArtifactExportMenuItems
                  parts={STYLED_EXPORT_MENU_PARTS}
                  artifact={config}
                  exporters={exporters}
                  download={canDownload && !downloadExportFormat(config.type) ? { extension: artifactDownloadExtension(config.type, config.language), run: () => void download() } : undefined}
                  disabled={content === null}
                  onExport={(id, destination) => void runExport(id, destination)}
                  {...shareMenu}
                />
              </StyledDropdownMenuContent>
            </DropdownMenu>
            )}
            <IconButton icon={<Globe />} aria-label={t('artifacts.browser.open')} tooltip onClick={openInBrowser} data-testid="artifact-open-in-browser" />
            {sessionId && (
              <IconButton icon={<MessageSquare />} aria-label={t('artifacts.viewer.openInChat')} tooltip onClick={openInChat} />
            )}
            {mayChange && (
              <>
                <IconButton
                  icon={config.pinned ? <PinOff /> : <Pin />}
                  aria-label={config.pinned ? t('artifacts.viewer.unpin') : t('artifacts.viewer.pin')}
                  aria-pressed={Boolean(config.pinned)}
                  tooltip
                  onClick={() => void togglePin()}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton icon={<MoreHorizontal />} aria-label={t('common.more')} data-testid="artifact-more-actions" />
                  </DropdownMenuTrigger>
                  <StyledDropdownMenuContent align="end" onCloseAutoFocus={keepMenuFocus.onCloseAutoFocus}>
                    {moreMenuItems}
                  </StyledDropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </div>
          <PanelHeaderOverflowMenu
            showBelow="xl"
            onCloseAutoFocus={keepMenuFocus.onCloseAutoFocus}
            items={[
              { key: 'copy', icon: <Copy />, label: t('artifacts.viewer.copy'), onSelect: () => void copyContent(), disabled: content === null },
              ...(canDownload ? [{ key: 'download', icon: <Download />, label: t('artifacts.viewer.download'), onSelect: () => void download() }] : []),
              { key: 'browser', icon: <Globe />, label: t('artifacts.browser.open'), onSelect: openInBrowser },
              ...(sessionId ? [{ key: 'chat', icon: <MessageSquare />, label: t('artifacts.viewer.openInChat'), onSelect: openInChat }] : []),
              ...(mayChange ? [{
                key: 'pin',
                icon: config.pinned ? <PinOff /> : <Pin />,
                label: config.pinned ? t('artifacts.viewer.unpin') : t('artifacts.viewer.pin'),
                onSelect: () => void togglePin(),
              }] : []),
            ]}
          >
            {(canDownload || exporters.length > 0) && (
              <>
                <StyledDropdownMenuSeparator />
                <ArtifactExportMenuItems
                  parts={STYLED_EXPORT_MENU_PARTS}
                  artifact={config}
                  exporters={exporters}
                  download={canDownload && !downloadExportFormat(config.type) ? { extension: artifactDownloadExtension(config.type, config.language), run: () => void download() } : undefined}
                  disabled={content === null}
                  onExport={(id, destination) => void runExport(id, destination)}
                  {...shareMenu}
                />
              </>
            )}
            {mayChange && <StyledDropdownMenuSeparator />}
            {moreMenuItems}
          </PanelHeaderOverflowMenu>
        </div>
        )}
      </PanelHeaderRow>
      )}

      {/* The browser view's History, Checks or Permissions: named, with the way back to the creation */}
      {inBrowser && tab !== 'preview' && (
        <div className="flex h-9 shrink-0 items-center gap-2 px-3" data-testid="artifact-browser-tab-bar">
          <Button type="button" variant="ghost" className="h-7 px-2 text-label-sm" onClick={() => { setCompare(null); setTab('preview') }}>
            <ArrowLeft /> {t('artifacts.browser.backToCreation')}
          </Button>
          <span className="text-label-sm font-medium text-foreground" role="heading" aria-level={2}>
            {tab === 'history' ? t('artifacts.history.tab') : tab === 'permissions' ? t('artifacts.capabilities.tab') : t('artifacts.viewer.checksTab')}
          </span>
        </div>
      )}

      {/* Toolbar: Preview / Checks, theme, zoom, fullscreen (the full page only) */}
      {!inPanel && !inBrowser && (
      <div className="flex h-10 shrink-0 items-center gap-1 px-3">
        <div role="tablist" aria-label={t('artifacts.viewer.viewTabs')} className="flex items-center gap-0.5">
          {(hasPermissions ? (['preview', 'history', 'checks', 'permissions'] as const) : (['preview', 'history', 'checks'] as const)).map(id => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-disabled={editing && id !== 'preview'}
              onClick={() => { if (!editing) setTab(id) }}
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
          <IconButton icon={<Maximize2 />} aria-label={t('artifacts.viewer.fullscreen')} tooltip onClick={enterFullscreen} />
        </div>
      </div>
      )}

      {edit && (
        <div
          role="toolbar"
          aria-label={t('artifacts.edit.barLabel')}
          className="mx-3 my-1 flex flex-wrap items-center gap-2 rounded-md bg-foreground/5 px-3 py-1.5 text-label-sm text-foreground"
          data-testid="artifact-edit-bar"
          data-dirty={editIsDirty(edit) ? 'true' : 'false'}
        >
          <PenLine className="size-3.5 text-secondary" aria-hidden />
          <span className="min-w-0 flex-1 truncate" aria-live="polite" data-testid="artifact-edit-status">
            {confirmingCancel
              ? t('artifacts.edit.discardConfirm')
              : !editIsDirty(edit)
                ? t('artifacts.edit.editing', { n: edit.base })
                : draftSavedAt !== null && lastDraft.current === edit.text
                  ? t('artifacts.edit.draftSaved')
                  : t('artifacts.edit.unsaved')}
          </span>
          {confirmingCancel ? (
            <>
              <Button type="button" variant="ghost" className="h-7" onClick={() => setConfirmingCancel(false)}>
                {t('artifacts.edit.keepEditing')}
              </Button>
              <Button type="button" variant="destructive" className="h-7" onClick={() => void leaveEditing()} data-testid="artifact-edit-discard">
                {t('artifacts.edit.discard')}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" className="h-7" disabled={editBusy} onClick={cancelEdit} data-testid="artifact-edit-cancel">
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                className="h-7"
                disabled={editBusy || afterNewVersion === 'conflict'}
                onClick={() => void saveEdit()}
                data-testid="artifact-edit-save"
              >
                {t('artifacts.edit.save')}
              </Button>
            </>
          )}
        </div>
      )}

      {edit && editError && (
        <div
          role="alert"
          className="mx-3 my-1 flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-1.5 text-label-sm text-foreground"
          data-testid="artifact-edit-error"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
          <div className="min-w-0 flex-1">
            <span className="font-medium">{t('artifacts.edit.notSaved')}</span>
            <pre className="m-0 mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[0.75rem] leading-snug">{editError}</pre>
          </div>
          <IconButton icon={<X />} aria-label={t('artifacts.edit.dismissError')} tooltip onClick={() => setEditError(null)} />
        </div>
      )}

      {edit && afterNewVersion === 'conflict' && (
        <div
          role="alert"
          className="mx-3 my-1 flex flex-wrap items-center gap-2 rounded-md bg-info/10 px-3 py-1.5 text-label-sm text-foreground"
          data-testid="artifact-edit-conflict"
        >
          <AlertTriangle className="size-3.5 text-info" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="font-medium">{newerSavedBy}</span>{' '}
            <span className="text-secondary">{t('artifacts.edit.conflictDescription')}</span>
          </span>
          <Button type="button" variant="secondary" className="h-7" disabled={editBusy} onClick={() => void mergeEdit()} data-testid="artifact-edit-merge">
            {t('artifacts.edit.merge')}
          </Button>
          <Button type="button" variant="secondary" className="h-7" disabled={editBusy} onClick={() => void keepMine()} data-testid="artifact-edit-keep-mine">
            {t('artifacts.edit.keepMine')}
          </Button>
          <Button type="button" variant="ghost" className="h-7" disabled={editBusy} onClick={() => void leaveEditing()} data-testid="artifact-edit-discard-mine">
            {t('artifacts.edit.discardMine')}
          </Button>
        </div>
      )}

      {/* #550: a copy never carries the rows its page kept (they can be private): say so, so the empty page is not taken for a broken one */}
      {(config.shared?.rowsLeftOut ?? 0) > 0 && !edit && (
        <div
          role="status"
          className="mx-3 my-1 flex items-center gap-2 rounded-md bg-info/10 px-3 py-1.5 text-label-sm text-foreground"
          data-testid="artifact-rows-left-out"
        >
          <Info className="size-3.5 shrink-0 text-info" aria-hidden />
          <span className="min-w-0 flex-1">{t('artifacts.viewer.rowsLeftOut', { count: config.shared!.rowsLeftOut })}</span>
        </div>
      )}

      {banner !== null && !edit && (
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

      {fullscreen ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('artifacts.viewer.fullscreenNamed', { name: config.name })}
          className="fixed inset-0 z-fullscreen flex flex-col bg-[var(--art-paper)] text-[var(--art-ink)]"
          data-art-theme={artifactTheme}
          data-testid="artifact-fullscreen"
        >
          <div className="flex h-12 shrink-0 items-center justify-end gap-1 px-3">
            <IconButton
              icon={artifactTheme === 'dark' ? <Sun /> : <Moon />}
              className="text-[var(--art-ink)] hover:text-[var(--art-ink)] hover:bg-[var(--art-well)] active:bg-[var(--art-well)]"
              aria-label={artifactTheme === 'dark' ? t('artifacts.viewer.showLight') : t('artifacts.viewer.showDark')}
              tooltip
              onClick={() => setThemeOverride(artifactTheme === 'dark' ? 'light' : 'dark')}
            />
            <Button variant="ghost" size="sm" className="text-[var(--art-ink)]" aria-label={t('artifacts.viewer.exitFullscreen')} autoFocus onClick={() => setFullscreen(false)}>
              <Minimize2 aria-hidden />
              {t('artifacts.viewer.exitFullscreen')}
            </Button>
          </div>
          {withComments}
        </div>,
        document.body,
      ) : withComments}

      <DeleteArtifactDialog
        artifactName={confirmingDelete ? config.name : null}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setConfirmingDelete(false)}
      />
    </div>
  )
}

/**
 * ART-68: Preview / Code for a type whose content builds into what the viewer draws (an app): two
 * pressed-state buttons in the header, in the viewer and the side panel.
 */
function ArtifactSourceSwitch({ view, onChange, disabled, compact }: { view: 'preview' | 'code'; onChange: (view: 'preview' | 'code') => void; disabled?: boolean; compact?: boolean }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('artifacts.app.viewSwitch')} className="flex shrink-0 items-center gap-0.5 rounded-md bg-foreground/5 p-0.5" data-testid="artifact-view-switch">
      {(['preview', 'code'] as const).map(id => {
        const label = id === 'preview' ? t('artifacts.app.preview') : t('artifacts.app.code')
        const Icon = id === 'preview' ? Eye : Code2
        return (
          <button
            key={id}
            type="button"
            aria-pressed={view === id}
            // The side panel's header is narrow: icons there, named for screen readers and on hover
            aria-label={compact ? label : undefined}
            title={compact ? label : undefined}
            disabled={disabled}
            onClick={() => onChange(id)}
            data-testid={`artifact-view-${id}`}
            className={cn(
              'titlebar-no-drag flex h-6 items-center rounded text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
              compact ? 'w-6 justify-center' : 'px-2',
              view === id ? 'bg-background font-medium text-foreground shadow-minimal' : 'text-secondary hover:text-foreground',
            )}
          >
            {compact ? <Icon className="size-3.5" aria-hidden /> : label}
          </button>
        )
      })}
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
