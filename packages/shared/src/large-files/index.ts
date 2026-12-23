/**
 * Files kept in Git LFS (RPO-11). Git holds only a pointer of such a file, three short lines; its content is on the Git
 * host. A host that has the connections of the repositories (the cloud runner) fetches the content of one file when the
 * agent asks for it with `fetch_large_file`, for source and documents up to 50 MB. The desktop has no such host: there the
 * person's own Git LFS does it, and the tool is not offered.
 */
import { invalidateToolLists } from '../code-graph/index.ts'
import { fileTypeOf } from '../codebase-index/file-types.ts'

/** A larger file is not fetched. */
export const LARGE_FILE_MAX_BYTES = 50 * 1024 * 1024

/** The documents that the agent can read or convert, beside the types that the code index knows. */
const DOCUMENTS: ReadonlySet<string> = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'xlsm', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'csv', 'tsv', 'txt', 'md', 'xml', 'json', 'vsdx', 'eml', 'msg',
])

/** Whether the file at `path` is source or a document by its name. */
export function isFetchedType(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  const extension = dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
  return DOCUMENTS.has(extension) || fileTypeOf(name.toLowerCase(), extension) !== undefined
}

export type LargeFileRefusal =
  /** Nothing, or no plain file, is at the path. */
  | 'not_found'
  /** The path is in no checkout of a connected repository, or Git does not know the file. */
  | 'not_in_repository'
  /** It is no pointer. */
  | 'not_a_pointer'
  | 'type'
  | 'too_large'
  /** The Git host refused the connection's token. */
  | 'no_access'
  /** The Git host does not have the content (any more), or keeps no large files. */
  | 'missing'
  /** The workspace's network policy does not allow the server that has the content. */
  | 'blocked_host'
  | 'no_space'
  /** The content is not what the pointer says. */
  | 'wrong_content'
  | 'failed'
  | 'off'

export type LargeFileAnswer = { ok: true; path: string; bytes: number } | { ok: false; reason: LargeFileRefusal; bytes?: number }

export interface LargeFileHost {
  /** Whether chats are offered the tool now. */
  offered(): boolean
  /** Puts the content of the file at `path` (absolute, or from `folder`) in the place of its pointer. */
  fetch(request: { folder: string; path: string }): Promise<LargeFileAnswer>
}

let host: LargeFileHost | null = null

/** The host starts or stops fetching large files; null takes it away. */
export function setLargeFileHost(next: LargeFileHost | null): void {
  host = next
  invalidateToolLists()
}

export const largeFileHost = (): LargeFileHost | null => host

/** Whether a chat is offered `fetch_large_file` now. */
export const isLargeFileFetchOffered = (): boolean => host?.offered() === true

const megabytes = (bytes: number): string => `${(bytes / 1024 / 1024).toLocaleString('en-US', { maximumFractionDigits: 1 })} MB`

const REFUSED: Readonly<Record<LargeFileRefusal, string>> = {
  not_found: 'There is no file at this path.',
  not_in_repository: 'This path is not a file of a connected repository, so there is nothing to fetch.',
  not_a_pointer: 'This file is not kept in Git LFS: read it as it is.',
  type: 'Only source and documents are fetched, and this file is neither.',
  too_large: `The file is larger than ${megabytes(LARGE_FILE_MAX_BYTES)}, the most that is fetched.`,
  no_access: 'The Git host did not let this workspace read the content.',
  missing: 'The Git host does not have the content of this file.',
  blocked_host: "The Git host keeps the content on a server that this workspace's network does not allow.",
  no_space: 'There is not enough free disk space for the file.',
  wrong_content: 'The content did not match its checksum, so it was not kept.',
  failed: 'The content could not be fetched. Try once more in a moment.',
  off: 'Fetching large files is turned off here.',
}
const SAY_SO = 'Only its pointer is there: say that you could not read this file, and do not guess what is in it.'

/** What the agent is told. */
export function largeFileText(answer: LargeFileAnswer): string {
  if (answer.ok) {
    return `Fetched (${megabytes(answer.bytes)}). Read it at ${JSON.stringify(answer.path)}. It is a copy to read: Git takes no change of it into a commit.`
  }
  const known = answer.reason === 'not_found' || answer.reason === 'not_a_pointer' || answer.reason === 'not_in_repository'
  return `${REFUSED[answer.reason]}${answer.reason === 'too_large' && answer.bytes !== undefined ? ` It has ${megabytes(answer.bytes)}.` : ''}${known ? '' : ` ${SAY_SO}`}`
}
