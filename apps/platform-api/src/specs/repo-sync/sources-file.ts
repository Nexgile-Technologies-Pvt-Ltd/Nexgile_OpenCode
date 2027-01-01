/**
 * `sources.json` (TRC-1.3): the sources of a spec's requirements, beside its documents in the repository layout
 * (docs/specs/repository.md, "Sources"). Written by the exports and the archives, read back by the import.
 *
 * One entry per source that counts, by document kind, in the order of the document's places: its id, its place
 * (`anchor`, and the words of the place, so that it is found again after a renumbering), and what it names. A
 * knowledge file is named by its id, version and the SHA-256 of that version's bytes. Its name, heading path and quote
 * are written only when everyone who reads the project's documents may read the file (one of the project, or of the
 * organisation); any other is `"restricted": true` without them, as a file attached to somebody's chat always is.
 * Nobody's name is written. Lines of code (RUL-1) are named by repository, path, lines and commit: the code itself is
 * never written. A frame in Figma (DSI-5) is named by its address; what it showed is not written. An open point is not
 * written, nor is why the code of a rule was changed (DBR-3.2, `change`), a cell of a configuration table (DBR-2), what
 * was measured of a system (IMP-8, `measurement`) or what was seen of a program without source (DBR-10, `observation`):
 * others may read the repository. A ticket in Jira or a comment of it (JSY-3)
 * is named by its address, its key and the quoted words, as they were on the day it was named. A requirement of another
 * project (SGN-6, `shared`) is named by that project, its ID there and the version: its text is the document's own, and what the
 * other project did since is not written.
 *
 * The evidence and other sources of the feature documents are one file beside them, `.nexgile/features/sources.json`,
 * with the entries by feature (`featureSourcesJson`). It also says how far the rules can be relied on (RUL-2): why an
 * agent concluded a rule (an entry of the kind `conclusion`), the hash of the words that lines or a conclusion were
 * named for (`wording`), and which rules a person confirmed (`confirmed`, by feature), each with a seal of this
 * installation: a confirmation somebody wrote into the repository is none (specs/rule-confirmations.ts).
 *
 * Reading it back (`planSources`, `importSources`): an entry whose id the document has already, in any state, changes
 * nothing, so importing an export twice adds nothing and does not bring back what was taken away here. Any other
 * becomes a source with origin `imported` and an id made from the document's and the entry's, for the same reason. Its
 * file is looked for by id and version, then by SHA-256, among the files the importing person may read here; one that
 * is not here is kept as "file not in this project" (`missing_file_id`), and finds its file when the spec is imported
 * again after somebody added it. A quote is looked for in the file's text where that is kept: words that are not in it
 * are left out. An entry whose place the document does not have is left out. Lines of code are compared with the file
 * after the import (`specs.evidence.check`), and are "not checked yet" until then.
 */
