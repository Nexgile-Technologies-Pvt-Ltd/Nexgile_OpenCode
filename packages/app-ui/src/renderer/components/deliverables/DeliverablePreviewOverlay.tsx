import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, BookmarkPlus, Download, ExternalLink, FileSpreadsheet, FileText, FolderOpen, Globe, Presentation } from 'lucide-react'
import { toast } from 'sonner'
import { filesAreHere } from '@/lib/file-place'
import {
  ContentFrame,
  PreviewOverlay,
  ShikiCodeViewer,
  deliverableExtension,
  htmlPreviewAssetBase,
  htmlPreviewSandbox,
  inlinePreviewAssets,
  prepareHtmlPreview,
  previewAssetBudget,
  useLoadErrorBanner,
  type FileTooLargeDetail,
  type PreviewAssetReader,
  type PreviewAssetSkip,
} from '@nexgile/ui'
import { IsolatedFrame } from '@nexgile/ui/frames'
import { Button } from '@/components/ui/button'
import { hostOffersMethod } from '@/host'
import { cn } from '@/lib/utils'
import { PageCommentCapture, PageCommentControls, withPagePick, type SendToAgent } from './PageComments'

/**
 * A delivered file shown the way the person reads it (ART-02, #235).
 *
 * - An **.html** page renders in a sandboxed frame: its own opaque origin (no `allow-same-origin`,
 *   so its script cannot reach the app, `window.electronAPI` or this frame), and a no-network
 *   policy first in its `<head>` (so `fetch()` fails). **View source** shows the code instead.
 * - A **.docx / .xlsx / .pptx** is converted to one read-only page in the main process (cached by
 *   digest) and drawn in a frame with no scripts at all. A file that cannot be converted shows a
 *   designed error state with **Open in system app**. The header also has **Reveal** and
 *   **Save as artifact** (ART-44 #277): a doc, slides or sheet made from the file, best effort,
 *   with a one-line note on what did not come across.
 * - ART-05 (#238): a page's relative files (its stylesheet, images, scripts, fonts) load from its own
 *   folder through a read-only grant (`nexgile-preview://<grant>/`), nothing above it and nothing from
 *   the network. A page a turn wrote opens as the turn left it (`snapshot`); when the file changed
 *   since, a note says so and **Show current** shows the file as it is now.
 * - WEB-09 (#409): a host that cannot grant a folder (the web app, whose files are in the cloud
 *   workspace) reads the page's files through the host and puts them inside the page
 *   (`inlinePreviewAssets`), with the same refusals by spelling; one line lists what was left out.
 */

export type DeliverablePreviewProps =
  | {
      kind: 'html'
      filePath: string
      content: string | null
      error?: string
      /** WEB-09: the web host did not read the page because one answer cannot carry it */
      tooLarge?: FileTooLargeDetail | null
      isOpen: boolean
      onClose: () => void
      onOpenExternal: (path: string) => void
      theme: 'light' | 'dark'
      /** ART-05: the text a turn left the page with, when known; `content` is the file now. */
      snapshot?: string
      /** ART-05: the external button opens the page in the browser ("Open in browser"). */
      externalLabel?: 'system' | 'browser'
      /** Comments on the page go to this chat (the bar's **Comment**); none without it. */
      onSendToAgent?: SendToAgent
    }
  | {
      kind: 'office'
      filePath: string
      isOpen: boolean
      onClose: () => void
      onOpenExternal: (path: string) => void
      /** Show the file in the system file manager. */
      onReveal?: (path: string) => void
      /** Make an artifact from the file; resolves with what did not come across. */
      onSaveAsArtifact?: (path: string) => Promise<{ name: string; dropped: string[] }>
      theme: 'light' | 'dark'
    }

type OfficeState =
  | { status: 'loading' }
  | { status: 'ready'; html: string; parts: number; format: 'docx' | 'xlsx' | 'pptx' }
  | { status: 'error'; code: string; message: string }

const FRAME_HEIGHT = 'calc(100vh - 200px)'

function fileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath
}

function OpenExternalButton({ filePath, onOpenExternal, label = 'system' }: { filePath: string; onOpenExternal: (path: string) => void; label?: 'system' | 'browser' }) {
  const { t } = useTranslation()
  return (
    <Button type="button" variant="secondary" size="md" onClick={() => onOpenExternal(filePath)} data-testid="deliverable-open-external">
      {filesAreHere() ? <ExternalLink className="size-3.5" /> : <Download className="size-3.5" />}
      {!filesAreHere() ? t('web.files.download') : label === 'browser' ? t('deliverables.openInBrowser') : t('deliverables.openInSystemApp')}
    </Button>
  )
}

/** The folder a file is in, from a POSIX or Windows path. */
function folderOf(filePath: string): string | undefined {
  const at = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  if (at < 0) return undefined
  return at === 0 ? filePath.slice(0, 1) : filePath.slice(0, at)
}

/**
 * ART-05: the grant's base address for the page's folder, once the main process gave one; null
 * while asking, undefined when there is none (no desktop app, or the folder is gone).
 */
function usePreviewAssetBase(filePath: string, enabled = true): string | undefined | null {
  const [base, setBase] = React.useState<string | undefined | null>(null)
  React.useEffect(() => {
    let stale = false
    const folder = folderOf(filePath)
    const grant = typeof window !== 'undefined' ? window.electronAPI?.grantHtmlPreviewFolder : undefined
    if (!enabled || !folder || !grant) {
      setBase(undefined)
      return
    }
    setBase(null)
    grant(folder)
      .then(token => { if (!stale) setBase(htmlPreviewAssetBase(token)) })
      .catch(() => { if (!stale) setBase(undefined) })
    return () => { stale = true }
  }, [filePath, enabled])
  return base
}

/**
 * WEB-09: whether this host puts a page's files inside it instead of granting its folder: it has no
 * folder grant (the web app) but can tell a file's size and read it.
 */
function inlinesPreviewFiles(): boolean {
  return !hostOffersMethod('grantHtmlPreviewFolder') && hostOffersMethod('statFile') && hostOffersMethod('readFileBinary')
}

/** The page's files, read through the host (the web host holds each read to its read limit). */
function hostPreviewReader(): PreviewAssetReader {
  const api = window.electronAPI
  return {
    size: async path => {
      const stat = await api.statFile(path)
      return stat.kind === 'file' ? stat.size : null
    },
    read: path => api.readFileBinary(path),
  }
}

type InlinedPage = { source: string; html: string; skipped: PreviewAssetSkip[] }

/**
 * WEB-09: `page` with its folder's files inside it, once read (null while reading, or when not
 * `enabled`). A page in no folder, or one that cannot be read, comes back as it is.
 */
function useInlinedPage(page: string | null, filePath: string, enabled: boolean): InlinedPage | null {
  const [inlined, setInlined] = React.useState<InlinedPage | null>(null)
  React.useEffect(() => {
    const folder = folderOf(filePath)
    if (!enabled || page === null) {
      setInlined(null)
      return
    }
    if (!folder) {
      setInlined({ source: page, html: page, skipped: [] })
      return
    }
    let stale = false
    setInlined(null)
    const budget = previewAssetBudget(page.length)
    inlinePreviewAssets(page, folder, hostPreviewReader(), { totalBytes: budget, fileBytes: budget })
      .then(result => { if (!stale) setInlined({ source: page, html: result.html, skipped: result.skipped }) })
      .catch(() => { if (!stale) setInlined({ source: page, html: page, skipped: [] }) })
    return () => { stale = true }
  }, [page, filePath, enabled])
  return inlined
}

