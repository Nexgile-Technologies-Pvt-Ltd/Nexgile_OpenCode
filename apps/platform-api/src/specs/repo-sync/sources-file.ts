/**
 * `sources.json` (TRC-1.3): the sources of a spec's requirements, beside its documents in the repository layout
 * (docs/specs/repository.md, "Sources"). Written by the exports and the archives, read back by the import.
 *
 * One entry per source that counts, by document kind, in the order of the document's places: its id, its place
 * (`anchor`, and the words of the place, so that it is found again after a renumbering), and what it names. A
 * knowledge file is named by its id, version and the SHA-256 of that version's bytes. Its name, heading path and quote
 * are written only when everyone who reads the project's documents may read the file (one of the project, or of the
 * organisation); any other is `"restricted": true` without them, as a file attached to somebody's chat always is.
 * Nobody's name is written.
 *
 * Reading it back (`planSources`, `importSources`): an entry whose id the document has already, in any state, changes
 * nothing, so importing an export twice adds nothing and does not bring back what was taken away here. Any other
 * becomes a source with origin `imported` and an id made from the document's and the entry's, for the same reason. Its
 * file is looked for by id and version, then by SHA-256, among the files the importing person may read here; one that
 * is not here is kept as "file not in this project" (`missing_file_id`), and finds its file when the spec is imported
 * again after somebody added it. A quote is looked for in the file's text where that is kept: words that are not in it
 * are left out. An entry whose place the document does not have is left out.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_KINDS, REQUIREMENT_SOURCE_LIMITS, type RequirementSourceKind } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { compareAnchorIds, findSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model'
import { z } from 'zod'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import type { SpecsEventContext } from '../activity.ts'
import { insertSources, mayReadKnowledge, QuotedFiles, recordSourcesAdded, type CheckedSource, type NewSource, type SourceReader } from '../requirement-sources.ts'
import type { SpecsChangeActor } from '../store.ts'

export const SOURCES_FILE = 'sources.json'

/** Bytes of a `sources.json` an import reads: a spec's three documents can hold 6,000 sources with long quotes. */
export const SOURCES_FILE_MAX_BYTES = 8 * 1024 * 1024

const L = REQUIREMENT_SOURCE_LIMITS
const DOCUMENT_KINDS = ['requirements', 'bugfix', 'design', 'tasks'] as const
type DocumentKind = (typeof DOCUMENT_KINDS)[number]

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const text = (max: number) => z.string().trim().min(1).max(max)

/** One source. Keys this version does not know are left out when it is read, so a newer file is still read. */
export const SourcesFileEntry = z
  .object({
    id: z.uuid().toLowerCase(),
    anchor: text(L.anchorChars),
    /** The words of the place when it was written. */
    anchorText: z.string().max(L.quoteChars).default(''),
    kind: z.enum(REQUIREMENT_SOURCE_KINDS),
    /** A knowledge file: the version the source was read from, and the SHA-256 of its bytes (absent: not known here). */
    file: z.object({ id: z.uuid().toLowerCase(), version: z.number().int().min(1).max(2_147_483_647).nullish(), sha256: Sha256.nullish(), name: text(L.labelChars).nullish() }).optional(),
    /** Not everyone who reads the document may open it: no name, no headings, no quote. */
    restricted: z.literal(true).optional(),
    /** A chat's file, a work item or a comment of the project it was exported from. */
    ref: z.uuid().toLowerCase().optional(),
    label: text(L.labelChars).optional(),
    url: z.url({ protocol: /^https?$/ }).max(L.urlChars).optional(),
    headings: z.array(text(L.headingChars)).max(L.headings).optional(),
    quote: text(L.quoteChars * 2).optional(),
    quoteSha256: Sha256.optional(),
  })
  .refine((e) => (e.kind === 'knowledge') === (e.file !== undefined), { message: 'a knowledge source names its file' })
  .refine((e) => e.kind !== 'web' || e.url !== undefined, { message: 'a web source names its address' })
  .refine((e) => e.kind !== 'statement' || e.quote !== undefined, { message: 'a statement holds its words' })
export type SourcesFileEntry = z.infer<typeof SourcesFileEntry>

const SourcesFileJson = z.object({
  version: z.literal(1),
  documents: z.partialRecord(z.enum(DOCUMENT_KINDS), z.array(SourcesFileEntry).max(L.perDocument)),
})
export type SourcesFile = z.infer<typeof SourcesFileJson>

