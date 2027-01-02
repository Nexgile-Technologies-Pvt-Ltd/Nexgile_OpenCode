/**
 * What a file is made from (SGN-3), collected with the rights of the person who asked for it and written into the
 * maker's folder: `job.json`, one file for each document and one for each picture (`content.ts`). One document at a time,
 * so a set of 50 MB is never in memory here.
 *
 * - The text is the document's stored Markdown, which holds its accepted text. With comments or open suggestions it is
 *   the shared document as it is stored now, because they point into that one.
 * - Comments are the open threads with their answers. One whose words are gone stands on the document's first block,
 *   under the words it was about.
 * - Pictures come from the document's attachments, those the person may read now; any other picture, one at another
 *   address included, is named only: nothing is loaded from anywhere else.
 * - A link to another document leads to its place in the file when it is in it, and to its page in the web app when not.
 * - A parity plan's list (RPL-1) is one document that is written here (`parity/document.ts`), with nothing beside it.
 * - Signatures (SGN-11) are in every file of a signed text, whatever was asked for: a table at its end.
 * - The approvals are the open ones of each spec, by phase; the sources are those the person may open (TRC-1), and a
 *   source they may not open is said to be one.
 * - A PDF of more text than its maker can hold is several volumes (BIG-1, `volumes.ts`), each with what belongs to its own documents.
 * - Where the code does something else today (QAL-2) stands below each such place, and as a list at the end (`code-today.ts`).
 */
