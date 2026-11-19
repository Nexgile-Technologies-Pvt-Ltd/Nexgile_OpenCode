/**
 * Page thumbnail capture (Electron main).
 *
 * Renders a page in an offscreen, opaque-sandboxed window exactly like
 * PageFrame (see page-thumbnail-host.ts), captures a poster with
 * `webContents.capturePage`, and writes pages/{slug}/thumbnail.jpg + stamps
 * `PageConfig.thumbnail` via `recordPageThumbnail`. Captures run one-at-a-time
 * through a queue that coalesces duplicate slugs; every failure is swallowed
 * (the page just stays posterless and the grid falls back to the placeholder).
 *
 * This is the only capture surface in the stack — it exists in Electron main
 * only. Headless/WebUI hosts never construct it; SessionManager's
 * `enqueuePageThumbnail` becomes a no-op there and tiles fall back.
 */

import { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf } from '@nexgile/shared/artifacts/kit'
import { renameSync, writeFileSync } from 'node:fs'
import {
  computePageContentDigest,
  getPageThumbnailPath,
  loadPageConfig,
  loadPageContent,
  readPageDataSnapshot,
  recordPageThumbnail,
} from '@nexgile/shared/pages'
import { THUMB_OUTPUT_HEIGHT, THUMB_OUTPUT_WIDTH, buildThumbnailHostHtml } from './page-thumbnail-host'
import { ThumbnailQueue, captureHtmlToJpeg } from './thumbnail-capture'

export interface ThumbnailRequest {
  workspaceId: string
  workspaceRootPath: string
  slug: string
}

export interface PageThumbnailerOptions {
  /** Called after a poster is written + page.json stamped, so the host can broadcast pages:changed. */
  onCaptured?: (req: ThumbnailRequest) => void
  log?: (message: string) => void
  /** The capture queue, shared with artifact thumbnails so captures run one at a time (ART-28). */
  queue?: ThumbnailQueue
}

export class PageThumbnailer {
  private readonly queue: ThumbnailQueue

  constructor(private readonly options: PageThumbnailerOptions = {}) {
    this.queue = options.queue ?? new ThumbnailQueue(options.log)
  }

  /** Queue a (re)capture. Coalesces duplicate slugs; the run reads latest from disk. */
  enqueue(req: ThumbnailRequest): void {
    this.queue.enqueue(`page:${req.workspaceRootPath}::${req.slug}`, () => this.capture(req))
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

    const buffer = await captureHtmlToJpeg(html)
    if (!buffer) {
      this.options.log?.(`[page-thumbnailer] empty capture for ${slug}; leaving posterless`)
      return
    }

    const target = getPageThumbnailPath(workspaceRootPath, slug)
    const tmp = `${target}.tmp`
    writeFileSync(tmp, buffer)
    renameSync(tmp, target)

    // Re-check the page still exists (could be deleted mid-capture) before stamping.
    if (!loadPageConfig(workspaceRootPath, slug)) return
    recordPageThumbnail(workspaceRootPath, slug, {
      digest,
      capturedAt: Date.now(),
      width: THUMB_OUTPUT_WIDTH,
      height: THUMB_OUTPUT_HEIGHT,
    })
    this.options.onCaptured?.(req)
    this.options.log?.(`[page-thumbnailer] captured poster for ${slug}`)
  }
}
