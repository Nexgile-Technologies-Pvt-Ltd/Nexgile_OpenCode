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

/**
 * Options of `artifacts:getPage`. `rows: 'kept'` (#550, Compare): the page holds the rows it keeps
 * now, read-only, as an export does (ART-46): reads answer them, writes are refused `read_only`, and
 * the other capabilities `unavailable`. Without it the page is as built, for the viewer's live bridge.
 */
export interface ArtifactPageOptions {
  rows?: 'kept'
}

/**
 * Result of `artifacts:getPage` (ART-68, #310): the page a version of a page artifact shows (an
 * html version's content, an app version's built page), or why there is none to show.
 */
export type ArtifactPageResult =
  /** `keptRows`: with `rows: 'kept'`, how many rows the page holds (0 when it keeps none or declares no `db`). */
  | { ok: true; n: number; html: string; keptRows?: number }
  | {
      ok: false
      n: number
      /** `not_built`: an app version with no built page that could not be built again; `unreadable`: the version cannot be read; `not_a_page`: the type is not a page. */
      problem: 'not_built' | 'unreadable' | 'not_a_page'
      error: string
    }

/**
 * The message an app's page posts to the frame's parent when it stops with an error (its error
 * boundary, an uncaught error or an unhandled rejection): `{ type, message }`. server-core's
 * `APP_ERROR_MESSAGE_TYPE` (app-build.ts, ART-67) writes it into the page; the viewer reads it here
 * (ART-68) to show the runtime error state. The two must stay equal (app-build.test.ts checks).
 */
export const APP_PAGE_ERROR_MESSAGE_TYPE = 'nexgile-app-error/v1'

/** The error an app's page posted, or null for any other message. The text is cut to 4,000 characters. */
export function appPageErrorOf(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const { type, message } = data as { type?: unknown; message?: unknown }
  if (type !== APP_PAGE_ERROR_MESSAGE_TYPE || typeof message !== 'string') return null
  const text = message.trim()
  return text ? text.slice(0, 4000) : null
}