import { join } from 'node:path'
import type { Db, OrgTx } from '@nexgile/db'
import { ATTACHMENT_IMAGE_TYPES, COMMENT_MENTION, DOCUMENT_FILE_LIMITS, isAttachmentVideoType, type CommentAnchor, type DocumentFileFormat, type DocumentFilePart, type DocumentFileSet, type RequirementSource, type CodeToday } from '@nexgile/platform-client'
import { placeOfPosition, textBlocks, yjsAdapter, type PlacedComment } from '@nexgile/spec-editor'
import type { JSONContent } from '@tiptap/core'
import { isGatedFlow, type SpecFlow } from '@nexgile/spec-model/flows'
import { compareAnchorIds, kindOfAnchorId, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { commentAuthor } from '@nexgile/shared/specs/comment-author'
import { commentKindLabel } from '@nexgile/shared/specs/comment-kind'
import { kindOfLabel } from '@nexgile/spec-model/skills/review'
import { ApiError } from '../../http/errors.ts'
import { held, ourLine } from '../../languages/in-place.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { readApprovals } from '../approvals.ts'
import type { PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { documentPath } from '../document-path.ts'
import { readableAttachment, type AttachmentRow } from '../attachments.ts'
import { effectiveRole, findLiveDocumentProject, type SpecsCheck } from '../authz.ts'
import { docOf, loadDocumentInTx } from '../collab/persistence.ts'
import { listThreads, type ThreadView } from '../comments.ts'
import { combinedContents, combinedFileStem, combinedFileTitle, combinedParts, combinedTitle, foldersBegun, numbered, type ChosenFolder, type CombinedEntry, type CombinedPart } from '../repo-sync/combined.ts'
import { listSources } from '../requirement-sources.ts'
import { signatureGroup, standingSignatures } from '../signatures/print.ts'
import { readSummaryRow } from '../summaries/store.ts'
import { chosenVariant, variantFileName, type ChosenVariant } from '../variants/store.ts'
import { savedName } from '@nexgile/spec-model/spec-names'
import { DETECT_MAX_CHARS } from '@nexgile/spec-model/text-language'
import type { DocFileAppendix, DocFileChanges, DocFileComment, DocFileDocument, DocFileItem, DocFileJob } from '../../doc-files/content.ts'
import { othersOf, remarksOf, todayAppendix, todayOf, type OtherToday } from './code-today.ts'
import { inVolumes } from './volumes.ts'
import { approverWord, fileWords, languageTag, NAMED_CHARS, namedPlace, phaseWord, sourceWord, type Translate } from './words.ts'

interface FileOptions {
  format: DocumentFileFormat
  include: DocumentFilePart[]
  timeZone: string
  /** SCP-10: the text of one variant. */
  variant?: string[]
}
/** A file of documents. */
export interface DocumentsRequest extends FileOptions {
  /** PGE-7: everything on one page of this paper (one document only). */
  onePage?: 'a4' | 'letter'
  of: { documentId: string } | Exclude<DocumentFileSet, { parityPlanId: string } | { cutoverPlanId: string } | { recoveryRunId: string }>
}
/** A file of a parity plan's list (`parity.ts`). */
export interface ParityRequest extends FileOptions {
  of: Extract<DocumentFileSet, { parityPlanId: string }>
  /** Whether the person could read the old system's rules when they asked: only then the file holds them. */
  oldRules?: boolean
}
/** A file of a plan for a switch-over, or of a run of it (`cutover.ts`). */
export interface CutoverRequest extends FileOptions {
  of: Extract<DocumentFileSet, { cutoverPlanId: string }>
}
/** A file of the report of a long run (`report.ts`). */
export interface ReportRequest extends FileOptions {
  of: Extract<DocumentFileSet, { recoveryRunId: string }>
  /** Lines that the person did not get when they asked, because they may not open what these are from. */
  closed?: number
}
/** What a file is made of: `spec_document_files.request`. */
export type DocumentFileRequest = DocumentsRequest | ParityRequest | CutoverRequest | ReportRequest

export const isParity = (request: DocumentFileRequest): request is ParityRequest => 'parityPlanId' in request.of
export const isCutover = (request: DocumentFileRequest): request is CutoverRequest => 'cutoverPlanId' in request.of
export const isReport = (request: DocumentFileRequest): request is ReportRequest => 'recoveryRunId' in request.of

export interface CollectEnv {
  db: Db
  objects: Pick<ObjectsService, 'read'>
  check: SpecsCheck
  publicUrl: string
  now: () => number
  /** The repositories whose code the person may open (QAL-2); asked outside a transaction. */
  personScope: PersonScopeCheck
  /** Whether what people decided at open points about rules is read. */
  decisions: (who: { orgId: string; userId: string }) => boolean
}

export interface Collected {
  /** The file's name without its extension. */
  name: string
  documents: number
  picturesLeftOut: number
  /** A PDF that would be too large for the maker: the folders in it with a job of their own each, one for each volume (`volumes.ts`). */
  volumes?: string[]
}

interface Project {
  id: string
  key: string
  name: string
  orgSlug: string
}

export interface FileScope {
  project: Project
  parts: CombinedPart[]
  /** The title, and the file's name. */
  title: string
  name: string
  variant: ChosenVariant | null
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

export const textLimit = () => new ApiError('limit_reached', 'The file would hold more than 50 MB of text: choose fewer documents.', { details: { limit: 'document_file_bytes', max: DOCUMENT_FILE_LIMITS.textBytes } })

export async function liveProject(tx: OrgTx, projectId: string): Promise<Project> {
  const [project] = await tx.named('specs.document_files.project')<Project>`
    select p.id, p.key, p.name, o.slug as "orgSlug" from spec_projects p join organizations o on o.id = p.org_id
    where p.org_id = ${tx.orgId} and p.id = ${projectId} and p.archived_at is null`
  if (!project) throw new ApiError('not_found')
  return project
}

/** What `of` names as `userId` may read it now: 404 when it is gone or not theirs, 422 over a limit. */
export async function resolveScope(tx: OrgTx, check: SpecsCheck, userId: string, projectId: string, { of, variant: codes }: Pick<DocumentsRequest, 'of' | 'variant'>, t: Translate): Promise<FileScope> {
  const scope = await documentsOf(tx, check, userId, projectId, of, t)
  const variant = codes ? await chosenVariant(tx, projectId, codes, 'body.variant') : null
  return { ...scope, name: variantFileName(scope.name, variant), variant }
}

async function documentsOf(tx: OrgTx, check: SpecsCheck, userId: string, projectId: string, of: DocumentsRequest['of'], t: Translate): Promise<Omit<FileScope, 'variant'>> {
  const project = await liveProject(tx, projectId)
  const actor = { userId, source: 'person' as const }
  if ('documentId' in of) {
    await check(tx, actor, 'document.read', { projectId, documentId: of.documentId, shared: true })
    const [d] = await tx.named('specs.document_files.document')<CombinedEntry & { specTitle: string | null; specSlug: string | null; flow: SpecFlow | null }>`
      select d.id, d.spec_id as "specId", d.kind, d.title, d.name, d.revision::float8 as revision, d.lock = 'approved' as approved,
        s.title as "specTitle", s.slug as "specSlug", s.workflow ->> 'flow' as flow
      from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = ${of.documentId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
    // DSI-1: an API contract is YAML or JSON for other tools, and is downloaded as the file it is
    if (!d || d.kind === 'contract') throw new ApiError('not_found')
    const { specTitle, specSlug, flow, ...entry } = d
    if (entry.specId === null) return { project, parts: [{ spec: null, documents: [entry] }], title: combinedTitle(entry), name: entry.name ? savedName(entry.name, entry.title) : `${project.key.toLowerCase()}-${entry.kind}` }
    const spec = { id: entry.specId, title: specTitle ?? '', gated: flow !== null && isGatedFlow(flow) }
    return { project, parts: [{ spec, documents: [entry] }], title: ourLine(`${held(spec.title)}: ${combinedTitle(entry)}`), name: `${savedName(specSlug!, spec.title)}-${entry.kind}` }
  }
  await check(tx, actor, 'document.read', { projectId })
  const { parts, folder }: { parts: CombinedPart[]; folder: ChosenFolder | null } = 'specId' in of
    // a spec's own file is about the spec, wherever it is
    ? { parts: (await combinedParts(tx, projectId, 'specs', { specIds: [of.specId] })).map(({ place: _, ...part }) => part), folder: null }
    : await combinedContents(tx, projectId, of.module, of)
  const ids = parts.flatMap((part) => part.documents.map((d) => d.id))
  const [size] = await tx.named('specs.document_files.size')<{ bytes: number }>`
    select coalesce(sum(size_bytes), 0)::float8 as bytes from spec_documents where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])`
  if (size!.bytes > DOCUMENT_FILE_LIMITS.textBytes) throw textLimit()
  if ('specId' in of) {
    const spec = parts[0]?.spec
    if (!spec) throw new ApiError('not_found')
    const [row] = await tx.named('specs.document_files.spec')<{ slug: string }>`select slug from specs where org_id = ${tx.orgId} and id = ${spec.id}`
    return { project, parts, title: spec.title, name: savedName(row!.slug, spec.title) }
  }
  const words = { requirements: t('specs.docFiles.file.of.requirements'), specs: t('specs.docFiles.file.of.specs'), product: t('specs.docFiles.file.of.product'), design: t('specs.docFiles.file.of.design'), complete: t('specs.docFiles.file.of.complete') }
  return { project, parts, title: ourLine(combinedFileTitle(held(project.name), folder && { ...folder, name: held(folder.name) }, words[of.module])), name: combinedFileStem(project.key, of.module, folder) }
}

/** Fills `folder` for `maker.ts`; 404 and 422 as `resolveScope`. A parity plan's list: `parity.ts`. */
export async function collectFile(env: CollectEnv, orgId: string, userId: string, projectId: string, request: DocumentsRequest, folder: string, t: Translate): Promise<Collected> {
  const inOrg = <T>(run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { userId, name: 'specs.document_files.collect' })
  const scope = await inOrg((tx) => resolveScope(tx, env.check, userId, projectId, request, t))
  // a spec without a document of this file is no part of it, so a folder begins with the first one that has some
  const parts = scope.parts.filter((part) => part.documents.length > 0)
  const volumes = request.format === 'pdf' && !('documentId' in request.of) ? inVolumes(parts, await inOrg((tx) => sizesOf(tx, parts))) : [parts]
  if (volumes.length === 1) return collectParts(env, orgId, userId, projectId, request, { ...scope, parts }, null, folder, t)
  const made: Collected[] = []
  for (const [i, own] of volumes.entries()) {
    const at = `volume-${i + 1}`
    made.push(await collectParts(env, orgId, userId, projectId, request, { ...scope, parts: own }, { number: i + 1, all: volumes.length }, join(folder, at), t))
  }
  const sum = (of: (c: Collected) => number) => made.reduce((n, c) => n + of(c), 0)
  return { name: scope.name, documents: sum((c) => c.documents), picturesLeftOut: sum((c) => c.picturesLeftOut), volumes: volumes.map((_, i) => `volume-${i + 1}`) }
}

/** The bytes of text of each document, by its id. */
async function sizesOf(tx: OrgTx, parts: readonly CombinedPart[]): Promise<Map<string, number>> {
  const ids = parts.flatMap((part) => part.documents.map((d) => d.id))
  const rows = await tx.named('specs.document_files.sizes')<{ id: string; bytes: number }>`
    select id, size_bytes::float8 as bytes from spec_documents where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.bytes]))
}

