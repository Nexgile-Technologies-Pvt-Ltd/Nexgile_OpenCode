/**
 * A thread's app, screenshots and recordings (THR-14, issue #155).
 *
 * - The card's **Run app** (when the project has a run command) starts the project's run command where
 *   the thread works, on its own port; while it runs the card reads "App running on port N" with
 *   **Stop** and the app's output. A thread starts it too, with `run_app`. A queued thread works nowhere
 *   yet, so its card has no such button.
 * - A report's screenshots show as thumbnails (a click opens the picture); its recordings (the
 *   journeys its own reruns passed) play as animated thumbnails, with **Watch** (the animation) and **Open trace** (the
 *   Playwright Trace Viewer), or "Recording no longer kept".
 */

import * as React from 'react'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Play, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { previewsOfHost, useLooksOnly } from '@/host'
import { useFileThumbnail } from '@/lib/file-thumbnail'
import { useInOrder } from '@/hooks/useInOrder'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import { useMarkdownLinks, usePlatform } from '@nexgile/ui'
import { wasStopped } from '@nexgile/shared/dev-servers/exit-code'
import type { ThreadAppStatus } from '@nexgile/shared/threads/apps'
import { isPreviewUrl } from '@nexgile/shared/threads/previews'
import { threadState } from '@nexgile/shared/threads/state'
import { hostNow } from '@nexgile/ui/host-clock'
import type { ThreadRecord, ThreadReport } from '@nexgile/shared/threads/types'
import { useThreadDesktopActions } from './desktop-only'

/** How often the apps are read again while one runs (its output, and whether it stopped). */
const POLL_MS = 3_000

interface ThreadAppsValue {
  available: boolean
  apps: ReadonlyMap<string, ThreadAppStatus>
  reload: () => void
  workspaceId: string
  projectSlug: string
  /** MCH-2: opens an address of a thread's app. One on a machine of its own answers only in that thread's browser. */
  openUrl?: (threadId: string, url: string, external?: boolean) => void
}

export const ThreadAppsContext = createContext<ThreadAppsValue | null>(null)

/** The apps of a project's threads, for the cards under it. */
/** Opens the address of a thread's app where that thread works. */
export function useOpenThreadApp(threadId: string): (url: string, external?: boolean) => void {
  const { onUrlClick } = useMarkdownLinks()
  const openUrl = useContext(ThreadAppsContext)?.openUrl
  return (url, external) => (openUrl ? openUrl(threadId, url, external) : onUrlClick?.(url, external))
}

export function ThreadAppsProvider({ workspaceId, projectSlug, available, openUrl, children }: {
  workspaceId: string
  projectSlug: string
  available: boolean
  openUrl?: ThreadAppsValue['openUrl']
  children: React.ReactNode
}) {
  const [apps, setApps] = useState<ReadonlyMap<string, ThreadAppStatus>>(new Map())
  const begin = useInOrder(`${workspaceId}/${projectSlug}`)
  const reconnects = useReconnectCount()
  const reload = useCallback(() => {
    if (!available) return
    const isToShow = begin()
    void window.electronAPI.threads.getApps(workspaceId, projectSlug)
      .then(list => { if (isToShow()) setApps(new Map(list.map(app => [app.threadId, app]))) })
      .catch(() => { /* read again at the next change */ })
  }, [available, workspaceId, projectSlug, begin])

  useEffect(() => {
    reload()
    const off = window.electronAPI.threads.onChanged((event) => {
      if (event.workspaceId === workspaceId) reload()
    })
    return () => off()
  }, [reload, workspaceId, reconnects])

  const running = [...apps.values()].some(app => app.running)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(reload, POLL_MS)
    return () => clearInterval(timer)
  }, [running, reload])

  const value = useMemo(() => ({ available, apps, reload, workspaceId, projectSlug, ...(openUrl && { openUrl }) }), [available, apps, reload, workspaceId, projectSlug, openUrl])
  return <ThreadAppsContext.Provider value={value}>{children}</ThreadAppsContext.Provider>
}

