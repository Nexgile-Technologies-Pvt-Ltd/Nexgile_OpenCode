/**
 * The web app's frames (WEB-13): every agent- and person-made document is drawn in a frame of the
 * frames origin (`NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN`, `apps/web/frames/`), a separate site with no
 * session, no API and no app code, instead of a `srcdoc` frame that would take this page's policy.
 *
 * `installWebFrames` runs before the shared app mounts: `IsolatedFrame` then uses the frames origin,
 * the artifact and preview policies name `<frames origin>/kit/` where the desktop names `kit:`, and
 * the app's own document reads the kit's faces from there too (no `kit:` request in a browser).
 * A frame the origin never answers, or a document refused as too large, is reported to the crash
 * reporter once per session and kind (tag `area: 'frames'`, the component and the size, never
 * the content). Development and test builds also keep the reports on the window for the end-to-end
 * tests (`frame-reports.ts`, which a production build leaves out).
 */
import { setArtifactDocumentKitOrigin, setArtifactFrameKitOrigin } from '@nexgile/shared/artifacts/frame-policy'
import { isolatedFrameHost, setIsolatedFrameHost, type FrameProblemReport } from '@nexgile/ui/frames'
import type { WebCrashReporter } from './crash'
import { keepFrameReports, type FrameReportsWindow } from './frame-reports'

export { FRAME_REPORTS_GLOBAL } from './frame-reports'

/** The development frames origin (the plan's port table: 5181). */
export const DEV_FRAMES_ORIGIN = 'http://127.0.0.1:5181'

/** The frames origin of this build, or the development one. */
export function webFramesOrigin(value: string | undefined = import.meta.env.NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN): string {
  return value && /^https?:\/\/[^/\s"';]+$/.test(value) ? value.replace(/\/+$/, '') : DEV_FRAMES_ORIGIN
}

export interface InstallWebFramesOptions {
  framesOrigin?: string
  /** This page's origin, which each frame's address names (default: `location.origin`). */
  appOrigin?: string
  crash: Pick<WebCrashReporter, 'captureException'>
  /** Keeps the reports on `target` (default: development and test builds, on the window). */
  keepReports?: boolean
  target?: FrameReportsWindow
}

/** A problem report for the crash reporter, without the content. */
export class FrameProblemError extends Error {
  constructor(report: FrameProblemReport) {
    super(report.problem === 'too_large' ? 'A frame refused a document as too large' : 'A frame of the frames origin never became ready')
    this.name = 'FrameProblemError'
  }
}

export function installWebFrames(options: InstallWebFramesOptions): { framesOrigin: string } {
  const framesOrigin = options.framesOrigin ?? webFramesOrigin()
  // Written out so a production build folds it to `false` and leaves frame-reports.ts out
  const keep = !import.meta.env.PROD && (options.keepReports ?? (import.meta.env.DEV || import.meta.env.MODE === 'test'))
  const reports = keep ? keepFrameReports(options.target) : null
  const reported = new Set<string>()
  setArtifactFrameKitOrigin(framesOrigin)
  setArtifactDocumentKitOrigin(framesOrigin)
  const appOrigin = options.appOrigin ?? (globalThis as { location?: { origin?: string } }).location?.origin
  setIsolatedFrameHost({
    framesOrigin,
    ...(appOrigin ? { appOrigin } : {}),
    onProblem: report => {
      if (reported.has(report.problem)) return
      reported.add(report.problem)
      const extra: Record<string, unknown> = { size: report.size }
      if (report.component) extra.component = report.component
      options.crash.captureException(new FrameProblemError(report), { tags: { area: 'frames', problem: report.problem }, extra })
      reports?.push({ ...report })
    },
  })
  return { framesOrigin }
}

/**
 * The frames origin for a page that draws frames without the shared app (EDT-3: a spec document's prototype; KB-1.3:
 * a knowledge file's HTML preview; only the workspace page installs them otherwise): installs it once when nothing
 * did, so `IsolatedFrame` never falls back to a `srcdoc` frame of the app's origin. True when frames are drawn on the frames origin.
 */
export function ensureWebFrames(options: Pick<InstallWebFramesOptions, 'crash'>): boolean {
  if (!isolatedFrameHost()) installWebFrames(options)
  return isolatedFrameHost() !== null
}