/** Fills `folder` with one file of these parts: the whole file, or a volume of it. */
async function collectParts(env: CollectEnv, orgId: string, userId: string, projectId: string, request: DocumentsRequest, scope: FileScope, volume: { number: number; all: number } | null, folder: string, t: Translate): Promise<Collected> {
  const inOrg = <T>(run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { userId, name: 'specs.document_files.collect' })
  const { parts } = scope
  const entries = parts.flatMap((part, p) => part.documents.map((document, i) => ({ document, spec: part.spec, first: i === 0, place: part.place, chapters: i === 0 ? foldersBegun(parts[p - 1], part) : [] })))
  const one = entries.length === 1 && 'documentId' in request.of
  const inFile = new Set(entries.map((e) => e.document.id))
  const dates = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: request.timeZone })
  const pictures = new PictureFolder(env, orgId, folder, (tx, id) => readableAttachment(tx, userId, id, env.check), userId)

  const today = request.include.includes('code_today') ? await todayIn(env, orgId, userId, projectId, [...inFile]) : new Map<string, CodeToday[]>()
  const day = (iso: string) => dates.format(new Date(iso))

  const items: DocFileItem[] = []
  const others: Array<{ title: string | null; others: OtherToday[] }> = []
  const sources: DocFileAppendix['groups'] = []
  const signed: DocFileAppendix['groups'] = []
  const signatures = await inOrg((tx) => standingSignatures(tx, entries.flatMap((e) => (e.spec ? [e.document.id] : []))))
  let sample = ''
  for (const [i, { document, spec, first, place, chapters }] of entries.entries()) {
    const file = `document-${i + 1}.json`
    const { content, revision, words, markdown, leftIds } = await inOrg((tx) => readContent(tx, env, userId, document, request.include, scope.variant, dates, t))
    if (sample.length < DETECT_MAX_CHARS) sample += `${words.slice(0, DETECT_MAX_CHARS)}\n`
    const attached = await pictures.take('markdown' in content.text ? content.text.markdown : JSON.stringify(content.text.json))
    content.pictures = attached.pictures
    content.videos = attached.videos
    content.links = await inOrg((tx) => linksOf(tx, env, scope.project, document.id, inFile))
    const named = one ? null : spec ? ourLine(`${held(spec.title)}: ${combinedTitle(document)}`) : combinedTitle(document)
    const own = othersOf({ id: document.id, kind: document.kind, markdown }, today, t, day)
    if (own.length > 0) {
      content.remarks = remarksOf(own, markdown, document.kind, content.text, t)
      others.push({ title: named, others: own })
    }
    await Bun.write(join(folder, file), JSON.stringify(content))
    const given = signatures.get(document.id)
    if (given) signed.push(signatureGroup(named, given, await inOrg((tx) => storedSum(tx, document.id)), t, scope.variant?.name ?? null))
    if (request.include.includes('sources')) {
      const rows = await inOrg((tx) => sourceRows(tx, userId, { id: document.id, projectId }, new Set(leftIds), dates, t))
      if (rows.length > 0) sources.push({ title: named, columns: sourceColumns(t), rows, empty: '' })
    }
    items.push({
      id: document.id,
      group: !one && spec && first ? numbered(place?.number, spec.title) : null,
      // DOC-7: the folders that begin here, and how deep it stands below them
      ...(place ? { chapters: chapters.map((f) => ({ level: f.level, text: numbered(f.number, f.name), about: f.description })), shift: place.folders.length + (spec ? 1 : 0) } : {}),
      title: combinedTitle(document),
      kind: document.kind,
      revision,
      line: one ? null : [spec ? '' : place?.number, versionLine({ ...document, revision }, spec, t)].filter(Boolean).join(' · '),
      file,
    })
  }

  const appendices: DocFileAppendix[] = []
  // SGN-11: every file of a signed text says who signed it, when and what for
  if (signed.length > 0) appendices.push({ title: t('specs.signatures.file.title'), groups: signed })
  if (request.include.includes('approvals')) appendices.push({ title: t('specs.docFiles.file.approvals.title'), groups: await approvalGroups(inOrg, scope, userId, one, dates, t) })
  if (request.include.includes('sources')) appendices.push({ title: t('specs.docFiles.file.sources.title'), groups: sources.length > 0 ? sources : [{ title: null, columns: sourceColumns(t), rows: [], empty: t('specs.docFiles.file.sources.none') }] })

  const differs = others.reduce((n, o) => n + o.others.length, 0)
  if (differs > 0) appendices.push(todayAppendix(others, t))

  const only = one ? { version: t('specs.docFiles.file.revision', { revision: items[0]!.revision }), state: await inOrg((tx) => stateOfOne(tx, entries[0]!, t)) } : { version: '', state: '' }
  const date = dates.format(new Date(env.now()))
  const job: DocFileJob = {
    format: request.format,
    head: {
      title: scope.title,
      subtitles: [scope.project.name, ...(volume ? [t('specs.docFiles.file.volume', { ...volume, first: titleOf(parts[0]!), last: titleOf(parts.at(-1)!) })] : []), ...(scope.variant ? [scope.variant.name] : []), [only.version, only.state, ...(one ? [] : [t('specs.docFiles.file.documents', { count: items.length })]), date].filter(Boolean).join(' · '), ...(differs > 0 ? [t('specs.codeToday.head', { count: differs })] : [])],
      ...only,
      project: scope.project.name,
      date,
      label: null,
      language: languageTag(sample),
      words: fileWords(t),
      appendices,
      ...(request.onePage ? { isOnePage: true, paper: request.onePage } : {}),
      ...(await inOrg((tx) => hasAiWords(tx, [...inFile])) ? { hasAiWords: true } : {}),
    },
    items,
    template: null,
  }
  await Bun.write(join(folder, 'job.json'), JSON.stringify(job))
  return { name: scope.name, documents: items.length, picturesLeftOut: pictures.leftOut }
}