/** **Run app** / "App running on port N" with **Stop** and the app's output, on a thread's card. */
export function ThreadAppLine({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  const openApp = useOpenThreadApp(thread.id)
  const context = useContext(ThreadAppsContext)
  const [busy, setBusy] = useState(false)
  const [showOutput, setShowOutput] = useState(false)
  const Share = previewsOfHost()?.Share
  const looksOnly = useLooksOnly()
  if (!context?.available || thread.resolvedAt) return null
  const { apps, reload, workspaceId, projectSlug } = context
  const app = apps.get(thread.id)
  // Next to "Queued" a run button also reads as starting the thread, and it would run the project's own folder
  if (!app && (looksOnly || threadState(thread) === 'queued')) return null

  const act = async (what: 'run' | 'stop') => {
    setBusy(true)
    try {
      if (what === 'run') await window.electronAPI.threads.runApp(workspaceId, projectSlug, thread.id)
      else await window.electronAPI.threads.stopApp(workspaceId, projectSlug, thread.id)
    } catch (err) {
      toast.error(t(what === 'run' ? 'threads.app.runFailed' : 'threads.app.stopFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
      reload()
    }
  }

  return (
    <div className="space-y-1 px-3 pb-2" data-testid="thread-app" data-running={app?.running ? 'true' : 'false'} data-port={app?.port}>
      <div className="flex flex-wrap items-center gap-2 text-label-sm">
        {app?.running ? (
          <>
            <span className="text-secondary" data-testid="thread-app-running">{/* MCH-2: the line of its machine says its port */ thread.machine ? t('threads.app.runningHere') : t('threads.app.running', { port: app.port })}</span>
            {!thread.machine && app.wantedPort && app.wantedPort !== app.port && (
              <span className="text-tertiary">{t('threads.app.moved', { port: app.wantedPort })}</span>
            )}
            <Button size="sm" variant="ghost" onClick={event => openApp(`http://localhost:${app.port}`, event.ctrlKey || event.metaKey)} data-testid="thread-app-open">
              {t('threads.app.open')}
            </Button>
            {!looksOnly && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act('stop')} data-testid="thread-app-stop">
                <Square className="size-3" aria-hidden="true" />
                {t('threads.app.stop')}
              </Button>
            )}
          </>
        ) : (
          <>
            {!looksOnly && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act('run')} data-testid="thread-app-run">
                <Play className="size-3" aria-hidden="true" />
                {t('threads.app.run')}
              </Button>
            )}
            {app && (
              <span className="text-tertiary" data-testid="thread-app-stopped">
                {app.exitCode !== null && !wasStopped(app.exitCode) ? t('threads.app.exited', { code: app.exitCode }) : t('threads.app.stopped')}
              </span>
            )}
          </>
        )}
        {/* SHW-2: for others. An app that does not run is started again when somebody opens its address. */}
        {Share && (app?.running || thread.preview) && <Share port={app?.running ? app.port : null} {...(thread.sessionId !== undefined && { sessionId: thread.sessionId })} isThread look="words" />}
        {app?.output && (
          <button type="button" className="text-tertiary hover:underline" onClick={() => setShowOutput(v => !v)} data-testid="thread-app-output-toggle">
            {showOutput ? t('threads.app.hideOutput') : t('threads.app.output')}
          </button>
        )}
      </div>
      {showOutput && app?.output && (
        <pre className="max-h-48 overflow-auto rounded bg-fill-hover px-2 py-1 text-label-sm whitespace-pre-wrap" data-testid="thread-app-output">{app.output}</pre>
      )}
    </div>
  )
}

/**
 * A report screenshot's thumbnail: the app's `thumbnail://` on the desktop, the runner's picture in
 * the browser (WEB-09). Nothing is drawn while the browser waits for it, or when there is none.
 */
function ReportScreenshotThumbnail({ path }: { path: string }) {
  const src = useFileThumbnail(path, 160)
  return src
    ? <img src={src} alt={path.split(/[\\/]/).pop() ?? ''} className="h-20 w-auto max-w-40 object-cover" />
    : <span className="block h-20 w-28 bg-fill-hover" aria-label={path.split(/[\\/]/).pop() ?? ''} role="img" data-testid="thread-report-screenshot-pending" />
}

/**
 * Opens a report's screenshot or recording in its own app, through the platform's opener. In the browser there is no
 * such app: a screenshot opens in the preview here, a recording is downloaded, and its button says so (`openFileLabel`).
 */
function useOpenReportFile(): { open: (path: string) => void; watchLabel: string } {
  const { t } = useTranslation()
  const { onOpenFileExternal, onOpenFile, openFileLabel } = usePlatform()
  const opener = openFileLabel ? (onOpenFile ?? onOpenFileExternal) : (onOpenFileExternal ?? onOpenFile)
  const open = useCallback((path: string) => { opener?.(path) }, [opener])
  return { open, watchLabel: openFileLabel ?? t('threads.report.watch') }
}

/**
 * A recording's animation, playing on the report card as its thumbnail (muted, looped); a click
 * opens it as the button beside it does. Nothing shows while it loads, or when it is too large to play here.
 */
