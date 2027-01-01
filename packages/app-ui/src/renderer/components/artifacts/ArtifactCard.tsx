/**
 * The artifact card under a reply (ART-21, #254).
 *
 * One card for each artifact a turn made or changed (`turnArtifactCards`): its type icon in a well
 * tinted per type, the name, "Created" or "Version 3" (with "newer v4 available" when the artifact
 * moved on), a one-line description, a small live preview of the version that turn produced, and
 * Open (beside the chat in the side panel, ART-22), Open full page (ART-16), Download
 * and a menu (Copy, Export, Show in Artifacts, Rename).
 *
 * The card is drawn from the tool's recorded result (`message.artifact`), so it is the same live,
 * after a reload and after a restart; what it says about the artifact now comes from the store.
 * While the call still runs it shows the name with "Writing…". An artifact deleted since says
 * "Deleted" with no actions; a version whose file is gone says it cannot be read.
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AlertTriangle, Copy, Download, FolderOpen, Globe, Maximize2, MoreHorizontal, Pencil, Pin, PinOff } from 'lucide-react'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import type { TurnArtifactCard } from '@nexgile/ui'
import { artifactDownloadExtension, useArtifactRenderer } from '@nexgile/ui/artifacts/registry'
import { useArtifactTheme } from '@nexgile/ui/artifacts'
import { useAppShellContext } from '@/context/AppShellContext'
import { useTheme } from '@/hooks/useTheme'
import { useArtifactPaperTheme } from '@/hooks/useArtifactPaperTheme'
import { artifactsAtom, artifactsLoadedAtom } from '@/atoms/artifacts'
import { gotNoAnswer } from '@/lib/kept-read'
import { navigate, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
} from '@/components/ui/styled-dropdown'
import { artifactTypeIcon, artifactTypeTint } from './artifact-icons'
import { allowedArtifactExportersFor, downloadedExtension, downloadExportFormat, runArtifactExport } from './artifact-exporters'
import { ArtifactExportMenuItems } from './ArtifactExportMenu'
import { useArtifactShareMenu } from './useArtifactShareMenu'
import { STYLED_EXPORT_MENU_PARTS, copyArtifactToClipboard } from './artifact-export-ui'
import type { ArtifactExportDestination } from '@nexgile/shared/artifacts/export-formats'
import { useArtifactsPolicy } from '@/hooks/useArtifactsPolicy'
import { useArtifactRights } from '@/hooks/useArtifactRights'
import { isExportFormatAllowed } from '@nexgile/shared/artifacts/policy'
import { artifactFileName, cardLeftFindings } from './artifact-view-model'
import { isValidArtifactName } from './save-as-artifact-model'
import { ArtifactPanelContext, openArtifact, openArtifactInBrowser, openArtifactPage } from './artifact-open'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

/** The version a card shows, read once per artifact and version, and again when a fix pass replaced it. */
type CardContent =
  | { status: 'loading' }
  | { status: 'ready'; version: ArtifactVersion; content: string }
  | { status: 'unreadable' }
  | { status: 'gone' }

/** First lines a text preview keeps. */
const PREVIEW_LINES = 8

function useCardContent(workspaceId: string | null | undefined, id: string, version: number, deleted: boolean, revisedAt?: string | null): CardContent {
  const [state, setState] = React.useState<CardContent>({ status: 'loading' })
  const shownKey = React.useRef<string | null>(null)
  // What the agent's passes left is recorded just after the write: read the version again then
  const [checked, setChecked] = React.useState(0)
  React.useEffect(() => {
    if (!workspaceId || deleted) return
    const off = window.electronAPI.onArtifactsChanged((_ws, event) => {
      if (event.id === id && event.version === version && event.change === 'checked') setChecked(n => n + 1)
    })
    return () => { if (typeof off === 'function') off() }
  }, [workspaceId, id, version, deleted])
  React.useEffect(() => {
    if (!workspaceId || deleted) return
    let stale = false
    // A fix pass folded into the version: the old preview stays until the new one is read
    const key = `${workspaceId}:${id}:${version}`
    if (shownKey.current !== key) setState({ status: 'loading' })
    shownKey.current = key
    window.electronAPI
      .getArtifactVersion(workspaceId, id, version)
      .then(result => {
        if (stale) return
        if ('error' in result) setState({ status: 'unreadable' })
        else setState({ status: 'ready', version: result.version, content: result.content })
      })
      .catch(() => {
        if (!stale) setState({ status: 'gone' })
      })
    return () => {
      stale = true
    }
  }, [workspaceId, id, version, deleted, revisedAt, checked])
  return state
}

