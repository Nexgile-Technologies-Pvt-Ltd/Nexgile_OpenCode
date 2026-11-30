/**
 * Artifact thumbnail capture (ART-28, #261), with the host's capture: the desktop's hidden window or
 * the runner's sealed page (RUN-15).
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
import { existsSync } from 'node:fs'
import { artifactPaths, readArtifactPageContent, readArtifactVersion } from '@nexgile/shared/artifacts/store'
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
import { THUMB_OUTPUT_HEIGHT, THUMB_OUTPUT_WIDTH, buildThumbnailHostHtml, writeFailureReason, type ThumbnailCapture, type ThumbnailOutcome } from './page-thumbnail-host'
import { ThumbnailQueue } from './thumbnail-queue'

export interface ArtifactThumbnailRequest {
  workspaceId: string
  workspaceRootPath: string
  id: string
}

export interface ArtifactThumbnailerOptions {
  /** The host's capture (the desktop's hidden window, the runner's sealed page; a fake in tests). */
  capture: ThumbnailCapture
  /** Called once a thumbnail is written, so open galleries reload it. */
  onCaptured?: (req: ArtifactThumbnailRequest, version: number) => void
  /** What became of each capture, without names (the runner's log). */
  onOutcome?: (outcome: ThumbnailOutcome) => void
  log?: (message: string) => void
  /** The queue page posters use, so all captures run one at a time. */
  queue?: ThumbnailQueue
}

/** Mermaid parses a large library before it draws. */
const MERMAID_SETTLE_MS = 1500

export class ArtifactThumbnailer {
  private readonly queue: ThumbnailQueue

  constructor(private readonly options: ArtifactThumbnailerOptions) {
    this.queue = options.queue ?? new ThumbnailQueue(options.log)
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

    const images: Partial<Record<ThumbnailScheme, Uint8Array>> = {}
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
      const image = await this.options.capture(html, { dark: scheme === 'dark', settleMs, offline: true, type: config.type })
      if (image && image.byteLength > 0) images[scheme] = image
    }
    const outcome = (result: ThumbnailOutcome['result'], reason?: ThumbnailOutcome['reason']) =>
      this.options.onOutcome?.({ kind: 'artifact', type: config.type, result, ...(reason ? { reason } : {}) })
    if (!images.light && !images.dark) {
      this.options.log?.(`[artifact-thumbnailer] empty capture for ${config.id}; leaving the placeholder`)
      outcome('skipped', 'empty')
      return
    }
    // Deleted while it was drawn: nothing is written, so no folder comes back (RUN-15 C20)
    if (!existsSync(artifactPaths(req.workspaceRootPath, req.id).config)) {
      this.options.log?.(`[artifact-thumbnailer] ${config.id} was deleted during its capture; nothing written`)
      outcome('skipped', 'deleted')
      return
    }
    // A newer version may have been written meanwhile: its own capture is queued behind this one
    try {
      writeArtifactThumbnail(req.workspaceRootPath, req.id, images, {
        version: version.n,
        digest: version.digest,
        width: THUMB_OUTPUT_WIDTH,
        height: THUMB_OUTPUT_HEIGHT,
      })
    } catch (error) {
      // A full disk or a folder removed meanwhile: the card keeps its placeholder (RUN-15 C21)
      const code = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error))
      this.options.log?.(`[artifact-thumbnailer] poster of ${config.id} v${version.n} skipped: ${code}`)
      outcome('skipped', writeFailureReason(error))
      return
    }
    outcome('written')
    this.options.onCaptured?.(req, version.n)
    this.options.log?.(`[artifact-thumbnailer] captured ${config.id} v${version.n} (${Object.keys(images).join(', ')})`)
  }
}