/** What a part of a file is called: a spec, or a document of the project itself. */
const titleOf = (part: CombinedPart): string => (part.spec ? part.spec.title : combinedTitle(part.documents[0]))

const AGENTS = '{agent,automation,mcp}'
/**
 * Whether an agent wrote words of one of these: itself, in a run that began by itself, or as the program of a developer over MCP. Who changes a word
 * afterwards does not make the others their own.
 */
async function hasAiWords(tx: OrgTx, documentIds: readonly string[]): Promise<boolean> {
  const ids = `{${documentIds.join(',')}}`
  // a version gathers who changed the text since the one before; the last changes are in no version yet, and then in no list (`authors.ts`)
  const [row] = await tx.named('specs.document_files.ai_words')<{ has: boolean }>`
    select exists (select 1 from spec_document_versions v where v.org_id = ${tx.orgId} and v.document_id = any(${ids}::uuid[]) and v.sources && ${AGENTS}::text[])
      or exists (select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(${ids}::uuid[]) and (d.sources_since_version && ${AGENTS}::text[] or exists (
        select 1 from spec_document_updates u where u.org_id = d.org_id and u.document_id = d.id and u.id > d.authors_upto_update_id and u.source = 'server' and u.source_ref ->> 'kind' = any(${AGENTS}::text[])))) as has`
  return row!.has
}