/** WEB-09: the line under the header that says which of the page's files were left out, and why. */
function SkippedFilesNote({ skipped }: { skipped: PreviewAssetSkip[] }) {
  const { t } = useTranslation()
  const reasons: Record<PreviewAssetSkip['reason'], string> = {
    outside_folder: t('web.files.previewSkippedOutsideFolder'),
    hidden: t('web.files.previewSkippedHidden'),
    missing: t('web.files.previewSkippedMissing'),
    too_large: t('web.files.previewSkippedTooLarge'),
    module_import: t('web.files.previewSkippedModuleImport'),
  }
  return (
    <details className="mx-6 mb-3 shrink-0 rounded-md bg-foreground/5 px-3 py-2 text-label-sm text-foreground" data-testid="html-preview-skipped">
      <summary
        className="cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={skipped.map(item => `${item.ref}: ${reasons[item.reason]}`).join('\n')}
      >
        <AlertTriangle className="mr-1.5 inline size-3.5 align-[-2px] text-info" aria-hidden="true" />
        {t('web.files.previewSkipped', { count: skipped.length })}
      </summary>
      <ul className="mt-1.5 flex flex-col gap-0.5 pl-5 text-secondary">
        {skipped.map(item => (
          <li key={`${item.reason}:${item.ref}`} className="break-all">
            <code className="text-foreground">{item.ref}</code>: {reasons[item.reason]}
          </li>
        ))}
      </ul>
    </details>
  )
}

export function DeliverablePreviewOverlay(props: DeliverablePreviewProps) {
  return props.kind === 'html' ? <HtmlDeliverable {...props} /> : <OfficeDeliverable {...props} />
}

