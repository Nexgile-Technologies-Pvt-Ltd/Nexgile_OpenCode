/**
 * Page thumbnail capture.
 *
 * Renders a page in an opaque-sandboxed frame exactly like PageFrame (see
 * page-thumbnail-host.ts), captures a poster with the host's `capture`, and
 * writes pages/{slug}/thumbnail.jpg + stamps `PageConfig.thumbnail` via
 * `recordPageThumbnail`. Captures run one-at-a-time through a queue that
 * coalesces duplicate slugs; every failure is swallowed (the page just stays
 * posterless and the grid falls back to the placeholder).
 *
 * The capture is the host's: the desktop's hidden window (apps/electron
 * `main/thumbnail-capture.ts`) or the runner's sealed page (RUN-15). A host
 * without one never constructs this; SessionManager's `enqueuePageThumbnail`
 * is then a no-op and tiles fall back.
 */

import { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf } from '@nexgile/shared/artifacts/kit'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import {
  computePageContentDigest,
  getPageThumbnailPath,
  loadPageConfig,
  loadPageContent,
  readPageDataSnapshot,
  recordPageThumbnail,
} from '@nexgile/shared/pages'
import { THUMB_OUTPUT_HEIGHT, THUMB_OUTPUT_WIDTH, buildThumbnailHostHtml, writeFailureReason, type ThumbnailCapture, type ThumbnailOutcome } from './page-thumbnail-host'
import { ThumbnailQueue } from './thumbnail-queue'

export interface ThumbnailRequest {
  workspaceId: string
  workspaceRootPath: string
  slug: string
}

export interface PageThumbnailerOptions {
  /** The host's capture (the desktop's hidden window, the runner's sealed page). */
  capture: ThumbnailCapture
  /** Called after a poster is written + page.json stamped, so the host can broadcast pages:changed. */
  onCaptured?: (req: ThumbnailRequest) => void
  /** What became of each capture, without names (the runner's log). */
  onOutcome?: (outcome: ThumbnailOutcome) => void
  log?: (message: string) => void
  /** The capture queue, shared with artifact thumbnails so captures run one at a time (ART-28). */
  queue?: ThumbnailQueue
}

export class PageThumbnailer {
  private readonly queue: ThumbnailQueue

  constructor(private readonly options: PageThumbnailerOptions) {
    this.queue = options.queue ?? new ThumbnailQueue(options.log)
  }

  /** Queue a (re)capture. Coalesces duplicate slugs; the run reads latest from disk. */
  enqueue(req: ThumbnailRequest): void {
    this.queue.enqueue(`page:${req.workspaceRootPath}::${req.slug}`, () => this.capture(req))
  }

  /** Resolves once every queued capture has run. */
  idle(): Promise<void> {
    return this.queue.idle()
  }

  private async capture(req: ThumbnailRequest): Promise<void> {
    const { workspaceRootPath, slug } = req
    const config = loadPageConfig(workspaceRootPath, slug)
    if (!config) return // page deleted between enqueue and run

    const content = loadPageContent(workspaceRootPath, slug)
    if (content === null || content.trim() === '') return // nothing to render

    const digest = config.contentDigest ?? computePageContentDigest(content)
    // Already have a fresh poster (e.g. duplicate enqueue) — skip the work.
    if (config.thumbnail?.digest === digest) return

    const snapshot = readPageDataSnapshot(workspaceRootPath, slug)
    // The kit files the page names go in place (ART-09), so the poster draws its charts and fonts
    const withKit = await inlineArtifactKit(content, kitReaderOf(bundledArtifactKitStore()))
    const html = buildThumbnailHostHtml({ content: withKit, slug, kind: config.kind, snapshot })

    const outcome = (result: ThumbnailOutcome['result'], reason?: ThumbnailOutcome['reason']) =>
      this.options.onOutcome?.({ kind: 'page', type: 'page', result, ...(reason ? { reason } : {}) })
    const buffer = await this.options.capture(html, { type: 'page' })
    if (!buffer || buffer.byteLength === 0) {
      this.options.log?.(`[page-thumbnailer] empty capture for ${slug}; leaving posterless`)
      outcome('skipped', 'empty')
      return
    }

    // Re-check the page still exists (could be deleted mid-capture) before writing or stamping.
    if (!loadPageConfig(workspaceRootPath, slug)) {
      outcome('skipped', 'deleted')
      return
    }
    const target = getPageThumbnailPath(workspaceRootPath, slug)
    const tmp = `${target}.tmp`
    try {
      writeFileSync(tmp, buffer)
      renameSync(tmp, target)
      recordPageThumbnail(workspaceRootPath, slug, {
        digest,
        capturedAt: Date.now(),
        width: THUMB_OUTPUT_WIDTH,
        height: THUMB_OUTPUT_HEIGHT,
      })
    } catch (error) {
      // A full disk (or the page's folder gone meanwhile): no poster, the grid keeps the placeholder (RUN-15 C21)
      rmSync(tmp, { force: true })
      const code = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error))
      this.options.log?.(`[page-thumbnailer] poster for ${slug} skipped: ${code}`)
      outcome('skipped', writeFailureReason(error))
      return
    }
    outcome('written')
    this.options.onCaptured?.(req)
    this.options.log?.(`[page-thumbnailer] captured poster for ${slug}`)
  }
}