function RecordingThumbnail({ video, threadId, workspaceId, projectSlug }: { video: string; threadId: string; workspaceId: string; projectSlug: string }) {
  const { open: openReportFile, watchLabel } = useOpenReportFile()
  const [preview, setPreview] = useState<{ url: string; image: boolean } | null>(null)
  useEffect(() => {
    let url: string | undefined
    let live = true
    window.electronAPI.threads.recordingPreview(workspaceId, projectSlug, threadId, video).then(found => {
      if (!live || !found) return
      const bytes = Uint8Array.from(atob(found.base64), c => c.charCodeAt(0))
      url = URL.createObjectURL(new Blob([bytes], { type: found.mime }))
      setPreview({ url, image: found.mime.startsWith('image/') })
    }).catch(() => {
      // No thumbnail: Watch still opens it.
    })
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [video, threadId, workspaceId, projectSlug])
  if (!preview) return null
  const name = video.split(/[\\/]/).pop() ?? ''
  return (
    <button
      type="button"
      className="basis-full overflow-hidden rounded inset-ring inset-ring-border hover:opacity-90 sm:basis-auto"
      title={name}
      aria-label={watchLabel}
      onClick={() => openReportFile(video)}
      data-testid="thread-recording-preview"
    >
      {preview.image
        ? <img src={preview.url} alt={name} className="h-20 w-auto max-w-40 object-cover" />
        : <video src={preview.url} className="h-20 w-auto max-w-40 object-cover" autoPlay muted loop playsInline aria-hidden="true" />}
    </button>
  )
}

/** SHW-2: the address at which others open the thread's app, with the commit that it shows, on the thread's newest report. */
export function ReportPreviewLine({ thread }: { thread: ThreadRecord | undefined }) {
  const { t, i18n } = useTranslation()
  const preview = thread?.preview
  if (!preview || !isPreviewUrl(preview.url) || !(new Date(preview.until).getTime() > hostNow())) return null
  const until = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(preview.until))
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 text-label-sm" data-testid="thread-report-preview">
      <span className="font-medium text-secondary">{t('threads.report.preview')}</span>
      <a href={preview.url} target="_blank" rel="noreferrer" className="min-w-0 break-all text-accent underline-offset-2 hover:underline">{preview.url}</a>
      <span className="text-secondary">{preview.commit ? t('threads.report.previewShows', { commit: preview.commit.slice(0, 7), until }) : t('threads.report.previewUntil', { until })}</span>
    </div>
  )
}

/** A report's screenshots (thumbnails) and recordings (an animated thumbnail, Watch, Open trace). */
export function ReportPictures({ report, threadId, workspaceId, projectSlug }: { report: ThreadReport; threadId: string; workspaceId: string; projectSlug: string }) {
  const { t } = useTranslation()
  const { open: openReportFile, watchLabel } = useOpenReportFile()
  // Open trace runs the trace viewer on the person's computer: not in the web app (WEB-05)
  const canOpenTrace = useThreadDesktopActions().openTrace
  const shots = report.screenshots ?? []
  const recordings = report.recordings ?? []
  if (shots.length === 0 && recordings.length === 0) return null
  return (
    <div className="space-y-1.5 pt-1">
      {shots.length > 0 && (
        <div className="space-y-1" data-testid="thread-report-screenshots">
          <div className="text-label-sm text-secondary">{t('threads.report.screenshots', { count: shots.length })}</div>
          <div className="flex flex-wrap gap-2">
            {shots.map(path => (
              <button
                key={path}
                type="button"
                className="overflow-hidden rounded inset-ring inset-ring-border hover:opacity-90"
                title={path.split(/[\\/]/).pop()}
                onClick={() => openReportFile(path)}
                data-testid="thread-report-screenshot"
                data-path={path}
              >
                <ReportScreenshotThumbnail path={path} />
              </button>
            ))}
          </div>
        </div>
      )}
      {recordings.length > 0 && (
        <div className="space-y-1" data-testid="thread-report-recordings">
          <div className="text-label-sm text-secondary">{t('threads.report.recordings', { count: recordings.length })}</div>
          {recordings.map(recording => (
            <div key={`${recording.journey}/${recording.environment}`} className="flex flex-wrap items-center gap-2 text-label-sm" data-testid="thread-report-recording">
              <span className="min-w-0 truncate">{recording.journey}</span>
              <span className="text-tertiary">{recording.environment}</span>
              {recording.gone ? (
                <span className="text-tertiary" data-testid="thread-recording-gone">{t('threads.report.recordingGone')}</span>
              ) : (
                <>
                  {(recording.copy ?? recording.video) && (
                    <RecordingThumbnail video={(recording.copy ?? recording.video)!} threadId={threadId} workspaceId={workspaceId} projectSlug={projectSlug} />
                  )}
                  {(recording.copy ?? recording.video) && (
                    <Button size="sm" variant="ghost" onClick={() => openReportFile((recording.copy ?? recording.video)!)} data-testid="thread-recording-watch">
                      {watchLabel}
                    </Button>
                  )}
                  {recording.trace && canOpenTrace && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void window.electronAPI.threads.openTrace(workspaceId, projectSlug, threadId, recording.trace!).catch((err: unknown) => {
                        toast.error(t('threads.report.openFailed'), { description: err instanceof Error ? err.message : String(err) })
                      })}
                      data-testid="thread-recording-trace"
                    >
                      {t('threads.report.openTrace')}
                    </Button>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
