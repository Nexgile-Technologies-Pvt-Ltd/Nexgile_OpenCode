/**
 * SGN-3 in the web app, without React: what a Word file or a PDF can be made of and what may go into it, the requests, the
 * sentences of a refusal, and which page asks for the dialog.
 *
 * A button calls `openFileDialog`; the area's `DocumentFileDialogHost` opens it. A request carries a number that grows,
 * so asking twice opens it again after it was closed.
 */
import { useSyncExternalStore } from 'react'
import {
  DOCUMENT_FILE_LIMITS,
  DOCUMENT_FILE_PARTS,
  type CombinedDownloadModule,
  type DocumentFileFailure,
  type DocumentFileFormat,
  type DocumentFilePart,
  type PlatformClient,
  type SpecDocumentFile,
} from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { browserTimeZone } from '../../format'
import { codeOf, detailNumber, detailString } from '../../shell/errors'
import { combinedProblem, tooManySpecs } from '../repo/CombinedDownload'
import type { SpecsProblem } from '../specs-errors'

/** The kill switch of new files and templates. */
export const DOCUMENT_FILES_FLAG = 'specs.document_files'

export type FileTarget =
  /**
   * `shared`: only this document is shared with the person, so the approvals of its spec are not theirs to see.
   * `variants`: its rules can be for some variants only, and the person may read which the project has (SCP-10).
   */
  | { of: 'document'; documentId: string; projectId: string; kind: SpecDocumentKind; shared: boolean; variants?: boolean }
  | { of: 'spec'; specId: string; projectId: string }
  /** A page's documents, as "Download as one file" joins them; with more than one module, the person picks. `folder`: only what is in it (DOC-7). `variant`: the one chosen on the page. */
  | { of: 'page'; projectId: string; modules: readonly [CombinedDownloadModule, ...CombinedDownloadModule[]]; specIds?: readonly string[] | undefined; folder?: { id: string; title: string } | undefined; variant?: readonly string[] | undefined }
  /** The list of a parity plan (RPL-1). */
  | { of: 'parity'; projectId: string; planId: string }
  /** A plan for a switch-over, or one run of it (RPL-5). */
  | { of: 'cutover'; projectId: string; planId: string; runId?: string }

export interface FileDialogRequest {
  orgId: string
  target: FileTarget
  seq: number
}

const SPEC_KINDS: ReadonlySet<SpecDocumentKind> = new Set(['requirements', 'bugfix', 'design', 'tasks'])
const REQUIREMENT_KINDS: ReadonlySet<SpecDocumentKind> = new Set(['requirements', 'bugfix'])

/** What can be ticked; nothing for a parity plan or a switch-over. Approvals are of specs, for the people of the project, and sources are of requirements. */
export function partsFor(target: FileTarget): readonly DocumentFilePart[] {
  // it is a list, and all of it
  if (target.of === 'parity' || target.of === 'cutover') return []
  const holds = (page: ReadonlySet<CombinedDownloadModule>, kinds: ReadonlySet<SpecDocumentKind>) =>
    target.of === 'spec' || (target.of === 'document' ? kinds.has(target.kind) : target.modules.some((m) => page.has(m)))
  const ofSpecs: ReadonlySet<CombinedDownloadModule> = new Set(['requirements', 'specs', 'complete'])
  const has: Record<DocumentFilePart, boolean> = {
    comments: true,
    suggestions: true,
    approvals: holds(ofSpecs, SPEC_KINDS) && !(target.of === 'document' && target.shared),
    sources: holds(ofSpecs, REQUIREMENT_KINDS),
  }
  return DOCUMENT_FILE_PARTS.filter((part) => has[part])
}

/** The project whose variants a file can be made for; null where its documents have none (SCP-10). */
export const variantsOf = (target: FileTarget): string | null =>
  target.of === 'parity' || target.of === 'cutover' || (target.of === 'document' && !target.variants) ? null : target.projectId

/** What is about the common text only, so not in the file of one variant. */
export const isOfCommonText = (part: DocumentFilePart): boolean => part === 'comments' || part === 'suggestions'

/** Asks for the file; throws the client's error. */
export function askForFile(client: Pick<PlatformClient, 'call'>, orgId: string, target: FileTarget, choice: { format: DocumentFileFormat; include: readonly DocumentFilePart[]; module?: CombinedDownloadModule; variant?: readonly string[] }, idempotencyKey: string): Promise<SpecDocumentFile> {
  const hasVariant = Boolean(choice.variant?.length)
  const include = choice.include.filter((part) => !hasVariant || !isOfCommonText(part))
  const options = { format: choice.format, include, timeZone: browserTimeZone() ?? 'UTC', ...(hasVariant ? { variant: [...choice.variant!] } : {}) }
  if (target.of === 'document') return client.call('specs.documentFiles.createForDocument', { params: { orgId, documentId: target.documentId }, body: options }, { idempotencyKey })
  const of = target.of === 'spec' ? { specId: target.specId } : target.of === 'parity' ? { parityPlanId: target.planId } : target.of === 'cutover' ? { cutoverPlanId: target.planId, ...(target.runId ? { runId: target.runId } : {}) } : { module: choice.module ?? target.modules[0], ...(target.specIds ? { specIds: [...target.specIds] } : {}), ...(target.folder ? { folderId: target.folder.id } : {}) }
  return client.call('specs.documentFiles.create', { params: { orgId, projectId: target.projectId }, body: { ...options, of } }, { idempotencyKey })
}

/** More specs than one file holds: said without a request. */
export const refusedAtOnce = (target: FileTarget): SpecsProblem | null => (target.of === 'page' ? tooManySpecs(target.specIds) : null)

/** The sentence of a refused request: the limits of a file have their own, the rest are the Specs sentences. */
export function fileProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'limit_reached') {
    const limit = detailString(error, 'limit')
    if (limit === 'document_files_unfinished') return { key: 'specs.docFiles.errors.unfinished', values: { max: detailNumber(error, 'max') ?? DOCUMENT_FILE_LIMITS.unfinishedPerPerson } }
    if (limit === 'document_file_bytes') return { key: 'specs.docFiles.errors.tooMuchText' }
  }
  return combinedProblem(error)
}

const FAILURE_KEYS: Record<DocumentFileFailure, string> = {
  gone: 'specs.docFiles.failed.gone',
  too_large: 'specs.docFiles.failed.tooLarge',
  timeout: 'specs.docFiles.failed.timeout',
  no_font: 'specs.docFiles.failed.noFont',
  failed: 'specs.docFiles.failed.failed',
}

/** Why a file could not be made. A PDF holds less than a Word file, so its sentence names that way out. */
export const failureKey = ({ format, failure }: Pick<SpecDocumentFile, 'format' | 'failure'>): string =>
  failure === 'too_large' && format === 'pdf' ? 'specs.docFiles.failed.tooLargePdf' : FAILURE_KEYS[failure ?? 'failed']

export const isFinished = (file: Pick<SpecDocumentFile, 'status'>): boolean => file.status === 'ready' || file.status === 'failed'

/** The file's own address (`specs.documentFiles.download`), read with the person's session. */
export function fileDownloadPath(orgId: string, fileId: string): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/document-files/${encodeURIComponent(fileId)}/download`
}

let request: FileDialogRequest | null = null
const listeners = new Set<() => void>()

export function openFileDialog(orgId: string, target: FileTarget): void {
  request = { orgId, target, seq: (request?.seq ?? 0) + 1 }
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const current = (): FileDialogRequest | null => request

export function useFileDialogRequest(): FileDialogRequest | null {
  return useSyncExternalStore(subscribe, current, current)
}