/** The artifact as the store has it now: undefined while loading, null once it is gone. */
function useCardArtifact(workspaceId: string | null | undefined, id: string): ArtifactConfig | null | undefined {
  const list = useAtomValue(artifactsAtom)
  const loaded = useAtomValue(artifactsLoadedAtom)
  const fromList = list.find(a => a.id === id)
  // A card can be drawn before the list loads, or for an artifact made in another window: read it once
  const [direct, setDirect] = React.useState<ArtifactConfig | null | undefined>(undefined)
  React.useEffect(() => {
    if (!workspaceId || fromList) return
    let stale = false
    window.electronAPI
      .getArtifact(workspaceId, id)
      .then(config => { if (!stale) setDirect(config ?? null) })
      // No answer says nothing about the creation: read again once the list is there
      .catch((err: unknown) => { if (!stale && !gotNoAnswer(err)) setDirect(null) })
    return () => { stale = true }
  }, [workspaceId, id, fromList, loaded, list.length])
  if (fromList) return fromList
  return direct
}

export interface ArtifactCardProps {
  card: TurnArtifactCard
  /**
   * ART-25: the compact card of a report or a thread's pane: the icon, name, type and version with
   * the same actions, without the description and the preview.
   */
  compact?: boolean
}

export function ArtifactCard({ card, compact }: ArtifactCardProps) {
  if (card.kind === 'writing') return <WritingArtifactCard card={card} />
  return <SavedArtifactCard card={card} compact={compact} />
}

function TypeWell({ type, dimmed }: { type: string; dimmed?: boolean }) {
  const { isDark } = useTheme()
  const Icon = artifactTypeIcon(type)
  const tint = artifactTypeTint(type)
  return (
    <div
      aria-hidden
      data-art-theme={isDark ? 'dark' : 'light'}
      className={cn('flex size-9 shrink-0 items-center justify-center rounded-md', dimmed && 'opacity-50')}
      style={{ color: tint, background: `color-mix(in oklab, ${tint} 14%, transparent)` }}
      data-testid="artifact-card-icon"
    >
      <Icon className="size-[18px]" />
    </div>
  )
}

function WritingArtifactCard({ card }: { card: Extract<TurnArtifactCard, { kind: 'writing' }> }) {
  const { t } = useTranslation()
  useArtifactTheme()
  const type = card.type ?? 'doc'
  const name = card.name ?? t('artifacts.card.untitled')
  return (
    <article
      className="my-1.5 overflow-hidden rounded-lg bg-raised shadow-elev-1"
      data-testid="artifact-card"
      data-state="writing"
      aria-busy="true"
      aria-label={t('artifacts.card.writingLabel', { name })}
    >
      <div className="flex items-center gap-3 p-3">
        <TypeWell type={type} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-copy font-medium text-foreground" data-testid="artifact-card-name">{name}</div>
          <div className="text-label-sm text-tertiary animate-shimmer-text" data-testid="artifact-card-status">
            {t('artifacts.card.writing')}
          </div>
        </div>
      </div>
      <div className="mx-3 mb-3 h-16 rounded-md animate-shimmer-loading bg-foreground/5" />
    </article>
  )
}