import type { OrgTx } from '@nexgile/db'
import { CodePath, CommitSha, FEATURE_RULE_LIMITS, figmaPlaceOf, figmaUrlOf, NAMED_SOURCE_KINDS, PicturePart, REQUIREMENT_SOURCE_LIMITS, TAKEN_LIMITS, type NamedSourceKind } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { compareAnchorIds, findSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model'
import { z } from 'zod'
import { NOBODY, readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { ofProject } from '../../knowledge/shared/rule.ts'
import type { SpecsEventContext } from '../activity.ts'
import { codeSource, conclusionSource, insertSources, mayReadKnowledge, QuotedFiles, recordSourcesAdded, sharedSource, type CheckedSource, type NewSource, type SourceReader, type StoredPart } from '../requirement-sources.ts'
import { codeRepositories, type CodeRepository } from '../rule-evidence/check.ts'
import { exportConfirmations, type SealedConfirmation } from '../rule-confirmations.ts'
import type { CheckedCode } from '../rule-evidence/rows.ts'
import type { NamedRequirement } from '../shared-requirements/store.ts'
import type { SpecsChangeActor } from '../store.ts'
import { cleanLine } from '../taken/lists.ts'
import { sameBytes } from '../taken/same.ts'

/** Bytes of a `sources.json` an import reads: a spec's three documents can hold 6,000 sources with long quotes. */
export const SOURCES_FILE_MAX_BYTES = 8 * 1024 * 1024

const L = REQUIREMENT_SOURCE_LIMITS
const DOCUMENT_KINDS = ['requirements', 'bugfix', 'design', 'tasks'] as const
type DocumentKind = (typeof DOCUMENT_KINDS)[number]
/** The kinds an export writes. Any other one stays here: `entryOf` has no entry for it, and one without a kind makes the whole file unreadable. */
type WrittenKind = Exclude<NamedSourceKind, 'config_row'> | 'shared'
const WRITTEN_KINDS: readonly WrittenKind[] = [...NAMED_SOURCE_KINDS.filter((kind) => kind !== 'config_row'), 'shared']
const WRITTEN_LIST = `{${WRITTEN_KINDS.join(',')}}`
/** Most features one file names (a project has fewer). */
const FEATURES_MAX = 2_000

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const text = (max: number) => z.string().trim().min(1).max(max)

/** One source. Keys this version does not know are left out when it is read, so a newer file is still read. */
export const SourcesFileEntry = z
  .object({
    id: z.uuid().toLowerCase(),
    anchor: text(L.anchorChars),
    /** The words of the place when it was written. */
    anchorText: z.string().max(L.quoteChars).default(''),
    kind: z.enum(WRITTEN_KINDS),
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
    /** RUL-2: the words of the rule that lines or a conclusion were named for, as their hash; absent: those it has now. */
    wording: Sha256.optional(),
    /** RUL-1: lines of a repository; the lines themselves are read again from there. */
    code: z
      .object({
        repository: text(L.codeRepositoryChars),
        path: CodePath,
        lines: z.object({ from: z.number().int().min(1).max(10_000_000), to: z.number().int().min(1).max(10_000_000) }).refine((l) => l.to >= l.from && l.to - l.from < L.codeLines),
        commit: CommitSha.optional(),
        routine: text(L.codeRoutineChars).optional(),
        part: text(L.codePartChars).optional(),
      })
      .optional(),
    /** SGN-6: the requirement of another project whose text the place has. */
    shared: z.object({ project: z.object({ key: text(20), name: text(200) }), requirement: text(L.anchorChars), title: z.string().max(L.quoteChars), version: z.number().int().min(1).max(1_000_000) }).optional(),
    /** DPH-8: of a picture or a frame, the part that the place comes from: its kind, its name, what it says and where it is, in percent. */
    part: PicturePart.optional(),
  })
  .refine((e) => (e.kind === 'code') === (e.code !== undefined), { message: 'evidence from code names its lines' })
  .refine((e) => (e.kind === 'shared') === (e.shared !== undefined), { message: 'a shared requirement is named by its project, its ID and the version' })
  .refine((e) => (e.kind === 'knowledge') === (e.file !== undefined), { message: 'a knowledge source names its file' })
  .refine((e) => e.kind !== 'web' || e.url !== undefined, { message: 'a web source names its address' })
  .refine((e) => e.kind !== 'frame' || (e.url !== undefined && figmaPlaceOf(e.url)?.node != null), { message: 'a frame is named by its address in Figma' })
  .refine((e) => e.kind !== 'ticket' || (e.url !== undefined && e.label !== undefined && e.quote !== undefined), { message: 'a ticket is named by its address, its key and the words' })
  .refine((e) => e.kind !== 'statement' || e.quote !== undefined, { message: 'a statement holds its words' })
  .refine((e) => e.kind !== 'conclusion' || e.quote !== undefined, { message: 'a conclusion says why' })
export type SourcesFileEntry = z.infer<typeof SourcesFileEntry>

const SourcesFileJson = z.object({
  version: z.literal(1),
  documents: z.partialRecord(z.enum(DOCUMENT_KINDS), z.array(SourcesFileEntry).max(L.perDocument)),
})
export type SourcesFile = z.infer<typeof SourcesFileJson>

/** RUL-2: a rule a person confirmed: its id, the words, when, by whom (the id of an account) and the seal. */
const ConfirmedEntry = z.object({
  rule: text(L.anchorChars).optional(),
  text: text(FEATURE_RULE_LIMITS.ruleChars),
  at: z.iso.datetime(),
  by: z.uuid().toLowerCase().optional(),
  seal: z.string().max(100),
})

const byFeature = <T extends z.ZodType>(entries: T) => z.record(text(200), entries).refine((f) => Object.keys(f).length <= FEATURES_MAX)
/** The sources of the feature documents, by the feature's name. */
const FeatureSourcesJson = z.object({
  version: z.literal(1),
  features: byFeature(z.array(SourcesFileEntry).max(L.perDocument)),
  confirmed: byFeature(z.array(ConfirmedEntry).max(FEATURE_RULE_LIMITS.perFeature)).optional(),
})
export type FeatureSources = z.infer<typeof FeatureSourcesJson>

function parsed<T>(schema: z.ZodType<T>, content: string | null | undefined): T | null {
  if (typeof content !== 'string') return null
  try {
    return schema.safeParse(JSON.parse(content)).data ?? null
  } catch {
    return null
  }
}

/** The parsed `sources.json` of a spec; null when it is not one. */
export const parseSourcesFile = (content: string | null | undefined): SourcesFile | null => parsed(SourcesFileJson, content)
/** The parsed `sources.json` of the features (RUL-1); null when it is not one. */
export const parseFeatureSources = (content: string | null | undefined): FeatureSources | null => parsed(FeatureSourcesJson, content)

// ── writing ─────────────────────────────────────────────────────────────────

/** A source as its row and its file say (`loadExportSources`). */
export interface ExportSource {
  id: string
  documentKind: string
  anchor: string
  anchorText: string
  kind: WrittenKind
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
  wordingKey?: string | null
  code?: { repository: string; path: string; from: number; to: number; commit: string | null; routine: string | null; part: string | null } | null
  shared?: { named: NamedRequirement; version: number } | null
  /** DPH-8, as the source stores it. */
  part?: StoredPart | null
}

function entryOf(s: ExportSource): SourcesFileEntry {
  const place = { id: s.id, anchor: s.anchor, anchorText: s.anchorText, kind: s.kind }
  const wording = s.wordingKey ? { wording: s.wordingKey } : {}
  const { same: _same, ...picturePart } = s.part ?? { same: '' }
  const part = s.part ? { part: picturePart as PicturePart } : {}
  const words = {
    ...(s.headingPath.length > 0 ? { headings: [...s.headingPath] } : {}),
    ...(s.quote !== null && s.quoteSha256 !== null ? { quote: s.quote, quoteSha256: s.quoteSha256 } : {}),
  }
  switch (s.kind) {
    case 'knowledge': {
      const file = { id: s.fileId!, version: s.fileVersion, ...(s.fileSha256 ? { sha256: s.fileSha256 } : {}) }
      return s.fileOpen ? { ...place, file: { ...file, ...(s.fileName ? { name: s.fileName } : {}) }, ...words, ...part } : { ...place, file, restricted: true }
    }
    case 'attachment':
      return { ...place, restricted: true, ...(s.refId ? { ref: s.refId } : {}) }
    case 'web':
    case 'ticket':
      return { ...place, url: s.url!, ...(s.label ? { label: s.label } : {}), ...words }
    case 'frame':
      return { ...place, url: s.url!, ...(s.label ? { label: s.label } : {}), ...part }
    case 'work_item':
      return { ...place, ...(s.refId ? { ref: s.refId } : {}), ...(s.label ? { label: s.label } : {}) }
    case 'comment':
      return { ...place, ...(s.refId ? { ref: s.refId } : {}) }
    case 'statement':
      // a decision names its open point (`OP-12`), which stays in this project
      return { ...place, ...(s.label ? { label: s.label } : {}), ...words }
    case 'code': {
      const { repository, path, from, to, commit, routine, part } = s.code!
      return { ...place, code: { repository, path, lines: { from, to }, ...(commit ? { commit } : {}), ...(routine ? { routine } : {}), ...(part ? { part } : {}) }, ...wording }
    }
    case 'conclusion':
      return { ...place, quote: s.quote!, ...wording }
    case 'shared': {
      const { named, version } = s.shared!
      return { ...place, shared: { project: { key: named.key, name: named.name }, requirement: named.requirementId, title: named.title, version } }
    }
  }
}

const inOrder = (sources: ExportSource[]) => sources.sort((a, b) => compareAnchorIds(a.anchor, b.anchor) || (a.id < b.id ? -1 : 1)).map(entryOf)

/** The text of `sources.json`: JSON with two spaces and a newline at the end; the same sources give the same bytes. */
export function sourcesJson(sources: readonly ExportSource[]): string {
  const documents: Partial<Record<DocumentKind, SourcesFileEntry[]>> = {}
  for (const kind of DOCUMENT_KINDS) {
    const own = sources.filter((s) => s.documentKind === kind)
    if (own.length === 0) continue
    documents[kind] = inOrder(own)
  }
  return `${JSON.stringify({ version: 1, documents }, null, 2)}\n`
}

/** The text of the features' `sources.json`, by feature. */
export function featureSourcesJson(features: ReadonlyMap<string, ExportSource[]>, confirmed: ReadonlyMap<string, readonly SealedConfirmation[]> = new Map()): string {
  const named = (all: ReadonlyMap<string, readonly unknown[]>) => [...all.keys()].filter((name) => all.get(name)!.length > 0).sort((a, b) => (a < b ? -1 : 1))
  const rules = named(confirmed)
  const file = {
    version: 1,
    features: Object.fromEntries(named(features).map((name) => [name, inOrder(features.get(name)!)])),
    ...(rules.length > 0 ? { confirmed: Object.fromEntries(rules.map((name) => [name, confirmed.get(name)])) } : {}),
  }
  return `${JSON.stringify(file, null, 2)}\n`
}

/** Whether sources go along (`specs.requirement_sources`): while the switch is off none is written, and a file with them is left alone. */
export interface SourcesFileEnv {
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
  /** RUL-2: the keys that seal which rules a person confirmed (the first one, and those before it), and whether an import takes them over (`specs.rule_certainty`). */
  confirmations?: { keys: readonly [Uint8Array, ...Uint8Array[]]; taken: (who: { orgId: string; userId?: string }) => boolean }
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/** The `sources.json` of each of these specs that has, or once had, a source, by the spec's id. */
export async function loadSourcesFiles(tx: OrgTx, projectId: string, specIds: readonly string[]): Promise<Map<string, string>> {
  if (specIds.length === 0) return new Map()
  const bySpec = new Map<string, ExportSource[]>()
  for (const { specId, counts, name: _name, ...source } of await exportRows(tx, projectId, tx.fragment`d.spec_id = any(${uuidArray(specIds)}::uuid[])`)) put(bySpec, specId!, source, counts)
  return new Map([...bySpec].map(([specId, sources]) => [specId, sourcesJson(sources)]))
}

/** The `sources.json` of the project's features when one of them has, or once had, a source or a confirmed rule; null otherwise. */
export async function loadFeatureSources(tx: OrgTx, projectId: string, key: Uint8Array | null): Promise<string | null> {
  const byName = new Map<string, ExportSource[]>()
  for (const { counts, name, specId: _spec, ...source } of await exportRows(tx, projectId, tx.fragment`d.kind = 'feature' and d.spec_id is null and d.name is not null and d.retired_at is null`)) put(byName, name!, source, counts)
  const confirmed = key ? await exportConfirmations(tx, projectId, key) : new Map<string, SealedConfirmation[]>()
  return byName.size + confirmed.size > 0 ? featureSourcesJson(byName, confirmed) : null
}

function put(all: Map<string, ExportSource[]>, key: string, source: ExportSource, counts: boolean): void {
  const list = all.get(key) ?? []
  // without its file (purged) and without a name nothing is left to say
  if (counts && (source.kind !== 'knowledge' || source.fileId !== null) && (source.kind !== 'code' || source.code)) list.push(source)
  all.set(key, list)
}

async function exportRows(tx: OrgTx, projectId: string, which: ReturnType<OrgTx['fragment']>): Promise<Array<ExportSource & { specId: string | null; name: string | null; counts: boolean }>> {
  // a file that was deleted belonged to the project or the organisation: its name was kept with the source. A file with
  // readers of its own (SRC-6), or of a source for some projects (SRC-8), is `restricted` for whoever exports: the repository is read by others, and each export is the same
  return tx.readFilesAs('nobody', () => tx.named('specs.repo_sync.sources')<ExportSource & { specId: string | null; name: string | null; counts: boolean }>`
    select d.spec_id as "specId", d.name, d.kind as "documentKind", r.removed_at is null and r.anchor_gone_at is null as counts,
           r.id, r.anchor, r.anchor_text as "anchorText", r.kind, coalesce(r.file_id, r.missing_file_id) as "fileId", r.file_version as "fileVersion", v.sha256 as "fileSha256",
           coalesce(f.name, r.label) as "fileName", r.ref_id as "refId", r.url, r.label, r.heading_path as "headingPath", r.quote, r.quote_sha256 as "quoteSha256", r.wording_key as "wordingKey", r.part,
           -- the repository is read by more people than a list for named people alone (SCP-2)
           case when r.file_id = any ((select hidden_knowledge_files_of(${NOBODY}::uuid))::uuid[]) then false when f.id is null then r.label is not null else f.access_state = 'open' and (f.project_id is null or f.project_id = ${projectId}) end as "fileOpen",
           case when x.source_id is not null then jsonb_build_object('repository', x.repository, 'path', x.path, 'from', x.line_from, 'to', x.line_to, 'commit', x.commit_sha, 'routine', x.routine, 'part', x.part) end as code,
           case when w.source_id is not null then jsonb_build_object('named', w.named, 'version', w.version) end as shared
    from requirement_sources r
    join spec_documents d on d.id = r.document_id and d.org_id = r.org_id and d.deleted_at is null
    left join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id and f.status <> 'deleted'
    left join knowledge_versions v on v.file_id = r.file_id and v.org_id = r.org_id and v.version = r.file_version
    left join requirement_source_code x on x.source_id = r.id and x.org_id = r.org_id
    left join requirement_source_shared w on w.source_id = r.id and w.org_id = r.org_id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and ${which} and r.activated_at is not null
      and r.kind = any(${WRITTEN_LIST}::text[])
    order by r.id`)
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
    where v.org_id = ${tx.orgId} and f.status <> 'deleted' and ${ofProject(tx, projectId)}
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

async function checkedOf(entry: SourcesFileEntry, here: { fileId: string; version: number } | null, files: QuotedFiles, repositories: ReadonlyMap<string, CodeRepository>): Promise<{ checked: CheckedSource; missingFileId: string | null }> {
  const headingPath = (entry.headings ?? []).flatMap((h) => clean(h, L.headingChars) ?? [])
  const quote = clean(entry.quote, L.quoteChars)
  const base: CheckedSource = { kind: entry.kind, fileId: null, fileVersion: null, refId: null, url: null, label: null, headingPath: [], quote: null, code: null, cell: null }
  const part = entry.part ? { part: { ...entry.part, name: cleanLine(entry.part.name, TAKEN_LIMITS.nameChars), says: cleanLine(entry.part.says, TAKEN_LIMITS.saysChars), same: entry.file ? sameBytes(entry.file.sha256 ?? entry.file.id, entry.part) : (entry.url ?? '') } } : {}
  switch (entry.kind) {
    case 'knowledge': {
      if (!here) return { checked: { ...base, ...part, fileVersion: entry.file!.version ?? null, label: clean(entry.file!.name, L.labelChars), headingPath, quote }, missingFileId: entry.file!.id }
      const checked = { ...base, ...part, fileId: here.fileId, fileVersion: here.version, headingPath, quote }
      // only the current version's text is kept: the words of an older one are taken as the file has them
      const text = quote === null ? null : await files.text(here.fileId)
      if (quote === null || !text || text.version !== here.version) return { checked, missingFileId: null }
      const found = text.find(quote, headingPath.at(-1))
      return { checked: typeof found === 'string' ? { ...checked, headingPath: [], quote: null } : { ...checked, headingPath: found.headingPath.slice(0, L.headings).map((h) => cut(oneLine(h), L.headingChars)), quote: cut(found.exact, L.quoteChars) }, missingFileId: null }
    }
    // a ticket: the copy of the project it came from is not the one here, so nothing says what became of it
    case 'ticket':
    case 'web':
      return { checked: { ...base, url: new URL(entry.url!).href.slice(0, L.urlChars), label: clean(entry.label, L.labelChars), quote }, missingFileId: null }
    case 'frame':
      // `insertSources` finds the frame, when its file was chosen for this project
      return { checked: { ...base, ...part, url: figmaUrlOf(figmaPlaceOf(entry.url!)!), label: clean(entry.label, L.labelChars) }, missingFileId: null }
    case 'statement':
      return { checked: { ...base, label: clean(entry.label, L.labelChars), quote }, missingFileId: null }
    case 'work_item':
      return { checked: { ...base, refId: entry.ref ?? null, label: clean(entry.label, L.labelChars) }, missingFileId: null }
    case 'attachment':
    case 'comment':
      return { checked: { ...base, refId: entry.ref ?? null }, missingFileId: null }
    case 'code': {
      const { repository, path, lines, commit, routine, part } = entry.code!
      const here = repositories.get(repository.toLowerCase())
      const code: CheckedCode = {
        repositoryId: here?.id ?? null,
        repository: here?.fullName ?? repository,
        path,
        lineFrom: lines.from,
        lineTo: lines.to,
        commit: commit ?? null,
        blob: null,
        routine: clean(routine, L.codeRoutineChars),
        part: clean(part, L.codePartChars),
        text: null,
        state: 'unchecked',
        checkedAt: null,
      }
      return { checked: codeSource(code), missingFileId: null }
    }
    case 'conclusion':
      return { checked: conclusionSource(entry.quote!), missingFileId: null }
    case 'shared': {
      // named, and not followed: what is shared here may be another requirement than the one of the project it came from
      const { project, requirement, title, version } = entry.shared!
      const named = { key: project.key, name: clean(project.name, 200) ?? project.key, requirementId: requirement, title: clean(title, L.quoteChars) ?? '' }
      return { checked: sharedSource({ sharedId: null, version, named }), missingFileId: null }
    }
  }
}

/** The entries of a document in a spec's `sources.json`. */
export const entriesOfKind =
  (file: SourcesFile) =>
  (document: SourcesDocument): readonly SourcesFileEntry[] =>
    file.documents[document.kind as DocumentKind] ?? []

/** What importing a file's entries (`of`) into these documents of the project adds and finds, with the rights of `reader`. */
export async function planSources(tx: OrgTx, reader: SourceReader, projectId: string, documents: readonly SourcesDocument[], of: (document: SourcesDocument) => readonly SourcesFileEntry[]): Promise<SourcesPlan> {
  const plan: SourcesPlan = { add: [], found: [] }
  const wanted = documents.flatMap((document) => of(document).map((entry) => ({ document, entry, id: importedSourceId(document.id, entry.id) })))
  if (wanted.length === 0) return plan
  const rows = await tx.named('specs.repo_sync.sources.have')<{ id: string; documentId: string; missing: boolean }>`
    select id, document_id as "documentId", missing_file_id is not null and removed_at is null as missing from requirement_sources
    where org_id = ${tx.orgId} and document_id = any(${uuidArray([...new Set(wanted.map((w) => w.document.id))])}::uuid[])`
  const have = new Map(rows.map((r) => [`${r.documentId} ${r.id}`, r]))
  const here = await filesHere(tx, reader, projectId, wanted.map((w) => w.entry))
  const files = new QuotedFiles(tx, reader, projectId, 'leave_out')
  const repositories = new Map<string, CodeRepository>()
  if (wanted.some((w) => w.entry.kind === 'code')) for (const r of await codeRepositories(tx, projectId)) if (!repositories.has(r.fullName.toLowerCase())) repositories.set(r.fullName.toLowerCase(), r)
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
    const { checked, missingFileId } = await checkedOf(entry, here(entry), files, repositories)
    if ((checked.kind === 'statement' || checked.kind === 'conclusion') && !checked.quote) continue
    planned.add(id)
    plan.add.push({ document, entry, id, source: { id, anchor, checked, suggestionId: null, origin: 'imported', missingFileId, ...(entry.wording ? { wordingKey: entry.wording } : {}) } })
  }
  return plan
}

/**
 * Writes what `planSources` found into documents that are not approved, one event a source. Answers how many it wrote
 * (one the place has already, and one past the limits of a document, are left out).
 */
export async function importSources(tx: OrgTx, events: SpecsEventContext, actor: SpecsChangeActor, reader: SourceReader, of: { specId: string | null; projectId: string }, documents: readonly SourcesDocument[], entries: (document: SourcesDocument) => readonly SourcesFileEntry[], now: Date): Promise<number> {
  const plan = await planSources(tx, reader, of.projectId, documents.filter((d) => !d.locked), entries)
  let written = 0
  for (const document of documents) {
    const doc = { id: document.id, projectId: of.projectId, specId: of.specId }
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
