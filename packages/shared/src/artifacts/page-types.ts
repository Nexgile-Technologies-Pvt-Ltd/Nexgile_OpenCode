/**
 * Which artifact types are pages (ART-65, #307), and the page a version of one shows. Pure and
 * browser-safe.
 *
 * An `html` artifact's content is its page. An `app` artifact's content is one TSX module; the
 * server compiles it into a self-contained page when a version is saved (ART-67) and keeps that
 * page beside the version, at `built/v<n>.html` in the artifact's folder. Everything that shows
 * or checks a page (sandboxed frame, capabilities, render check, thumbnails, export, publish)
 * asks `isPageType` and reads the page with `pageContentOf`, never compares the type with html.
 */

import type { ArtifactType } from '@nexgile/core/types'

/** The types whose version is drawn as a page in the sandboxed frame. */
export const PAGE_ARTIFACT_TYPES = ['html', 'app'] as const satisfies readonly ArtifactType[]
export type PageArtifactType = (typeof PAGE_ARTIFACT_TYPES)[number]

/** Whether a version of `type` is (or builds into) a page: `html` and `app`. */
export function isPageType(type: unknown): type is PageArtifactType {
  return type === 'html' || type === 'app'
}

/** The folder beside `versions/` that keeps an app's built pages (ART-67 writes them). */
export const ARTIFACT_BUILT_DIRECTORY = 'built'

/** The file of version `n`'s built page inside `built/`: `v<n>.html`. */
export function builtPageFileName(n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new Error(`${n} is not a version number.`)
  return `v${n}.html`
}

/** The `app` type's state until its compiler (ART-67) lands: model-facing, in English. */
export const APP_TYPE_NOT_AVAILABLE = 'The app type is not available yet: make an html page instead (create_artifact with type "html").'

/** A page version that has no built page: an `app` version not built (yet, or any more). */
export class ArtifactPageNotBuiltError extends Error {
  readonly problem = 'not_built' as const
  constructor(readonly n: number) {
    super(`Version ${n} of this app has not been built into a page, so there is no page to show yet.`)
    this.name = 'ArtifactPageNotBuiltError'
  }
}

/** One version as `pageContentOf` reads it: its number, its content and, for an app, its built page. */
export interface PageVersionContent {
  n: number
  content: string
  /** The built page of an `app` version (`built/v<n>.html`); absent or null when there is none. */
  builtPage?: string | null
}

/**
 * The page a version shows: the content for `html`, the built page for `app`. Throws
 * `ArtifactPageNotBuiltError` for an `app` version without one, and an `Error` for a type that is
 * not a page (callers ask `isPageType` first).
 */
export function pageContentOf(config: { type: ArtifactType }, version: PageVersionContent): string {
  switch (config.type) {
    case 'html':
      return version.content
    case 'app':
      if (typeof version.builtPage === 'string' && version.builtPage.length > 0) return version.builtPage
      throw new ArtifactPageNotBuiltError(version.n)
    default:
      throw new Error(`A ${config.type} artifact is not a page.`)
  }
}
