/**
 * Artifact thumbnail capture (ART-28, #261), Electron main.
 *
 * After each version of a visual artifact (html, svg, mermaid, slides, design, data, sheet,
 * whiteboard), the gallery poster is captured from the same queue as page posters, one capture at a
 * time, in the light scheme and, for types drawn differently in the dark one, the dark scheme too.
 * The capture is skipped while the artifact's thumbnail already shows the current version's content
 * (`thumbnail.json` digest), so an update with unchanged content, a rename or a pin never captures
 * again. `doc` and `code` cards draw their content live and get none.
 *
 * - `html`: the page in the same sandboxed host as page posters, the kit inlined; dark by emulating
 *   `prefers-color-scheme: dark`.
 * - the other types: the page `artifactThumbnailPage` builds (`@nexgile/ui`), drawn by the same
 *   canvas and chart renderers as the viewers.
 */

import { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf } from '@nexgile/shared/artifacts/kit'
import { readArtifactPageContent, readArtifactVersion } from '@nexgile/shared/artifacts/store'
import { isPageType } from '@nexgile/shared/artifacts/page-types'
import { loadPageConfig } from '@nexgile/shared/pages'
import {
  isArtifactThumbnailFresh,
  readArtifactThumbnailRecord,
  thumbnailSchemesFor,
  writeArtifactThumbnail,
  type ThumbnailScheme,
} from '@nexgile/shared/artifacts/thumbnails'
import { artifactThumbnailPage } from '@nexgile/ui/artifacts/thumbnail-source'
import { THUMB_OUTPUT_HEIGHT, THUMB_OUTPUT_WIDTH, buildThumbnailHostHtml } from './page-thumbnail-host'
import { ThumbnailQueue } from './thumbnail-queue'

export interface ArtifactThumbnailRequest {
  workspaceId: string
  workspaceRootPath: string
  id: string
}

export interface ArtifactThumbnailerOptions {
  /** Called once a thumbnail is written, so open galleries reload it. */
  onCaptured?: (req: ArtifactThumbnailRequest, version: number) => void
  log?: (message: string) => void
  /** The queue page posters use, so all captures run one at a time. */
  queue?: ThumbnailQueue
  /** For tests: the capture itself. */
  capture?: (html: string, options: { dark?: boolean; settleMs?: number; offline?: boolean }) => Promise<Buffer | null>
}

/** Mermaid parses a large library before it draws. */
const MERMAID_SETTLE_MS = 1500

export class ArtifactThumbnailer {
  private readonly queue: ThumbnailQueue
  private readonly capture: NonNullable<ArtifactThumbnailerOptions['capture']>

  constructor(private readonly options: ArtifactThumbnailerOptions = {}) {
    this.queue = options.queue ?? new ThumbnailQueue(options.log)
    // Loaded on first use, so the thumbnailer itself carries no Electron import (unit tests)
    this.capture = options.capture ?? (async (html, opts) => (await import('./thumbnail-capture')).captureHtmlToJpeg(html, opts))
  }

  enqueue(req: ArtifactThumbnailRequest): void {
    this.queue.enqueue(`artifact:${req.workspaceRootPath}::${req.id}`, () => this.run(req))
  }

  /** Resolves once every queued capture has run. */
  idle(): Promise<void> {
    return this.queue.idle()
  }

  private async documentFor(type: string, content: string, scheme: ThumbnailScheme, id: string): Promise<string | undefined> {
    const kit = kitReaderOf(bundledArtifactKitStore())
    // A page artifact: html's content, an app's built page (ART-65), passed in by `run`
    if (isPageType(type)) {
      const withKit = await inlineArtifactKit(content, kit)
      return buildThumbnailHostHtml({ content: withKit, slug: id, kind: 'interactive', snapshot: null })
    }
    const page = artifactThumbnailPage(type as Parameters<typeof artifactThumbnailPage>[0], content, scheme)
    return page && type === 'mermaid' ? inlineArtifactKit(page, kit) : page
  }

  private async run(req: ArtifactThumbnailRequest): Promise<void> {
    let current
    try {
      current = await readArtifactVersion(req.workspaceRootPath, req.id)
    } catch (error) {
      // Deleted, or its files are gone: nothing to draw
      this.options.log?.(`[artifact-thumbnailer] ${req.id}: not readable (${error instanceof Error ? error.message : String(error)})`)
      return
    }
    const { config, version } = current
    let content = current.content
    // ART-65: an app is drawn from its built page; one not built yet has no poster yet
    if (config.type === 'app') {
      try {
        content = await readArtifactPageContent(req.workspaceRootPath, config, { n: version.n, content })
      } catch (error) {
        this.options.log?.(`[artifact-thumbnailer] ${req.id}: ${error instanceof Error ? error.message : String(error)}`)
        return
      }
    }
    // A page (ART-10) has its poster from the page thumbnailer, drawn with its data
    if (loadPageConfig(req.workspaceRootPath, req.id)) return
    const schemes = thumbnailSchemesFor(config.type)
    if (schemes.length === 0 || content.trim() === '') return
    if (isArtifactThumbnailFresh(readArtifactThumbnailRecord(req.workspaceRootPath, req.id), version.digest)) return

    const images: Partial<Record<ThumbnailScheme, Buffer>> = {}
    for (const scheme of schemes) {
      let html: string | undefined
      try {
        html = await this.documentFor(config.type, content, scheme, config.id)
      } catch (error) {
        this.options.log?.(`[artifact-thumbnailer] ${config.id} v${version.n}: content not drawable (${error instanceof Error ? error.message : String(error)})`)
        return
      }
      if (!html) {
        this.options.log?.(`[artifact-thumbnailer] ${config.id} v${version.n}: no page for ${config.type}`)
        return
      }
      const settleMs = config.type === 'mermaid' ? MERMAID_SETTLE_MS : undefined
      // Offline: an artifact loads nothing from the network, its poster neither
      const image = await this.capture(html, { dark: scheme === 'dark', settleMs, offline: true })
      if (image) images[scheme] = image
    }
    if (!images.light && !images.dark) {
      this.options.log?.(`[artifact-thumbnailer] empty capture for ${config.id}; leaving the placeholder`)
      return
    }
    // A newer version may have been written meanwhile: its own capture is queued behind this one
    writeArtifactThumbnail(req.workspaceRootPath, req.id, images, {
      version: version.n,
      digest: version.digest,
      width: THUMB_OUTPUT_WIDTH,
      height: THUMB_OUTPUT_HEIGHT,
    })
    this.options.onCaptured?.(req, version.n)
    this.options.log?.(`[artifact-thumbnailer] captured ${config.id} v${version.n} (${Object.keys(images).join(', ')})`)
  }
}