/** The parsed `sources.json`; null when it is not one. */
export function parseSourcesFile(content: string | null | undefined): SourcesFile | null {
  if (typeof content !== 'string') return null
  try {
    const parsed = SourcesFileJson.safeParse(JSON.parse(content))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

// ── writing ─────────────────────────────────────────────────────────────────

/** A source as its row and its file say (`loadExportSources`). */
export interface ExportSource {
  id: string
  documentKind: string
  anchor: string
  anchorText: string
  kind: RequirementSourceKind
  fileId: string | null
  fileVersion: number | null
  fileSha256: string | null
  fileName: string | null
  /** Everyone who reads the project's documents may read the file. */
  fileOpen: boolean
  refId: string | null
  url: string | null
  label: string | null
  headingPath: readonly string[]
  quote: string | null
  quoteSha256: string | null
}

function entryOf(s: ExportSource): SourcesFileEntry {
  const place = { id: s.id, anchor: s.anchor, anchorText: s.anchorText, kind: s.kind }
  const words = {
    ...(s.headingPath.length > 0 ? { headings: [...s.headingPath] } : {}),
    ...(s.quote !== null && s.quoteSha256 !== null ? { quote: s.quote, quoteSha256: s.quoteSha256 } : {}),
  }
  switch (s.kind) {
    case 'knowledge': {
      const file = { id: s.fileId!, version: s.fileVersion, ...(s.fileSha256 ? { sha256: s.fileSha256 } : {}) }
      return s.fileOpen ? { ...place, file: { ...file, ...(s.fileName ? { name: s.fileName } : {}) }, ...words } : { ...place, file, restricted: true }
    }
    case 'attachment':
      return { ...place, restricted: true, ...(s.refId ? { ref: s.refId } : {}) }
    case 'web':
      return { ...place, url: s.url!, ...(s.label ? { label: s.label } : {}), ...words }
    case 'work_item':
      return { ...place, ...(s.refId ? { ref: s.refId } : {}), ...(s.label ? { label: s.label } : {}) }
    case 'comment':
      return { ...place, ...(s.refId ? { ref: s.refId } : {}) }
    case 'statement':
      return { ...place, ...words }
  }
}

/** The text of `sources.json`: JSON with two spaces and a newline at the end; the same sources give the same bytes. */
export function sourcesJson(sources: readonly ExportSource[]): string {
  const documents: Partial<Record<DocumentKind, SourcesFileEntry[]>> = {}
  for (const kind of DOCUMENT_KINDS) {
    const own = sources.filter((s) => s.documentKind === kind)
    if (own.length === 0) continue
    documents[kind] = own.sort((a, b) => compareAnchorIds(a.anchor, b.anchor) || (a.id < b.id ? -1 : 1)).map(entryOf)
  }
  return `${JSON.stringify({ version: 1, documents }, null, 2)}\n`
}

/** Whether sources go along (`specs.requirement_sources`): while the switch is off none is written, and a file with them is left alone. */
export interface SourcesFileEnv {
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/** The `sources.json` of each of these specs that has, or once had, a source, by the spec's id. */
export async function loadSourcesFiles(tx: OrgTx, projectId: string, specIds: readonly string[]): Promise<Map<string, string>> {
  if (specIds.length === 0) return new Map()
  // a file that was deleted belonged to the project or the organisation: its name was kept with the source
  const rows = await tx.named('specs.repo_sync.sources')<ExportSource & { specId: string; counts: boolean }>`
    select d.spec_id as "specId", d.kind as "documentKind", r.removed_at is null and r.anchor_gone_at is null as counts,
           r.id, r.anchor, r.anchor_text as "anchorText", r.kind, coalesce(r.file_id, r.missing_file_id) as "fileId", r.file_version as "fileVersion", v.sha256 as "fileSha256",
           coalesce(f.name, r.label) as "fileName", r.ref_id as "refId", r.url, r.label, r.heading_path as "headingPath", r.quote, r.quote_sha256 as "quoteSha256",
           case when f.id is null then r.label is not null else f.project_id is null or f.project_id = ${projectId} end as "fileOpen"
    from requirement_sources r
    join spec_documents d on d.id = r.document_id and d.org_id = r.org_id and d.deleted_at is null
    left join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id and f.status <> 'deleted'
    left join knowledge_versions v on v.file_id = r.file_id and v.org_id = r.org_id and v.version = r.file_version
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and d.spec_id = any(${uuidArray(specIds)}::uuid[]) and r.activated_at is not null
    order by r.id`
  const bySpec = new Map<string, ExportSource[]>()
  for (const { specId, counts, ...source } of rows) {
    const list = bySpec.get(specId) ?? []
    // without its file (purged) and without a name nothing is left to say
    if (counts && (source.kind !== 'knowledge' || source.fileId !== null)) list.push(source)
    bySpec.set(specId, list)
  }
  return new Map([...bySpec].map(([specId, sources]) => [specId, sourcesJson(sources)]))
}

// ── reading ─────────────────────────────────────────────────────────────────

/** A spec's documents, with the text their places are looked for in. */
export interface SourcesDocument {
  id: string
  kind: string
  markdown: string
  /** An approved document takes no new source (as for a person). */
  locked: boolean
}

/** The id a source of another document gets here: the same one each time that entry is imported into this document. */
export function importedSourceId(documentId: string, entryId: string): string {
  const hash = new Bun.CryptoHasher('sha256').update(`requirement-source:${documentId}:${entryId}`).digest('hex')
  // the entry's own time first (a UUIDv7's first 48 bits), so that the sources keep their order in the lists
  const time = entryId[14] === '7' ? entryId.replace(/-/g, '').slice(0, 12) : hash.slice(0, 12)
  const variant = ((parseInt(hash[16]!, 16) & 0x3) | 0x8).toString(16)
  return `${time.slice(0, 8)}-${time.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

interface PlannedSource {
  document: SourcesDocument
  entry: SourcesFileEntry
  id: string
  source: NewSource
}

export interface SourcesPlan {
  add: PlannedSource[]
  /** Sources here whose file was not in this project, and is now. */
  found: Array<{ document: SourcesDocument; id: string; fileId: string; fileVersion: number }>
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim()
const cut = (value: string, max: number) => Array.from(value).slice(0, max).join('')
/** Text from the repository, as the source rows hold their own: one line, no credential, no longer than allowed. */
const clean = (value: string | null | undefined, max: number) => (value ? cut(oneLine(redactSecretsInText(value)), max) || null : null)

/** Where the entries' files are here: a version by its file's id, else by its bytes, among those `reader` may read. */
async function filesHere(tx: OrgTx, reader: SourceReader, projectId: string, entries: readonly SourcesFileEntry[]): Promise<(entry: SourcesFileEntry) => { fileId: string; version: number } | null> {
  const files = entries.flatMap((e) => (e.file ? [e.file] : []))
  if (files.length === 0 || !mayReadKnowledge(reader)) return () => null
  const ids = [...new Set(files.map((f) => f.id))]
  const shas = [...new Set(files.flatMap((f) => (f.sha256 ? [f.sha256] : [])))]
  const rows = await tx.named('specs.repo_sync.sources.files')<{ fileId: string; version: number; sha256: string }>`
    select v.file_id as "fileId", v.version, v.sha256 from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.org_id = v.org_id
    where v.org_id = ${tx.orgId} and f.status <> 'deleted' and (f.project_id is null or f.project_id = ${projectId})
      and (v.file_id = any(${uuidArray(ids)}::uuid[]) or v.sha256 = any(${uuidArray(shas)}::text[]))
    order by v.file_id, v.version desc`
  const readable = await readableKnowledgeFiles(tx, reader.userId, rows.map((r) => r.fileId))
  const mine = rows.filter((r) => readable.has(r.fileId))
  return ({ file }) => {
    if (!file) return null
    const named = mine.find((r) => r.fileId === file.id && r.version === file.version && (!file.sha256 || r.sha256 === file.sha256))
    const found = named ?? (file.sha256 ? mine.find((r) => r.sha256 === file.sha256) : undefined)
    return found ? { fileId: found.fileId, version: found.version } : null
  }
}

async function checkedOf(entry: SourcesFileEntry, here: { fileId: string; version: number } | null, files: QuotedFiles): Promise<{ checked: CheckedSource; missingFileId: string | null }> {
  const headingPath = (entry.headings ?? []).flatMap((h) => clean(h, L.headingChars) ?? [])
  const quote = clean(entry.quote, L.quoteChars)
  const base: CheckedSource = { kind: entry.kind, fileId: null, fileVersion: null, refId: null, url: null, label: null, headingPath: [], quote: null }
  switch (entry.kind) {
    case 'knowledge': {
      if (!here) return { checked: { ...base, fileVersion: entry.file!.version ?? null, label: clean(entry.file!.name, L.labelChars), headingPath, quote }, missingFileId: entry.file!.id }
      const checked = { ...base, fileId: here.fileId, fileVersion: here.version, headingPath, quote }
      // only the current version's text is kept: the words of an older one are taken as the file has them
      const text = quote === null ? null : await files.text(here.fileId)
      if (quote === null || !text || text.version !== here.version) return { checked, missingFileId: null }
      const found = text.find(quote, headingPath.at(-1))
      return { checked: typeof found === 'string' ? { ...checked, headingPath: [], quote: null } : { ...checked, headingPath: found.headingPath.slice(0, L.headings).map((h) => cut(oneLine(h), L.headingChars)), quote: cut(found.exact, L.quoteChars) }, missingFileId: null }
    }
    case 'web':
      return { checked: { ...base, url: new URL(entry.url!).href.slice(0, L.urlChars), label: clean(entry.label, L.labelChars), quote }, missingFileId: null }
    case 'statement':
      return { checked: { ...base, quote }, missingFileId: null }
    case 'work_item':
      return { checked: { ...base, refId: entry.ref ?? null, label: clean(entry.label, L.labelChars) }, missingFileId: null }
    case 'attachment':
    case 'comment':
      return { checked: { ...base, refId: entry.ref ?? null }, missingFileId: null }
  }
}

/** What importing `file` into these documents of the project adds and finds, with the rights of `reader`. */
export async function planSources(tx: OrgTx, reader: SourceReader, projectId: string, documents: readonly SourcesDocument[], file: SourcesFile): Promise<SourcesPlan> {
  const plan: SourcesPlan = { add: [], found: [] }
  const wanted = documents.flatMap((document) => (file.documents[document.kind as DocumentKind] ?? []).map((entry) => ({ document, entry, id: importedSourceId(document.id, entry.id) })))
  if (wanted.length === 0) return plan
  const rows = await tx.named('specs.repo_sync.sources.have')<{ id: string; documentId: string; missing: boolean }>`
    select id, document_id as "documentId", missing_file_id is not null and removed_at is null as missing from requirement_sources
    where org_id = ${tx.orgId} and document_id = any(${uuidArray([...new Set(wanted.map((w) => w.document.id))])}::uuid[])`
  const have = new Map(rows.map((r) => [`${r.documentId} ${r.id}`, r]))
  const here = await filesHere(tx, reader, projectId, wanted.map((w) => w.entry))
  const files = new QuotedFiles(tx, reader, projectId)
  const places = new Map(documents.map((d) => [d.id, sourceAnchorsOf(d.markdown, d.kind)]))
  const planned = new Set<string>()
  for (const { document, entry, id } of wanted) {
    const own = have.get(`${document.id} ${entry.id}`) ?? have.get(`${document.id} ${id}`)
    if (own) {
      const file = own.missing ? here(entry) : null
      if (file) plan.found.push({ document, id: own.id, fileId: file.fileId, fileVersion: file.version })
      continue
    }
    const anchor = findSourceAnchor(entry.anchor, entry.anchorText, places.get(document.id)!)
    if (!anchor || planned.has(id)) continue
    const { checked, missingFileId } = await checkedOf(entry, here(entry), files)
    if (checked.kind === 'statement' && checked.quote === null) continue
    planned.add(id)
    plan.add.push({ document, entry, id, source: { id, anchor, checked, suggestionId: null, origin: 'imported', missingFileId } })
  }
  return plan
}

/**
 * Writes what `planSources` found into documents that are not approved, one event a source. Answers how many it wrote
 * (one the place has already, and one past the limits of a document, are left out).
 */
export async function importSources(tx: OrgTx, events: SpecsEventContext, actor: SpecsChangeActor, reader: SourceReader, spec: { id: string; projectId: string }, documents: readonly SourcesDocument[], file: SourcesFile, now: Date): Promise<number> {
  const plan = await planSources(tx, reader, spec.projectId, documents.filter((d) => !d.locked), file)
  let written = 0
  for (const document of documents) {
    const doc = { id: document.id, projectId: spec.projectId, specId: spec.id }
    const add = plan.add.filter((p) => p.document.id === document.id)
    const made = await insertSources(tx, actor, doc, add.map((p) => p.source), now)
    const added = made.flatMap((m, i) => ('id' in m ? [{ id: m.id, kind: add[i]!.source.checked.kind, proposed: false }] : []))
    await recordSourcesAdded(tx, events, actor, doc, added)
    written += added.length
    for (const f of plan.found.filter((p) => p.document.id === document.id)) {
      const rows = await tx.named('specs.repo_sync.sources.found')<{ id: string }>`
        update requirement_sources set file_id = ${f.fileId}, file_version = ${f.fileVersion}, missing_file_id = null, label = null
        where org_id = ${tx.orgId} and id = ${f.id} and missing_file_id is not null returning id`
      written += rows.length
    }
  }
  return written
}