function HtmlDeliverable(props: Extract<DeliverablePreviewProps, { kind: 'html' }>) {
  const { t } = useTranslation()
  const { filePath, content, error, tooLarge, isOpen, onClose, onOpenExternal, theme, snapshot, externalLabel, onSendToAgent } = props
  const errorBanner = useLoadErrorBanner({ label: t('deliverables.readFailed'), message: error, tooLarge, filePath })
  const [view, setView] = React.useState<'rendered' | 'source'>('rendered')
  // ART-05: the page as the turn left it, until the person asks for the file as it is now.
  const changedSince = snapshot !== undefined && content !== null && snapshot !== content
  const [showCurrent, setShowCurrent] = React.useState(false)
  const [commenting, setCommenting] = React.useState(false)
  React.useEffect(() => { setView('rendered'); setShowCurrent(false); setCommenting(false) }, [filePath, snapshot])
  const shown = changedSince && !showCurrent ? snapshot : (content ?? snapshot ?? null)
  const inlineFiles = React.useMemo(inlinesPreviewFiles, [])
  const assetBase = usePreviewAssetBase(filePath, !inlineFiles)
  const inlined = useInlinedPage(view === 'rendered' ? shown : null, filePath, inlineFiles)
  const inlinedShown = inlined !== null && inlined.source === shown ? inlined : null
  const canComment = !!onSendToAgent
  const framed = React.useMemo(
    // The frame fills the overlay and the page scrolls itself, so no size report: it would turn the
    // page's scrolling off and leave only its first screen in view. With comments, the page also
    // gets the picking script, idle until Comment is on.
    () => {
      if (!shown || assetBase === null) return null
      let page: string
      if (inlineFiles) {
        if (!inlinedShown) return null
        page = prepareHtmlPreview(inlinedShown.html, true, { reportSize: false, inlinedAssets: true })
      } else {
        page = prepareHtmlPreview(shown, true, { assetBase, reportSize: false })
      }
      return canComment ? withPagePick(page) : page
    },
    [shown, assetBase, canComment, inlineFiles, inlinedShown],
  )
  const frameRef = React.useRef<HTMLIFrameElement>(null)
  const boundsRef = React.useRef<HTMLDivElement>(null)

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      {onSendToAgent && (
        <PageCommentControls
          filePath={filePath}
          active={commenting && view === 'rendered'}
          disabled={view !== 'rendered' || !framed}
          onToggle={() => setCommenting(value => !value)}
          onSendToAgent={onSendToAgent}
        />
      )}
      <div role="tablist" aria-label={t('deliverables.viewMode')} className="flex items-center rounded-md bg-foreground/5 p-0.5">
        {(['rendered', 'source'] as const).map(mode => (
          <button
            key={mode}
            type="button"
            role="tab"
            aria-selected={view === mode}
            onClick={() => setView(mode)}
            className={cn(
              'h-7 rounded px-2.5 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              view === mode ? 'bg-background font-medium text-foreground shadow-minimal' : 'text-secondary hover:text-foreground',
            )}
          >
            {mode === 'rendered' ? t('deliverables.rendered') : t('deliverables.viewSource')}
          </button>
        ))}
      </div>
      <OpenExternalButton filePath={filePath} onOpenExternal={onOpenExternal} label={externalLabel} />
    </div>
  )

  const changedNote = changedSince ? (
    <div className="mx-6 mb-3 flex shrink-0 flex-wrap items-center gap-2 rounded-md bg-info-tint px-3 py-2 text-label-sm text-foreground" role="status" data-testid="html-preview-changed">
      <AlertTriangle className="size-3.5 shrink-0 text-info" aria-hidden="true" />
      <span className="min-w-0 flex-1">{showCurrent ? t('deliverables.showingCurrent') : t('deliverables.changedSince')}</span>
      <Button type="button" variant="secondary" size="sm" onClick={() => setShowCurrent(value => !value)} data-testid="html-preview-show-current">
        {showCurrent ? t('deliverables.showTurnVersion') : t('deliverables.showCurrent')}
      </Button>
    </div>
  ) : null

  return (
    <PreviewOverlay
      isOpen={isOpen}
      onClose={onClose}
      theme={theme}
      typeBadge={{ icon: Globe, label: 'HTML', variant: 'blue' }}
      filePath={filePath}
      headerActions={headerActions}
      error={errorBanner}
      className="bg-foreground-3"
      fill={view === 'rendered' && framed !== null}
    >
      {changedNote}
      {view === 'rendered' && inlinedShown && inlinedShown.skipped.length > 0 ? <SkippedFilesNote skipped={inlinedShown.skipped} /> : null}
      {view === 'rendered' && inlineFiles && shown && !inlinedShown ? (
        <div className="py-12 text-center text-sm text-muted-foreground" role="status" data-testid="html-preview-loading-files">
          {t('web.files.previewLoadingFiles')}
        </div>
      ) : null}
      {view === 'source' ? (
        <ContentFrame title={t('overlay.code')}>
          <div data-testid="deliverable-source">
            <ShikiCodeViewer code={shown ?? ''} filePath={filePath} language="html" theme={theme} />
          </div>
        </ContentFrame>
      ) : framed ? (
        // The page as a browser shows it: all the space under the header, scrolling itself, on its
        // own white canvas whatever the app theme. The comment card is placed over it.
        <div ref={boundsRef} className="relative flex min-h-0 flex-1 flex-col">
          <IsolatedFrame
            ref={frameRef}
            sandbox={htmlPreviewSandbox(true)}
            scripts
            html={framed}
            component="DeliverablePreviewOverlay"
            title={fileName(filePath)}
            data-testid="deliverable-frame"
            // eslint-disable-next-line craft-styles/no-raw-palette-colors -- the delivered page's own canvas
            className="block min-h-0 w-full flex-1 border-0 bg-white"
          />
          {onSendToAgent && (
            <PageCommentCapture
              frameRef={frameRef}
              boundsRef={boundsRef}
              active={commenting}
              filePath={filePath}
              onSendToAgent={onSendToAgent}
            />
          )}
        </div>
      ) : null}
    </PreviewOverlay>
  )
}

