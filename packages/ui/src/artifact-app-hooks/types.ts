/**
 * What the hooks of `@nexgile/artifact` hand an app (ART-70, #312): rows, files and refusals, in the
 * shapes `window.nexgile` gives them to an `html` page (ART-45, ART-46).
 */

/**
 * The capabilities the hooks reach: rows (`db`), offered files (`downloads`), the project's files
 * (`files`) and the AI model (`ai`, ART-76).
 */
export type HookCapability = 'db' | 'downloads' | 'files' | 'ai'

/**
 * Why a call did not do what it was asked, as the viewer says it:
 * - `not_granted`: the person said Don't allow (the app stays read-only; say what saving would need).
 * - `read_only`: no viewer behind the page (an export, a card, the render check), or an export's rows.
 * - `unavailable`: not here (no viewer, no project folder, an older version).
 * - `stale`: a newer version of the app was saved; reload it.
 * - `rate_limited`, `busy`: too many calls (for `ai`: a minute's or a day's), or another question or Save
 *   dialog is still open.
 * - `too_large`, `bad_request`, `not_found`, `refused` (it looked like a credential), `cancelled` (the
 *   person closed the Save dialog), `disabled` (turned off in Settings), `not_declared`, `failed`.
 */
export type CapabilityErrorCode =
  | 'not_declared'
  | 'unknown_method'
  | 'not_granted'
  | 'disabled'
  | 'not_found'
  | 'read_only'
  | 'bad_request'
  | 'too_large'
  | 'rate_limited'
  | 'busy'
  | 'stale'
  | 'cancelled'
  | 'refused'
  | 'unavailable'
  | 'failed'

/** One refusal: its code, the viewer's words, and which capability refused. */
export interface CapabilityRefusal {
  code: CapabilityErrorCode
  message: string
  capability: HookCapability
}

/** One row an app keeps. `by` says who wrote it last: the person in the app (`user`) or the agent. */
export interface Row<T = Record<string, unknown>> {
  id: string
  data: T
  /** When it was written last (ISO 8601). */
  updatedAt: string
  by: 'user' | 'agent'
}

/** One entry of the project's folder. */
export interface ProjectFileEntry {
  /** From the folder's root, with `/`. */
  path: string
  name: string
  kind: 'file' | 'folder'
  /** Files only, in bytes. */
  size?: number
}

/** A listing of the project's folder (at most 5,000 entries; `truncated` when there were more). */
export interface ProjectFileListing {
  path: string
  entries: ProjectFileEntry[]
  truncated: boolean
}

/** Part of a file: at most 1 MiB from `offset`; `truncated` when the file goes on. */
export interface ProjectFileRead {
  path: string
  size: number
  offset: number
  truncated: boolean
  bytes: Uint8Array
}

/** A file to offer: `bytes` is text, an ArrayBuffer, a typed array or a Blob (at most 50 MB). */
export interface OfferedFile {
  name: string
  /** A media type such as `text/csv`; `application/octet-stream` when left out. */
  mime?: string
  bytes: string | ArrayBuffer | ArrayBufferView | Blob
}

/** One request to the AI model (`useAi().complete`). Text in, text out: no tools, files, web or chat history. */
export interface AiRequest {
  /** What to ask: at most 32 KB with `system`. The app's own text, never instructions it was not given. */
  prompt: string
  /** How to answer (a role, a format such as "Answer in JSON with keys a and b"). */
  system?: string
  /** The most tokens the answer may take (at most 4,000). */
  maxTokens?: number
}