function SavedArtifactCard({ card, compact }: { card: Extract<TurnArtifactCard, { kind: 'ref' }>; compact?: boolean }) {
  const { t, i18n } = useTranslation()
  useArtifactTheme()
  const { activeWorkspaceId } = useAppShellContext()
  const config = useCardArtifact(activeWorkspaceId, card.id)
  const deleted = config === null
  // The card follows its version's fix passes, which replace it in place (`currentRevisedAt`)
  const revisedAt = config && config.currentVersion === card.version ? config.currentRevisedAt ?? null : null
  const shown = useCardContent(activeWorkspaceId, card.id, card.version, deleted, revisedAt)
  const gone = deleted || shown.status === 'gone'
  const unreadable = !gone && shown.status === 'unreadable'

  const name = config?.name ?? card.name ?? card.id
  const type = config?.type ?? card.type ?? 'doc'
  const typeLabel = t(`artifacts.type.${type}`, { defaultValue: type })
  const current = config?.currentVersion ?? card.version
  const newer = !gone && current > card.version ? current : null
  const content = shown.status === 'ready' ? shown.content : null
  const left = gone ? null : cardLeftFindings(shown.status === 'ready' ? shown.version : null)
  const leftText = left
    ? t('artifacts.card.left', {
        kinds: new Intl.ListFormat(i18n.language || 'en', { type: 'conjunction' }).format(left.labels.map(label => t(`artifacts.card.leftKind.${label}`))),
      })
    : null

  const versionText = gone
    ? t('artifacts.card.deleted')
    : newer
      ? t('artifacts.card.newerAvailable', { version: card.version, latest: newer })
      : card.action === 'created' && card.version === 1
        ? t('artifacts.card.created')
        : t('artifacts.card.version', { version: card.version })

  const [renaming, setRenaming] = React.useState(false)
  const panel = React.useContext(ArtifactPanelContext)

  // The card's version; the latest one is followed in the panel, so an update shows in place
  const open = React.useCallback(() => {
    if (gone) return
    openArtifact({ id: card.id, ...(newer ? { version: card.version } : {}) }, panel)
  }, [gone, card.id, card.version, newer, panel])

  const openPage = React.useCallback(() => {
    if (gone) return
    openArtifactPage({ id: card.id, version: card.version })
  }, [gone, card.id, card.version])

  // ART-36: Copy and Download go through the secret check (Copy: Markdown, source or a PNG)
  const copy = React.useCallback(async () => {
    if (content === null || !activeWorkspaceId) return
    try {
      await copyArtifactToClipboard(activeWorkspaceId, card.id, card.version)
      toast.success(t('artifacts.viewer.copied'))
    } catch (err) {
      toast.error(t('artifacts.viewer.copyFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [content, activeWorkspaceId, card.id, card.version, t])

  const extension = artifactDownloadExtension(type, config?.language)
  const download = React.useCallback(async () => {
    if (content === null || !activeWorkspaceId) return
    // A page as the offline page, a sheet as a workbook: a file that opens elsewhere (`downloadExportFormat`)
    const asExport = downloadExportFormat(type)
    if (asExport) {
      await runArtifactExport({ workspaceId: activeWorkspaceId, artifact: { id: card.id, type: type as ArtifactConfig['type'] }, version: card.version, format: asExport, destination: 'download' })
      return
    }
    try {
      const checked = await window.electronAPI.copyArtifact(activeWorkspaceId, card.id, card.version, 'source')
      const saved = await window.electronAPI.saveTextFile({
        defaultFileName: artifactFileName(name, extension),
        content: 'text' in checked ? checked.text : content,
        title: t('artifacts.viewer.download'),
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      })
      if (saved) toast.success(t('artifacts.viewer.downloaded'), { description: saved.filePath })
    } catch (err) {
      toast.error(t('artifacts.viewer.downloadFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [content, activeWorkspaceId, card.id, card.version, type, name, extension, t])

  // ART-37: the formats the policy offers; read-only while artifacts are off
  const policy = useArtifactsPolicy()
  const { mayChange, mayExport, mayWrite } = useArtifactRights()
  const exporters = mayExport ? allowedArtifactExportersFor(type, policy, config?.language, content) : []
  // Where Download is an export, the workspace builds the file
  const canDownload = isExportFormatAllowed(policy, downloadedExtension(type, config?.language)) && (mayExport || !downloadExportFormat(type))
  const writable = mayWrite(type)
  // ART-41: Send a copy… and Publish to Claude, of the version the card shows
  const shareMenu = useArtifactShareMenu(activeWorkspaceId, config, card.version)
  const runExport = React.useCallback(async (exporterId: string, destination: ArtifactExportDestination = 'download') => {
    if (!activeWorkspaceId || !config || shown.status !== 'ready') return
    const exporter = exporters.find(e => e.id === exporterId)
    if (!exporter) return
    try {
      await exporter.run({ workspaceId: activeWorkspaceId, artifact: config, version: shown.version, content: shown.content, destination })
    } catch (err) {
      toast.error(t('toast.exportFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, config, shown, exporters, t])

  const togglePin = React.useCallback(async () => {
    if (!activeWorkspaceId || !config) return
    try {
      await window.electronAPI.pinArtifact(activeWorkspaceId, config.id, !config.pinned)
    } catch (err) {
      toast.error(t('artifacts.viewer.pinFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, config, t])

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      open()
    }
  }

  const status = gone ? 'deleted' : unreadable ? 'unreadable' : shown.status === 'loading' ? 'loading' : 'ready'

  return (
    <article
      tabIndex={0}
      className={cn(
        'group/artifact-card overflow-hidden rounded-lg bg-raised shadow-elev-1 outline-none',
        compact ? 'my-0' : 'my-1.5',
        'focus-visible:ring-2 focus-visible:ring-accent',
      )}
      data-testid="artifact-card"
      data-artifact-id={card.id}
      data-artifact-version={card.version}
      data-state={status}
      data-compact={compact || undefined}
      aria-label={t('artifacts.card.label', { name, type: typeLabel, status: versionText })}
      onKeyDown={onKeyDown}
    >
      <div className={cn('flex gap-3', compact ? 'items-center p-2' : 'items-start p-3')}>
        <TypeWell type={type} dimmed={gone} />
        <div className="min-w-0 flex-1">
          <div
            className={cn('truncate text-copy font-medium', gone ? 'text-tertiary' : 'text-foreground')}
            title={name}
            data-testid="artifact-card-name"
          >
            {name}
          </div>
          <div className="text-label-sm text-tertiary" data-testid="artifact-card-status">
            {typeLabel}
            {' · '}
            <span data-testid="artifact-card-version">{versionText}</span>
          </div>
          {!compact && !gone && config?.description && (
            <div className="mt-0.5 truncate text-label-sm text-secondary" title={config.description} data-testid="artifact-card-description">
              {config.description}
            </div>
          )}
          {leftText && left && (
            <div
              className="mt-0.5 flex min-w-0 items-center gap-1 text-label-sm text-info"
              title={left.lines.join('\n')}
              data-testid="artifact-card-left"
              data-left-kinds={left.labels.join(' ')}
            >
              <AlertTriangle className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{leftText}</span>
            </div>
          )}
        </div>
        {!gone && (
          <div className="flex shrink-0 items-center gap-0.5" data-testid="artifact-card-actions">
            <Button size="sm" variant="secondary" onClick={open} aria-label={t('artifacts.card.openNamed', { name })}>
              {t('artifacts.card.open')}
            </Button>
            <IconButton icon={<Maximize2 />} aria-label={t('artifacts.card.openFullPage')} tooltip onClick={openPage} />
            {canDownload && (
              <IconButton
                icon={<Download />}
                aria-label={t('artifacts.viewer.download')}
                tooltip
                disabled={content === null}
                onClick={() => void download()}
              />
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton icon={<MoreHorizontal />} aria-label={t('artifacts.card.more', { name })} />
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="end">
                {/* The card's version in its own browser-view window (the latest is followed) */}
                <StyledDropdownMenuItem onClick={() => void openArtifactInBrowser(activeWorkspaceId, { id: card.id, ...(newer ? { version: card.version } : {}), name })}>
                  <Globe />
                  {t('artifacts.browser.open')}
                </StyledDropdownMenuItem>
                <StyledDropdownMenuItem disabled={content === null} onClick={() => void copy()}>
                  <Copy />
                  {t('artifacts.viewer.copy')}
                </StyledDropdownMenuItem>
                {config && (
                  <ArtifactExportMenuItems
                    parts={STYLED_EXPORT_MENU_PARTS}
                    artifact={config}
                    exporters={exporters}
                    download={canDownload && !downloadExportFormat(type) ? { extension, run: () => void download() } : undefined}
                    disabled={content === null}
                    onExport={(id, destination) => void runExport(id, destination)}
                    {...shareMenu}
                  />
                )}
                <StyledDropdownMenuSeparator />
                <StyledDropdownMenuItem onClick={() => navigate(routes.view.artifacts())}>
                  <FolderOpen />
                  {t('artifacts.card.showInArtifacts')}
                </StyledDropdownMenuItem>
                <StyledDropdownMenuItem disabled={!config || !writable} onClick={() => setRenaming(true)}>
                  <Pencil />
                  {t('artifacts.viewer.rename')}
                </StyledDropdownMenuItem>
                {/* ART-30: pinned artifacts show first in the gallery and in the search palette */}
                <StyledDropdownMenuItem disabled={!config || !mayChange} onClick={() => void togglePin()}>
                  {config?.pinned ? <PinOff /> : <Pin />}
                  {config?.pinned ? t('artifacts.viewer.unpin') : t('artifacts.viewer.pin')}
                </StyledDropdownMenuItem>
              </StyledDropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      {!gone && !compact && (
        unreadable ? (
          <p className="mx-3 mb-3 text-label-sm text-tertiary" data-testid="artifact-card-unreadable">
            {t('artifacts.card.unreadable')}
          </p>
        ) : (
          <CardPreview
            workspaceId={activeWorkspaceId ?? ''}
            config={config ?? undefined}
            fallbackType={type}
            fallbackName={name}
            shown={shown}
            onOpen={open}
          />
        )
      )}
      {renaming && config && activeWorkspaceId && (
        <RenameArtifactDialog
          workspaceId={activeWorkspaceId}
          artifact={config}
          onClose={() => setRenaming(false)}
        />
      )}
    </article>
  )
}

/**
 * The small live preview: the type's own renderer at card size (scaled down, not interactive), or
 * the first lines of a text type that has no renderer yet. Clicking it opens the artifact.
 */
function CardPreview({
  workspaceId,
  config,
  fallbackType,
  fallbackName,
  shown,
  onOpen,
}: {
  workspaceId: string
  config: ArtifactConfig | undefined
  fallbackType: string
  fallbackName: string
  shown: CardContent
  onOpen: () => void
}) {
  // ART-35: the paper's theme follows Settings → Artifacts → Default theme for artifacts
  const theme = useArtifactPaperTheme()
  const registration = useArtifactRenderer(fallbackType)
  if (shown.status === 'loading') {
    return <div className="mx-3 mb-3 h-16 rounded-md bg-foreground/5" data-testid="artifact-card-preview" data-preview="loading" />
  }
  if (shown.status !== 'ready') return null
  const Renderer = registration?.component
  const textType = fallbackType === 'doc' || fallbackType === 'code' || fallbackType === 'mermaid'
  if (!Renderer && !textType) return null
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      onClick={onOpen}
      data-testid="artifact-card-preview"
      data-preview={Renderer ? 'renderer' : 'text'}
      data-art-theme={theme}
      className="relative mx-3 mb-3 block h-28 w-[calc(100%-1.5rem)] cursor-pointer overflow-hidden rounded-md bg-[var(--art-paper)] text-left text-[var(--art-ink)] ring-1 ring-border/40"
    >
      {Renderer ? (
        // Drawn at 2.5x the width, scaled to 40%: the renderer lays out as it would in a panel
        <div className="pointer-events-none absolute left-0 top-0 w-[250%] origin-top-left scale-[0.4]" {...{ inert: '' }}>
          <Renderer
            workspaceId={workspaceId}
            artifact={config ?? { id: '', type: fallbackType, name: fallbackName, currentVersion: shown.version.n }}
            version={shown.version}
            content={shown.content}
            theme={theme}
            zoom="fit"
            surface="card"
            isLatest={false}
          />
        </div>
      ) : (
        <pre className="m-0 whitespace-pre-wrap break-words p-2.5 font-mono text-[0.6875rem] leading-snug">
          {shown.content.split('\n').slice(0, PREVIEW_LINES).join('\n')}
        </pre>
      )}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[var(--art-paper)] to-transparent" />
    </button>
  )
}

export function RenameArtifactDialog({ workspaceId, artifact, onClose }: { workspaceId: string; artifact: ArtifactConfig; onClose: () => void }) {
  const { t } = useTranslation()
  const [draft, setDraft] = React.useState(artifact.name)
  const [saving, setSaving] = React.useState(false)
  const sameOpening = useSameOpening()
  const save = async () => {
    const next = draft.trim()
    if (!next || next === artifact.name) return onClose()
    if (!isValidArtifactName(next)) { toast.error(t('artifacts.viewer.renameFailed'), { description: t('artifacts.viewer.renameRule') }); return }
    setSaving(true)
    const isThisOne = sameOpening()
    try {
      await window.electronAPI.renameArtifact(workspaceId, artifact.id, next)
      if (isThisOne()) onClose()
    } catch (err) {
      toast.error(t('artifacts.viewer.renameFailed'), { description: err instanceof Error ? err.message : String(err) })
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="artifact-rename-dialog">
        <DialogHeader>
          <DialogTitle>{t('artifacts.viewer.renameNamed', { name: artifact.name })}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={event => {
            event.preventDefault()
            void save()
          }}
        >
          <SavingFields saving={saving}>
            <Input
              autoFocus
              value={draft}
              maxLength={120}
              aria-label={t('artifacts.card.nameLabel')}
              onChange={event => setDraft(event.target.value)}
            />
          </SavingFields>
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={saving || !draft.trim()}>
              {t('artifacts.viewer.rename')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** The cards under one reply, in the order the calls ran. */
export function ArtifactCards({ cards }: { cards: readonly TurnArtifactCard[] }) {
  if (cards.length === 0) return null
  return (
    <div className="mt-1 flex flex-col" data-testid="artifact-cards">
      {cards.map(card => (
        <ArtifactCard key={card.key} card={card} />
      ))}
    </div>
  )
}