// ── a document ──────────────────────────────────────────────────────────────

/** The SHA-256 of the document's text now. */
async function storedSum(tx: OrgTx, documentId: string): Promise<string | null> {
  const [row] = await tx.named('specs.document_files.sum')<{ sha256: string }>`select markdown_sha256 as sha256 from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  return row?.sha256 ?? null
}

const stateOf = (d: CombinedEntry, spec: CombinedPart['spec'], t: Translate): string => (d.approved ? t('specs.docFiles.file.approved') : spec?.gated ? t('specs.docFiles.file.notApproved') : '')

/** PGE-7: a one-page summary says that it is a draft, until a person said that this text is right. */
async function stateOfOne(tx: OrgTx, { document, spec }: { document: CombinedEntry; spec: CombinedPart['spec'] }, t: Translate): Promise<string> {
  const summary = document.kind === 'product' ? await readSummaryRow(tx, document.id) : null
  return summary && summary.right?.sha !== summary.sha ? t('specs.docFiles.file.draft') : stateOf(document, spec, t)
}

const versionLine = (d: CombinedEntry, spec: CombinedPart['spec'], t: Translate): string => [t('specs.docFiles.file.revision', { revision: d.revision }), stateOf(d, spec, t)].filter(Boolean).join(' · ')

/** What the code does in another way than these documents say; nothing for who was only shared one of them. */
async function todayIn(env: CollectEnv, orgId: string, userId: string, projectId: string, documentIds: readonly string[]): Promise<Map<string, CodeToday[]>> {
  const inOrg = <T>(run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { userId, name: 'specs.document_files.code_today' })
  if (!(await inOrg((tx) => hasRole(tx, userId, projectId)))) return new Map()
  const scope = await env.personScope({ orgId, projectId, userId })
  return inOrg((tx) => todayOf(tx, userId, projectId, documentIds, { readable: scope?.readable ?? null, decisions: env.decisions({ orgId, userId }) }, new Date(env.now())))
}

/** `markdown`: the accepted text; `leftIds`: the rules that are not for the variant, whose sources are not named then. */
async function readContent(tx: OrgTx, env: CollectEnv, userId: string, document: CombinedEntry, include: readonly DocumentFilePart[], variant: ChosenVariant | null, dates: Intl.DateTimeFormat, t: Translate): Promise<{ content: DocFileDocument; revision: number; words: string; markdown: string; leftIds: readonly string[] }> {
  const rest = { pictures: {}, links: {}, videos: [] }
  if (!include.includes('comments') && !include.includes('suggestions')) {
    const [row] = await tx.named('specs.document_files.text')<{ markdown: string; revision: number }>`
      select markdown, revision::float8 as revision from spec_documents where org_id = ${tx.orgId} and id = ${document.id} and deleted_at is null`
    if (!row) throw new ApiError('not_found')
    const { markdown, leftIds } = variant ? variant.text(row.markdown, document.kind) : { markdown: row.markdown, leftIds: [] }
    return { content: { text: { markdown }, changes: null, comments: [], ...rest }, revision: row.revision, words: markdown, markdown, leftIds }
  }
  const loaded = await loadDocumentInTx(tx, document.id)
  if (!loaded) throw new ApiError('not_found')
  const [stored] = await tx.named('specs.document_files.accepted_text')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${document.id}`
  const live = docOf(loaded)
  try {
    const node = yjsAdapter.read(live, loaded.kind)
    const content: DocFileDocument = {
      text: { json: node.toJSON() as JSONContent },
      changes: include.includes('suggestions') ? await openSuggestions(tx, document.id, t) : null,
      comments: [],
      ...rest,
    }
    if (include.includes('comments')) {
      const threads = await openThreads(tx, userId, document.id)
      const ranges = threads.map((thread) => thread.anchor as CommentAnchor)
      const found = yjsAdapter.commentPlaces(live, loaded.kind, ranges.filter((a) => a.type === 'range'))
      const blocks = textBlocks(node)
      let next = 0
      content.comments = threads
        .flatMap((thread, i) => {
          const at = ranges[i]!.type === 'range' ? (found[next++] ?? null) : undefined
          return commentOf(thread, at, blocks, dates, t) ?? []
        })
        .sort(inTextOrder)
    }
    return { content, revision: loaded.revision, words: node.textBetween(0, node.content.size, '\n'), markdown: stored?.markdown ?? '', leftIds: [] }
  } finally {
    live.destroy()
  }
}