function OfficeDeliverable(props: Extract<DeliverablePreviewProps, { kind: 'office' }>) {
  const { t } = useTranslation()
  const { filePath, isOpen, onClose, onOpenExternal, onReveal, onSaveAsArtifact, theme } = props
  const [state, setState] = React.useState<OfficeState>({ status: 'loading' })
  const [saving, setSaving] = React.useState(false)

  const saveAsArtifact = React.useCallback(async () => {
    if (!onSaveAsArtifact) return
    setSaving(true)
    try {
      const { name, dropped } = await onSaveAsArtifact(filePath)
      toast.success(t('deliverables.savedAsArtifact'), {
        description: dropped.length > 0 ? `${name}. ${t('deliverables.savedDropped', { items: dropped.join(', ') })}` : name,
      })
    } catch (err) {
      toast.error(t('deliverables.saveFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }, [filePath, onSaveAsArtifact, t])

  React.useEffect(() => {
    let stale = false
    setState({ status: 'loading' })
    window.electronAPI
      .previewOfficeFile(filePath)
      .then(result => {
        if (stale) return
        setState(result.ok
          ? { status: 'ready', html: result.html, parts: result.parts, format: result.format }
          : { status: 'error', code: result.code, message: result.message })
      })
      .catch(err => {
        if (!stale) setState({ status: 'error', code: 'unreadable', message: err instanceof Error ? err.message : String(err) })
      })
    return () => { stale = true }
  }, [filePath])

  const ext = deliverableExtension(filePath)
  const badge = ext === 'xlsx'
    ? { icon: FileSpreadsheet, label: 'Excel', variant: 'green' as const }
    : ext === 'pptx'
      ? { icon: Presentation, label: 'PowerPoint', variant: 'orange' as const }
      : { icon: FileText, label: 'Word', variant: 'blue' as const }

  const subtitle = state.status === 'ready' && state.format !== 'docx'
    ? t(state.format === 'xlsx' ? 'deliverables.sheets' : 'deliverables.slides', { count: state.parts })
    : undefined

  return (
    <PreviewOverlay
      isOpen={isOpen}
      onClose={onClose}
      theme={theme}
      typeBadge={badge}
      filePath={filePath}
      subtitle={subtitle}
      headerActions={(
        <div className="flex flex-wrap items-center gap-2">
          {onSaveAsArtifact && state.status === 'ready' && (
            <Button type="button" variant="secondary" size="md" disabled={saving} onClick={() => void saveAsArtifact()} data-testid="deliverable-save-artifact">
              <BookmarkPlus className="size-3.5" />
              {t('deliverables.saveAsArtifact')}
            </Button>
          )}
          {onReveal && (
            <Button type="button" variant="secondary" size="md" onClick={() => onReveal(filePath)} data-testid="deliverable-reveal">
              <FolderOpen className="size-3.5" />
              {t('deliverables.reveal')}
            </Button>
          )}
          <OpenExternalButton filePath={filePath} onOpenExternal={onOpenExternal} />
        </div>
      )}
      className="bg-foreground-3"
    >
      {state.status === 'loading' ? (
        <div className="py-12 text-center text-sm text-muted-foreground">{t('deliverables.converting')}</div>
      ) : state.status === 'error' ? (
        <div className="flex flex-col items-center gap-2 px-6 py-16 text-center" data-testid="deliverable-office-error">
          <AlertTriangle className="size-6 text-tertiary" aria-hidden />
          <span className="text-label font-medium text-foreground">{t('deliverables.cannotPreviewTitle')}</span>
          <span className="max-w-md text-label-sm text-tertiary">
            {state.code === 'too_large' ? t('deliverables.cannotPreviewTooLarge') : t('deliverables.cannotPreviewDescription')}
          </span>
          <div className="mt-2">
            <OpenExternalButton filePath={filePath} onOpenExternal={onOpenExternal} />
          </div>
        </div>
      ) : (
        <div className="px-6 pb-6">
          {/* eslint-disable-next-line craft-styles/no-raw-palette-colors -- the document's own paper */}
          <div className="mx-auto overflow-hidden rounded-[12px] bg-white shadow-minimal">
            <IsolatedFrame
              sandbox=""
              scripts={false}
              html={state.html}
              component="DeliverablePreviewOverlay"
              title={fileName(filePath)}
              data-testid="deliverable-office-frame"
              className="block w-full border-0"
              style={{ height: FRAME_HEIGHT, minHeight: 400 }}
            />
          </div>
        </div>
      )}
    </PreviewOverlay>
  )
}
