/**
 * SGN-3 in the web app, without React: what a Word file or a PDF can be made of and what may go into it, the requests, the
 * sentences of a refusal, and which page asks for the dialog.
 *
 * A button calls `openFileDialog`; the area's `DocumentFileDialogHost` opens it. A request carries a number that grows,
 * so asking twice opens it again after it was closed.
 */
import {
  DOCUMENT_FILE_LIMITS,
  DOCUMENT_FILE_PARTS,
  type CombinedDownloadModule,
  type DocumentFileFailure,
  type DocumentFileFormat,
  type DocumentFilePart,
  type OnePagePaper,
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
   * `onePage`: it is written for one page, so that is what the dialog begins with (PGE-7).
   */
  | { of: 'document'; documentId: string; projectId: string; kind: SpecDocumentKind; shared: boolean; variants?: boolean; onePage?: boolean }
  | { of: 'spec'; specId: string; projectId: string }
  /** A page's documents, as "Download as one file" joins them; with more than one module, the person picks. `folder`: only what is in it (DOC-7). `variant`: the one chosen on the page. */
  | { of: 'page'; projectId: string; modules: readonly [CombinedDownloadModule, ...CombinedDownloadModule[]]; specIds?: readonly string[] | undefined; folder?: { id: string; title: string } | undefined; variant?: readonly string[] | undefined }
  /** The list of a parity plan (RPL-1). */
  | { of: 'parity'; projectId: string; planId: string }
  /** A plan for a switch-over, or one run of it (RPL-5). */
  | { of: 'cutover'; projectId: string; planId: string; runId?: string }
  /** The report of a long run (WHL-5). */
  | { of: 'report'; projectId: string; runId: string }

const SPEC_KINDS: ReadonlySet<SpecDocumentKind> = new Set(['requirements', 'bugfix', 'design', 'tasks'])
const REQUIREMENT_KINDS: ReadonlySet<SpecDocumentKind> = new Set(['requirements', 'bugfix'])

const CODE_KINDS: ReadonlySet<SpecDocumentKind> = new Set(['requirements', 'bugfix', 'design', 'feature', 'product', 'system_design'])

/** What can be ticked; nothing for a parity plan, a switch-over or the report of a run. Approvals and what the code does are for the people of the project, approvals are of specs, and sources are of requirements. */
export function partsFor(target: FileTarget): readonly DocumentFilePart[] {
  // it is a list, and all of it
  if (target.of === 'parity' || target.of === 'cutover' || target.of === 'report') return []
  const holds = (page: ReadonlySet<CombinedDownloadModule>, kinds: ReadonlySet<SpecDocumentKind>) =>
    target.of === 'spec' || (target.of === 'document' ? kinds.has(target.kind) : target.modules.some((m) => page.has(m)))
  const ofSpecs: ReadonlySet<CombinedDownloadModule> = new Set(['requirements', 'specs', 'complete'])
  const has: Record<DocumentFilePart, boolean> = {
    comments: true,
    suggestions: true,
    approvals: holds(ofSpecs, SPEC_KINDS) && !(target.of === 'document' && target.shared),
    sources: holds(ofSpecs, REQUIREMENT_KINDS),
    code_today: target.of !== 'document' || (CODE_KINDS.has(target.kind) && !target.shared),
  }
  return DOCUMENT_FILE_PARTS.filter((part) => has[part])
}

/** What is ticked at first: whoever gets the file cannot look up in the project that the code does something else. */
export const partsAtFirst = (target: FileTarget): ReadonlySet<DocumentFilePart> => new Set(partsFor(target).filter((part) => part === 'code_today'))

/** The project whose variants a file can be made for; null where its documents have none (SCP-10). */
export const variantsOf = (target: FileTarget): string | null =>
  target.of === 'parity' || target.of === 'cutover' || target.of === 'report' || (target.of === 'document' && !target.variants) ? null : target.projectId

/** What is about the common text only, so not in the file of one variant. */
export const isOfCommonText = (part: DocumentFilePart): boolean => part === 'comments' || part === 'suggestions'

/** Asks for the file; throws the client's error. */
export function askForFile(client: Pick<PlatformClient, 'call'>, orgId: string, target: FileTarget, choice: { format: DocumentFileFormat; include: readonly DocumentFilePart[]; module?: CombinedDownloadModule; variant?: readonly string[]; onePage?: OnePagePaper }, idempotencyKey: string): Promise<SpecDocumentFile> {
  const hasVariant = Boolean(choice.variant?.length)
  const include = choice.include.filter((part) => !hasVariant || !isOfCommonText(part))
  const options = { format: choice.format, include, timeZone: browserTimeZone() ?? 'UTC', ...(hasVariant ? { variant: [...choice.variant!] } : {}) }
  if (target.of === 'document') return client.call('specs.documentFiles.createForDocument', { params: { orgId, documentId: target.documentId }, body: choice.onePage ? { ...options, include: [], onePage: choice.onePage } : options }, { idempotencyKey })
  const of = target.of === 'spec' ? { specId: target.specId } : target.of === 'parity' ? { parityPlanId: target.planId } : target.of === 'cutover' ? { cutoverPlanId: target.planId, ...(target.runId ? { runId: target.runId } : {}) } : target.of === 'report' ? { recoveryRunId: target.runId } : { module: choice.module ?? target.modules[0], ...(target.specIds ? { specIds: [...target.specIds] } : {}), ...(target.folder ? { folderId: target.folder.id } : {}) }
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
  not_one_page: 'specs.docFiles.failed.notOnePage',
  failed: 'specs.docFiles.failed.failed',
}

/** Why a file could not be made. A PDF holds less than a Word file, so its sentence names that way out. */
export const failureKey = ({ format, failure }: Pick<SpecDocumentFile, 'format' | 'failure'>): string =>
  failure === 'too_large' && format === 'pdf' ? 'specs.docFiles.failed.tooLargePdf' : FAILURE_KEYS[failure ?? 'failed']

export const isFinished = (file: Pick<SpecDocumentFile, 'status'>): boolean => file.status === 'ready' || file.status === 'failed'

/** A PDF of more text than one holds: a zip with several of them. */
export const isInVolumes = ({ format, fileName }: Pick<SpecDocumentFile, 'format' | 'fileName'>): boolean => format === 'pdf' && fileName !== null && fileName.endsWith('.zip')

/** The file's own address (`specs.documentFiles.download`), read with the person's session. */
export function fileDownloadPath(orgId: string, fileId: string): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/document-files/${encodeURIComponent(fileId)}/download`
}

/** Starts the download as a click on the link does. */
export function startDownload(href: string): void {
  const a = document.createElement('a')
  a.href = href
  a.download = ''
  a.rel = 'noopener'
  document.body.append(a)
  a.click()
  a.remove()
}

/** Where people print on Letter; everywhere else it is A4. */
const LETTER = new Set(['US', 'CA', 'MX', 'PH', 'PR', 'CL', 'CO', 'CR', 'DO', 'GT', 'NI', 'PA', 'SV', 'VE'])
/** A language that names no place, on a clock of the Americas or of the Philippines. */
const LETTER_LANGUAGES = new Set(['en', 'fil'])
/** The clocks of these places. A browser says "American English" all over the world. */
const LETTER_CLOCKS = /^(?:America|Canada|US|Chile|Mexico)\/|^(?:Pacific\/Honolulu|Asia\/Manila|UTC|Etc\/.+)$/
/** The paper that a person has in their printer, as far as the language and the clock of their browser say where they are. */
export function usualPaper(language: string = typeof navigator === 'undefined' ? '' : navigator.language, clock: string = browserTimeZone() ?? 'UTC'): OnePagePaper {
  const [, region] = /-([A-Z]{2})(?:-|$)/.exec(language) ?? []
  return LETTER_CLOCKS.test(clock) && (region ? LETTER.has(region) : LETTER_LANGUAGES.has(language)) ? 'letter' : 'a4'
}