/** Comments in the order in which a reader meets their numbers: those on the whole document first, then by where their words end. */
export function inTextOrder(a: Pick<DocFileComment, 'place' | 'endPlace' | 'to'>, b: Pick<DocFileComment, 'place' | 'endPlace' | 'to'>): number {
  const place = (c: typeof a) => c.endPlace ?? c.place ?? -1
  const end = (c: typeof a) => c.to ?? Number.MAX_SAFE_INTEGER
  return place(a) - place(b) || end(a) - end(b)
}

async function openSuggestions(tx: OrgTx, documentId: string, t: Translate): Promise<DocFileChanges> {
  const rows = await tx.named('specs.document_files.suggestions')<{ id: string; authorUserId: string | null; authorName: string | null; source: string; sourceRef: Record<string, unknown> | null; createdAt: Date }>`
    select s.id, s.author_user_id as "authorUserId", u.display_name as "authorName", s.source, s.source_ref as "sourceRef", s.created_at as "createdAt"
    from spec_suggestions s left join users u on u.id = s.author_user_id
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'pending'`
  return Object.fromEntries(rows.map((r) => [r.id, { author: commentAuthor({ ...r, sourceRef: r.sourceRef ?? {} }, t), at: r.createdAt.toISOString() }]))
}

/** The open threads that go into the file. What only members read stays out: the file is made to be sent to somebody. */
async function openThreads(tx: OrgTx, userId: string, documentId: string): Promise<ThreadView[]> {
  const threads: ThreadView[] = []
  let cursor: string | undefined
  do {
    const page = await listThreads(tx, userId, documentId, { status: 'open', limit: 500, cursor })
    threads.push(...page.items.filter((thread) => !thread.membersOnly))
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return threads
}

/** A thread as the file shows it; null when all its comments were deleted. `at`: undefined for one on the whole document, null when its words are gone. */
function commentOf(thread: ThreadView, at: PlacedComment | null | undefined, blocks: ReturnType<typeof textBlocks>, dates: Intl.DateTimeFormat, t: Translate): DocFileComment | null {
  const entries = thread.comments.flatMap((c) => {
    if (c.deletedAt) return []
    const text = [c.body.replace(COMMENT_MENTION, '@$1'), ...c.attachments.map((a) => t('specs.docFiles.file.attached', { name: a.name }))].join('\n')
    return [{ author: commentAuthor(c, t), at: c.createdAt, when: dates.format(new Date(c.createdAt)), text }]
  })
  const [said, ...answers] = entries
  if (!said) return null
  // RVW-1: what is wrong with these words, unless the text begins with it, as an agent's of before there were kinds does
  const first = thread.kind && kindOfLabel(said.text) === null ? { ...said, text: t('specs.docFiles.file.kind', { kind: commentKindLabel(thread.kind, t), text: said.text }) } : said
  const words = thread.anchor.type === 'range' ? thread.anchor.quote.exact.trim() : ''
  const about = (key: string) => (words ? { ...first, text: `${t(key, { words })}\n${first.text}` } : first)
  const start = at ? placeOfPosition(blocks, at.from) : null
  const end = at && start ? (placeOfPosition(blocks, at.to) ?? start) : null
  if (at && start && end) {
    return { place: start.place, from: start.offset, to: end.offset, ...(end.place > start.place ? { endPlace: end.place } : {}), entries: [at.textNow === null ? first : about('specs.docFiles.file.wordsWere'), ...answers] }
  }
  return { place: null, from: null, to: null, entries: [about('specs.docFiles.file.wordsGone'), ...answers] }
}

// ── pictures and links ──────────────────────────────────────────────────────

/** Puts the attachments a text shows into the folder, each once, up to `DOCUMENT_FILE_LIMITS.pictureBytes`. SRC-17 publishes with it too. */
export class PictureFolder {
  private readonly files = new Map<string, string | 'video' | null>()
  private bytes = 0
  leftOut = 0

  constructor(
    private readonly env: Pick<CollectEnv, 'db' | 'objects' | 'publicUrl'>,
    private readonly orgId: string,
    private readonly folder: string,
    /** The attachment, where whoever reads the file may see it. */
    private readonly attachment: (tx: OrgTx, id: string) => Promise<AttachmentRow | null>,
    private readonly userId?: string,
  ) {}

  async take(text: string): Promise<{ pictures: Record<string, string>; videos: string[] }> {
    const pictures: Record<string, string> = {}
    const videos: string[] = []
    const address = new RegExp(`((?:https?://[^\\s()<>"'\\\\/]+)?)/api/v1/orgs/${this.orgId}/attachments/(${UUID})`, 'gi')
    for (const [src, origin, id] of text.matchAll(address)) {
      if (origin && origin !== new URL(this.env.publicUrl).origin) continue
      const key = id!.toLowerCase()
      if (!this.files.has(key)) this.files.set(key, await this.fetch(key))
      const file = this.files.get(key)!
      if (file === 'video') videos.push(src)
      else if (file) pictures[src] = file
    }
    return { pictures, videos }
  }

  private async fetch(id: string): Promise<string | 'video' | null> {
    const { db, objects } = this.env
    const a = await db.withOrg(this.orgId, (tx) => this.attachment(tx, id), { ...(this.userId ? { userId: this.userId } : {}), name: 'specs.document_files.attachment' })
    if (!a?.objectId) return null
    if (isAttachmentVideoType(a.contentType)) return 'video'
    if (!(ATTACHMENT_IMAGE_TYPES as readonly string[]).includes(a.contentType)) return null
    if (this.bytes + a.sizeBytes > DOCUMENT_FILE_LIMITS.pictureBytes) {
      this.leftOut++
      return null
    }
    const name = `picture-${this.files.size + 1}`
    try {
      await Bun.write(join(this.folder, name), new Response(await objects.read(this.orgId, a.objectId)))
    } catch (err) {
      // its file is gone (an attachment is deleted before its row)
      if (err instanceof ApiError) return null
      throw err
    }
    this.bytes += a.sizeBytes
    return name
  }
}

/** The document's links that lead into the app: to another document of the file, or to a page of the web app. */
async function linksOf(tx: OrgTx, env: CollectEnv, project: Project, documentId: string, inFile: ReadonlySet<string>): Promise<Record<string, string>> {
  const rows = await tx.named('specs.document_files.links')<{ href: string; id: string; kind: string; name: string | null; specSlug: string | null }>`
    select l.href, d.id, d.kind, d.name, s.slug as "specSlug" from spec_document_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.target_document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where l.org_id = ${tx.orgId} and l.document_id = ${documentId} and l.kind = 'document' and d.project_id = ${project.id}`
  return Object.fromEntries(
    rows.flatMap(({ href, ...d }) => {
      const to = inFile.has(d.id) ? `document:${d.id}` : documentAddress(env.publicUrl, project, d)
      return to === null ? [] : [[href, to]]
    }),
  )
}

/** The page of a document in the web app; null for a kind without one. */
export function documentAddress(publicUrl: string, project: Pick<Project, 'orgSlug' | 'key'>, d: { id: string; kind: string; name: string | null; specSlug: string | null }): string | null {
  const path = documentPath(project.key, d)
  return path && `${publicUrl}/o/${project.orgSlug}${path}`
}

// ── approvals and sources ───────────────────────────────────────────────────

/** Whether the person has a role on the project: one who was only shared a document sees none of its approvals. */
export async function hasRole(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  const project = await findLiveDocumentProject(tx, projectId)
  return project !== null && (await effectiveRole(tx, { userId }, project)) !== null
}

async function approvalGroups(inOrg: <T>(run: (tx: OrgTx) => Promise<T>) => Promise<T>, scope: FileScope, userId: string, one: boolean, dates: Intl.DateTimeFormat, t: Translate): Promise<DocFileAppendix['groups']> {
  const columns = [t('specs.docFiles.file.approvals.phase'), t('specs.docFiles.file.approvals.person'), t('specs.docFiles.file.approvals.date'), t('specs.docFiles.file.approvals.revision'), t('specs.docFiles.file.approvals.note')]
  const empty = t('specs.docFiles.file.approvals.none')
  const groups: DocFileAppendix['groups'] = []
  if (await inOrg((tx) => hasRole(tx, userId, scope.project.id))) {
    for (const part of scope.parts) {
      if (!part.spec?.gated) continue
      const specId = part.spec.id
      const kinds = new Set<string>(part.documents.map((d) => d.kind))
      const { phases } = await inOrg((tx) => readApprovals(tx, { userId, source: 'person' }, specId))
      const rows = phases
        .filter((p) => kinds.has(p.phase))
        .flatMap((p) =>
          [...p.approvals]
            .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
            .map((a) => [
              a.step?.name ? `${phaseWord(p.phase, t)}: ${a.step.name}` : phaseWord(p.phase, t),
              approverWord(a, t),
              dates.format(new Date(a.createdAt)),
              a.outdated ? t('specs.docFiles.file.approvals.outdated', { revision: a.revision }) : String(a.revision),
              a.note ?? '',
            ]),
        )
      if (rows.length > 0 || one) groups.push({ title: one ? null : part.spec.title, columns, rows, empty })
    }
  }
  return groups.length > 0 ? groups : [{ title: null, columns, rows: [], empty }]
}

const sourceColumns = (t: Translate): string[] => [t('specs.docFiles.file.sources.requirement'), t('specs.docFiles.file.sources.kind'), t('specs.docFiles.file.sources.source'), t('specs.docFiles.file.sources.words')]

async function sourceRows(tx: OrgTx, userId: string, document: { id: string; projectId: string }, without: ReadonlySet<string>, dates: Intl.DateTimeFormat, t: Translate): Promise<string[][]> {
  const all: RequirementSource[] = []
  let cursor: string | undefined
  do {
    const page = await listSources(tx, { userId }, document, { cursor })
    all.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return rowsOfSources(all.filter((s) => !without.has(s.anchor)), dates, t)
}

/**
 * A row for each source, in the order of the document. The first of a requirement has its number and how it begins, the others the number alone. Of
 * lines of code that were changed since they were read it says so, and what stands there now: the words are those of then.
 */
export function rowsOfSources(sources: readonly RequirementSource[], dates: Intl.DateTimeFormat, t: Translate): string[][] {
  const place = (s: RequirementSource) => (s.readable ? [s.name, s.url].filter(Boolean).join('\n') : t('specs.docFiles.file.sources.hidden'))
  const changed = (s: RequirementSource): string[] => {
    if (s.code?.state !== 'changed') return []
    const said = s.code.changedAt === null ? t('specs.docFiles.file.sources.changed') : t('specs.docFiles.file.sources.changedOn', { date: dates.format(new Date(s.code.changedAt)) })
    return s.code.now ? [`${said} ${t('specs.docFiles.file.sources.now')}`, s.code.now.text] : [said]
  }
  const words = (s: RequirementSource) => s.quote ?? (s.code?.text ? [s.code.text, ...changed(s)].join('\n') : s.passageRemovedAt ? t('specs.docFiles.file.sources.removed', { date: dates.format(new Date(s.passageRemovedAt)) }) : '')
  const said = new Set<string>()
  const named = (s: RequirementSource) => {
    const isFirst = !said.has(s.anchor)
    said.add(s.anchor)
    return isFirst || kindOfAnchorId(s.anchor) === 'heading' ? namedPlace(s.anchor, s.anchorText, NAMED_CHARS) : writtenAnchorId(s.anchor).id
  }
  return [...sources].sort((a, b) => compareAnchorIds(a.anchor, b.anchor)).map((s) => [named(s), sourceWord(s, t), place(s), words(s)])
}
