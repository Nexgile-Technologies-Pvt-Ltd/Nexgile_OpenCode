/**
 * The rows of code imports (DBR-1.2, migration 0215; RPO-17, migration 0298): the imports of a project, their versions,
 * their Git objects and the repository each one is. Every function takes the caller's organisation transaction.
 *
 * An import can have 200,000 files, so a version is read tree by tree: a file is found along its path, and two versions
 * are compared only where their trees differ.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CODE_IMPORT_FOLDERS,
  CODE_IMPORT_LIMITS,
  codeVersionTag,
  type CodeImport,
  type CodeImportDatabase,
  type CodeImportFailure,
  type CodeImportKind,
  type CodeImportVersion,
  type CodeImportVersionDetail,
  type CodeImportVersionState,
  type CodePage,
} from '@nexgile/platform-client'
import type { DatabaseRoutine } from '@nexgile/shared/db-export'
import { defaultResourceGrants, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { specsResolver } from '../authz.ts'
import type { ArchiveResult } from './archives/read.ts'
import { readTreeObject, unpackObject, type GitObject, type TreeEntry } from './git-objects.ts'
import { OWN_FILES, type ImportFacts, type ReadingResult } from './reading.ts'

/** The branch every import has. */
export const IMPORT_BRANCH = 'main'

export interface ImportRow {
  id: string
  projectId: string
  kind: CodeImportKind
  name: string
  /** `repositories.id`; null until a version is ready. */
  gitRepositoryId: string | null
  /** The project's connection to it. */
  connectionId: string | null
  fullName: string | null
  createdAt: Date
  updatedAt: Date
}

export interface Changes {
  added: { total: number; items: string[] }
  changed: { total: number; items: string[] }
  removed: { total: number; items: string[] }
}

/** What is noted of an archive (`facts`). */
export type ArchiveFacts = Pick<ArchiveResult, 'format' | 'files' | 'links' | 'bytes' | 'folder' | 'leftOut'>

type DatabaseSummary = Omit<ImportFacts, 'schemas' | 'unreadable' | 'missing' | 'counts'>

export interface VersionRow {
  id: string
  importId: string
  number: number
  state: CodeImportVersionState
  failure: CodeImportFailure | null
  failedPath: string | null
  /** The uploaded file, or while it comes in parts the id it will have. */
  objectId: string | null
  /** The upload in parts, while it goes on. */
  uploadId: string | null
  named: string | null
  /** `2026-03-01` */
  dated: string | null
  fileName: string
  sizeBytes: number
  commitSha: string | null
  treeSha: string | null
  /** Without its long lists (`versionLists` has them). */
  facts: DatabaseSummary | Omit<ArchiveFacts, 'leftOut'> | null
  leftOut: number
  unreadable: number
  masked: number
  missing: number
  added: number
  changed: number
  removed: number
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  readyAt: Date | null
}

const IMPORT_COLUMNS = (tx: OrgTx) => tx.fragment`
  i.id, i.project_id as "projectId", i.kind, i.name, i.repository_id as "gitRepositoryId", r.full_name as "fullName",
  (select c.id from spec_project_repositories c where c.org_id = i.org_id and c.project_id = i.project_id and c.git_repository_id = i.repository_id) as "connectionId",
  i.created_at as "createdAt", i.updated_at as "updatedAt"`

/** A file that arrived whole and that storage still looks at is on its way to the job: it counts as being read, and nobody is asked to send it again. */
const VERSION_COLUMNS = (tx: OrgTx) => tx.fragment`
  v.id, v.import_id as "importId", v.number, case when v.state = 'uploading' and exists (
    select 1 from objects o where o.org_id = v.org_id and o.id = v.object_id and o.state = 'verifying') then 'processing' else v.state end as state, v.failure, v.failed_path as "failedPath", v.object_id as "objectId", v.upload_id as "uploadId",
  v.named, to_char(v.dated, 'YYYY-MM-DD') as dated, v.file_name as "fileName", v.size_bytes::float8 as "sizeBytes",
  v.commit_sha as "commitSha", v.tree_sha as "treeSha", v.facts - 'schemas' - 'unreadable' - 'missing' - 'counts' - 'leftOut' as facts,
  coalesce((v.facts #>> '{leftOut,total}')::int, 0) as "leftOut",
  coalesce((v.facts #>> '{unreadable,total}')::int, 0) as unreadable, coalesce((v.masked ->> 'total')::int, 0) as masked,
  coalesce(jsonb_array_length(v.facts -> 'missing'), 0) as missing, coalesce((v.changes #>> '{added,total}')::int, 0) as added,
  coalesce((v.changes #>> '{changed,total}')::int, 0) as changed, coalesce((v.changes #>> '{removed,total}')::int, 0) as removed,
  v.created_by as "createdBy", u.display_name as "createdByName", v.created_at as "createdAt", v.ready_at as "readyAt"`

export async function importsOfProject(tx: OrgTx, projectId: string): Promise<ImportRow[]> {
  return tx.named('specs.code_imports.list')<ImportRow>`
    select ${IMPORT_COLUMNS(tx)} from code_imports i left join repositories r on r.org_id = i.org_id and r.id = i.repository_id
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} order by i.created_at, i.id`
}

/** `lock`: what is going to happen to it. One that changes keeps nobody waiting who only names it, such as a comparison with a repository that is taken off. */
export async function getImport(tx: OrgTx, importId: string, opts: { lock?: 'change' | 'delete' } = {}): Promise<ImportRow | null> {
  if (opts.lock) {
    const how = opts.lock === 'delete' ? tx.fragment`for update` : tx.fragment`for no key update`
    await tx.named('specs.code_imports.lock')`select 1 from code_imports where org_id = ${tx.orgId} and id = ${importId} ${how}`
  }
  const [row] = await tx.named('specs.code_imports.get')<ImportRow>`
    select ${IMPORT_COLUMNS(tx)} from code_imports i left join repositories r on r.org_id = i.org_id and r.id = i.repository_id
    where i.org_id = ${tx.orgId} and i.id = ${importId}`
  return row ?? null
}

export async function requireImport(tx: OrgTx, importId: string, opts: { lock?: 'change' | 'delete' } = {}): Promise<ImportRow> {
  const row = await getImport(tx, importId, opts)
  if (!row) throw new ApiError('not_found')
  return row
}

/** The versions of these imports, newest first. */
export async function versionsOf(tx: OrgTx, importIds: readonly string[]): Promise<VersionRow[]> {
  if (importIds.length === 0) return []
  return tx.named('specs.code_imports.versions')<VersionRow>`
    select ${VERSION_COLUMNS(tx)} from code_import_versions v left join users u on u.id = v.created_by
    where v.org_id = ${tx.orgId} and v.import_id = any(${`{${importIds.join(',')}}`}::uuid[]) order by v.import_id, v.number desc`
}

export async function getVersion(tx: OrgTx, versionId: string, opts: { lock?: boolean } = {}): Promise<VersionRow | null> {
  if (opts.lock) await tx.named('specs.code_imports.version_lock')`select 1 from code_import_versions where org_id = ${tx.orgId} and id = ${versionId} for update`
  const [row] = await tx.named('specs.code_imports.version')<VersionRow>`
    select ${VERSION_COLUMNS(tx)} from code_import_versions v left join users u on u.id = v.created_by where v.org_id = ${tx.orgId} and v.id = ${versionId}`
  return row ?? null
}

/** The newest version that is ready, or the ready one of a commit (its first letters are enough). */
export async function readyVersion(tx: OrgTx, importId: string, commit?: string): Promise<VersionRow | null> {
  const [row] = await tx.named('specs.code_imports.ready_version')<VersionRow>`
    select ${VERSION_COLUMNS(tx)} from code_import_versions v left join users u on u.id = v.created_by
    where v.org_id = ${tx.orgId} and v.import_id = ${importId} and v.state = 'ready' and (${commit ?? null}::text is null or v.commit_sha like ${`${commit ?? ''}%`})
    order by v.number desc limit 1`
  return row ?? null
}

type Lists = Pick<CodeImportVersionDetail, 'kinds' | 'changedFiles' | 'maskedPlaces' | 'unreadableObjects' | 'missingRights' | 'leftOutFiles'>
const NOTHING = { total: 0, items: [] }

/** The long lists of a version. */
export async function versionLists(tx: OrgTx, versionId: string): Promise<Lists> {
  const [row] = await tx.named('specs.code_imports.version_lists')<{ facts: Partial<ImportFacts & ArchiveFacts> | null; masked: Lists['maskedPlaces'] | null; changes: Changes | null }>`
    select facts, masked, changes from code_import_versions where org_id = ${tx.orgId} and id = ${versionId}`
  return {
    kinds: Object.entries(row?.facts?.counts ?? {})
      .flatMap(([kind, objects]) => (objects === null ? [] : [{ kind: kind.slice(0, 200), objects }]))
      .sort((a, b) => (a.kind < b.kind ? -1 : 1))
      .slice(0, 200),
    changedFiles: row?.changes ?? { added: NOTHING, changed: NOTHING, removed: NOTHING },
    maskedPlaces: row?.masked ?? NOTHING,
    unreadableObjects: row?.facts?.unreadable ?? NOTHING,
    missingRights: row?.facts?.missing ?? [],
    leftOutFiles: row?.facts?.leftOut ?? NOTHING,
  }
}

// ── answers ─────────────────────────────────────────────────────────────────

export function versionJson(v: VersionRow): CodeImportVersion {
  const changes = { added: v.added, changed: v.changed, removed: v.removed }
  const done = v.state === 'ready' && v.facts && v.commitSha && v.readyAt ? { commitSha: v.commitSha, at: v.readyAt.toISOString(), facts: v.facts } : null
  return {
    id: v.id,
    number: v.number,
    state: v.state,
    failure: v.failure,
    failedPath: v.failedPath,
    named: v.named,
    dated: v.dated,
    fileName: v.fileName,
    sizeBytes: v.sizeBytes,
    createdAt: v.createdAt.toISOString(),
    createdByName: v.createdByName,
    ready:
      done && 'database' in done.facts
        ? {
            commitSha: done.commitSha,
            at: done.at,
            database: done.facts.database as CodeImportDatabase,
            server: done.facts.server,
            name: done.facts.name,
            exportedAt: done.facts.time,
            objects: done.facts.objects,
            unreadable: v.unreadable,
            masked: v.masked,
            missing: v.missing,
            changes,
          }
        : null,
    code: done && 'format' in done.facts ? { commitSha: done.commitSha, tag: codeVersionTag(v.number), at: done.at, ...done.facts, leftOut: v.leftOut, changes } : null,
  }
}

export function importJson(row: ImportRow, versions: readonly VersionRow[]): CodeImport {
  const mine = versions.filter((v) => v.importId === row.id)
  const current = mine.find((v) => v.state === 'ready')
  const latest = mine[0]
  return {
    id: row.id,
    projectId: row.projectId,
    kind: row.kind,
    name: row.name,
    repositoryId: row.connectionId,
    fullName: row.fullName,
    current: current ? versionJson(current) : null,
    latest: latest && latest !== current ? versionJson(latest) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

// ── writing ─────────────────────────────────────────────────────────────────

export async function insertImport(tx: OrgTx, i: { id: string; projectId: string; kind: CodeImportKind; name: string; createdBy: string; at: Date }): Promise<void> {
  await tx.named('specs.code_imports.insert')`
    insert into code_imports (id, org_id, project_id, kind, name, created_by, created_at, updated_at)
    values (${i.id}, ${tx.orgId}, ${i.projectId}, ${i.kind}, ${i.name}, ${i.createdBy}, ${i.at}, ${i.at})`
}

export interface NewVersion {
  id: string
  importId: string
  fileName: string
  sizeBytes: number
  objectId: string
  createdBy: string
  at: Date
  /** Of a folder of code. */
  code?: { named: string; dated: string; uploadId: string }
}

export async function insertVersion(tx: OrgTx, v: NewVersion): Promise<void> {
  await tx.named('specs.code_imports.insert_version')`
    insert into code_import_versions (id, org_id, import_id, number, state, object_id, upload_id, named, dated, file_name, size_bytes, created_by, created_at)
    select ${v.id}, ${tx.orgId}, ${v.importId}, coalesce(max(number), 0) + 1, 'uploading', ${v.objectId}, ${v.code?.uploadId ?? null}, ${v.code?.named ?? null}, ${v.code?.dated ?? null}::date,
      ${v.fileName}, ${v.sizeBytes}, ${v.createdBy}, ${v.at}
    from code_import_versions where org_id = ${tx.orgId} and import_id = ${v.importId}`
}

/** The names of the objects an import has. */
export async function knownObjects(tx: OrgTx, importId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.code_imports.known')<{ sha: string }>`select sha from code_import_objects where org_id = ${tx.orgId} and import_id = ${importId}`
  return new Set(rows.map((r) => r.sha))
}

/** Bytes of packed objects sent in one statement; base64 in JSON is a third larger. */
const BATCH_BYTES = 4 * 1024 * 1024
const BATCH_ROWS = 2_000

export async function insertObjects(tx: OrgTx, importId: string, version: number, objects: readonly GitObject[]): Promise<void> {
  let batch: Array<{ sha: string; type: string; size: number; data: string }> = []
  let bytes = 0
  const flush = async () => {
    if (batch.length === 0) return
    await tx.named('specs.code_imports.insert_objects')`
      insert into code_import_objects (org_id, import_id, sha, type, version, size_bytes, data)
      select ${tx.orgId}, ${importId}, o.sha, o.type, ${version}, o.size, decode(o.data, 'base64')
      from jsonb_to_recordset((${{ v: batch }}::jsonb) -> 'v') as o(sha text, type text, size int, data text)
      on conflict do nothing`
    batch = []
    bytes = 0
  }
  for (const o of objects) {
    batch.push({ sha: o.sha, type: o.type, size: o.size, data: Buffer.from(o.data).toString('base64') })
    bytes += o.data.byteLength
    if (bytes >= BATCH_BYTES || batch.length >= BATCH_ROWS) await flush()
  }
  await flush()
}

/** One stored segment and the files in it (RPO-17). */
export async function insertSegment(tx: OrgTx, importId: string, version: number, s: { objectId: string; sizeBytes: number; files: ReadonlyArray<{ sha: string; size: number; at: number; length: number }> }): Promise<void> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.code_imports.insert_segment')`
    insert into code_import_segments (id, org_id, import_id, version, object_id, size_bytes, objects)
    values (${id}, ${tx.orgId}, ${importId}, ${version}, ${s.objectId}, ${s.sizeBytes}, ${s.files.length})`
  for (let i = 0; i < s.files.length; i += BATCH_ROWS) {
    await tx.named('specs.code_imports.insert_files')`
      insert into code_import_objects (org_id, import_id, sha, type, version, size_bytes, segment_id, segment_at, segment_length)
      select ${tx.orgId}, ${importId}, o.sha, 'blob', ${version}, o.size, ${id}, o.at, o.length
      from jsonb_to_recordset((${{ v: s.files.slice(i, i + BATCH_ROWS) } as unknown as Record<string, unknown>}::jsonb) -> 'v') as o(sha text, size int, at int, length int)`
  }
}

/** Takes away what an attempt at a version left; the answer: the stored objects of its segments. */
export async function dropObjectsOf(tx: OrgTx, importId: string, version: number): Promise<string[]> {
  await tx.named('specs.code_imports.drop_objects')`delete from code_import_objects where org_id = ${tx.orgId} and import_id = ${importId} and version = ${version}`
  const rows = await tx.named('specs.code_imports.drop_segments')<{ id: string }>`
    delete from code_import_segments where org_id = ${tx.orgId} and import_id = ${importId} and version = ${version} returning object_id as id`
  return rows.map((r) => r.id)
}

export async function codeVersionReady(tx: OrgTx, versionId: string, r: Pick<ArchiveResult, 'commitSha' | 'treeSha'> & { facts: ArchiveFacts }, changes: Changes, at: Date): Promise<void> {
  await tx.named('specs.code_imports.code_ready')`
    update code_import_versions set state = 'ready', failure = null, failed_path = null, object_id = null, upload_id = null, commit_sha = ${r.commitSha}, tree_sha = ${r.treeSha},
      facts = ${r.facts as unknown as Record<string, unknown>}::jsonb, changes = ${changes as unknown as Record<string, unknown>}::jsonb, ready_at = ${at}
    where org_id = ${tx.orgId} and id = ${versionId}`
}

/** All parts of a file arrived: a job reads it now. */
export async function versionArrived(tx: OrgTx, versionId: string): Promise<boolean> {
  const rows = await tx.named('specs.code_imports.arrived')`
    update code_import_versions set state = 'processing', upload_id = null where org_id = ${tx.orgId} and id = ${versionId} and state = 'uploading' returning id`
  return rows.length > 0
}

export async function versionReady(tx: OrgTx, versionId: string, r: Pick<ReadingResult, 'commitSha' | 'treeSha' | 'facts' | 'masked' | 'routines'>, changes: Changes, at: Date): Promise<void> {
  await tx.named('specs.code_imports.ready')`
    update code_import_versions set state = 'ready', failure = null, object_id = null, commit_sha = ${r.commitSha}, tree_sha = ${r.treeSha}, facts = ${r.facts as unknown as Record<string, unknown>}::jsonb,
      masked = ${r.masked as unknown as Record<string, unknown>}::jsonb, changes = ${changes as unknown as Record<string, unknown>}::jsonb, routines = (${{ v: r.routines } as unknown as Record<string, unknown>}::jsonb) -> 'v', ready_at = ${at}
    where org_id = ${tx.orgId} and id = ${versionId}`
  // only the newest one is compared: the lists of the others would be kept for nothing
  await tx.named('specs.code_imports.old_routines')`
    update code_import_versions set routines = null where org_id = ${tx.orgId} and id <> ${versionId} and routines is not null
      and import_id = (select import_id from code_import_versions where org_id = ${tx.orgId} and id = ${versionId})`
}

export async function versionFailed(tx: OrgTx, versionId: string, failure: CodeImportFailure, path: string | null = null): Promise<boolean> {
  const rows = await tx.named('specs.code_imports.failed')`
    update code_import_versions set state = 'failed', failure = ${failure}, failed_path = ${path || null}, object_id = null, upload_id = null where org_id = ${tx.orgId} and id = ${versionId} and state in ('uploading', 'processing') returning id`
  return rows.length > 0
}

export async function routinesOfVersion(tx: OrgTx, versionId: string): Promise<{ routines: DatabaseRoutine[]; schemas: string[] }> {
  const [row] = await tx.named('specs.code_imports.routines')<{ routines: DatabaseRoutine[] | null; schemas: string[] | null }>`
    select routines, facts -> 'schemas' as schemas from code_import_versions where org_id = ${tx.orgId} and id = ${versionId}`
  return { routines: row?.routines ?? [], schemas: row?.schemas ?? [] }
}

// ── the kept repository ─────────────────────────────────────────────────────

/** Where a blob's content is: here, or in a segment in object storage (`blobs.ts` reads both). */
export interface BlobPlace {
  size: number
  data: Uint8Array | null
  objectId: string | null
  at: number | null
  length: number | null
}

export async function blobPlace(tx: OrgTx, importId: string, sha: string): Promise<BlobPlace | null> {
  const [row] = await tx.named('specs.code_imports.blob')<BlobPlace>`
    select o.size_bytes as size, o.data, s.object_id as "objectId", o.segment_at as at, o.segment_length as length
    from code_import_objects o left join code_import_segments s on s.org_id = o.org_id and s.id = o.segment_id
    where o.org_id = ${tx.orgId} and o.import_id = ${importId} and o.sha = ${sha} and o.type = 'blob'`
  return row ?? null
}

/** Names sent in one statement. */
const NAMES = 2_000

function* batches(shas: readonly string[]): Generator<string> {
  for (let i = 0; i < shas.length; i += NAMES) yield `{${shas.slice(i, i + NAMES).join(',')}}`
}

/** The entries of these trees. */
async function treesOf(tx: OrgTx, importId: string, shas: readonly string[]): Promise<Map<string, TreeEntry[]>> {
  const out = new Map<string, TreeEntry[]>()
  for (const names of batches([...new Set(shas)])) {
    for (const t of await tx.named('specs.code_imports.trees')<{ sha: string; data: Uint8Array }>`
      select sha, data from code_import_objects where org_id = ${tx.orgId} and import_id = ${importId} and type = 'tree' and sha = any(${names}::text[])`)
      out.set(t.sha, readTreeObject(unpackObject(t.data)))
  }
  for (const sha of shas) if (!out.has(sha)) throw new Error('a tree of an import is missing')
  return out
}

const FOLDER = '40000'

export interface KeptEntry {
  path: string
  mode: string
  type: 'blob' | 'tree'
  sha: string
  size?: number
}

/** Every folder and file of a tree, with the sizes of the files. */
export async function entriesOf(tx: OrgTx, importId: string, treeSha: string): Promise<KeptEntry[]> {
  const trees = new Map<string, TreeEntry[]>()
  const blobs = new Set<string>()
  for (let level = [treeSha]; level.length > 0; ) {
    const next = new Set<string>()
    for (const [sha, entries] of await treesOf(tx, importId, level)) {
      trees.set(sha, entries)
      for (const e of entries) (e.mode === FOLDER ? next : blobs).add(e.sha)
    }
    level = [...next].filter((sha) => !trees.has(sha))
  }
  const sizes = new Map<string, number>()
  for (const names of batches([...blobs])) {
    for (const b of await tx.named('specs.code_imports.blob_sizes')<{ sha: string; size: number }>`
      select sha, size_bytes as size from code_import_objects where org_id = ${tx.orgId} and import_id = ${importId} and type = 'blob' and sha = any(${names}::text[])`)
      sizes.set(b.sha, b.size)
  }
  const out: KeptEntry[] = []
  const walk = (sha: string, folder: string) => {
    for (const e of trees.get(sha)!) {
      const path = `${folder}${e.name}`
      if (e.mode === FOLDER) {
        out.push({ path, mode: '040000', type: 'tree', sha: e.sha })
        walk(e.sha, `${path}/`)
      } else out.push({ path, mode: e.mode, type: 'blob', sha: e.sha, ...(sizes.has(e.sha) ? { size: sizes.get(e.sha)! } : {}) })
    }
  }
  walk(treeSha, '')
  return out
}

/** The file or folder at a path of a tree, read along the path only. */
export async function entryAt(tx: OrgTx, importId: string, treeSha: string, path: string): Promise<{ sha: string; mode: string; folder: boolean } | null> {
  const parts = path.split('/')
  let at = treeSha
  for (const [i, part] of parts.entries()) {
    const entry = (await treesOf(tx, importId, [at])).get(at)!.find((e) => e.name === part)
    if (!entry) return null
    if (i === parts.length - 1) return { sha: entry.sha, mode: entry.mode, folder: entry.mode === FOLDER }
    if (entry.mode !== FOLDER) return null
    at = entry.sha
  }
  return null
}

export interface ChangedPaths {
  added: string[]
  changed: string[]
  removed: string[]
}

/** The files that differ between two trees (null: none), sorted: folders that are the same in both are not read. */
export async function changedPaths(tx: OrgTx, importId: string, before: string | null, after: string | null): Promise<ChangedPaths> {
  const out: ChangedPaths = { added: [], changed: [], removed: [] }
  let level: Array<{ folder: string; before: string | null; after: string | null }> = before === after ? [] : [{ folder: '', before, after }]
  while (level.length > 0) {
    const trees = await treesOf(tx, importId, level.flatMap((l) => [l.before, l.after].filter((sha) => sha !== null)))
    const next: typeof level = []
    for (const l of level) {
      const [was, is] = [l.before, l.after].map((sha) => new Map((sha === null ? [] : trees.get(sha)!).map((e) => [e.name, e]))) as [Map<string, TreeEntry>, Map<string, TreeEntry>]
      for (const name of new Set([...was.keys(), ...is.keys()])) {
        const [old, now] = [was.get(name), is.get(name)]
        if (old?.sha === now?.sha && old?.mode === now?.mode) continue
        const path = `${l.folder}${name}`
        const [oldFolder, nowFolder] = [old?.mode === FOLDER, now?.mode === FOLDER]
        if (oldFolder || nowFolder) next.push({ folder: `${path}/`, before: oldFolder ? old!.sha : null, after: nowFolder ? now!.sha : null })
        const [oldFile, nowFile] = [old !== undefined && !oldFolder, now !== undefined && !nowFolder]
        if (oldFile && nowFile) out.changed.push(path)
        else if (nowFile) out.added.push(path)
        else if (oldFile) out.removed.push(path)
      }
    }
    level = next
  }
  for (const paths of [out.added, out.changed, out.removed]) paths.sort()
  return out
}

/** The same as it is kept and shown: without the files that say what a database's export is, and with an end. */
export function changesOf(paths: ChangedPaths, kind: CodeImportKind): Changes {
  const list = (all: readonly string[]) => {
    const own = kind === 'database' ? all.filter((p) => !OWN_FILES.has(p)) : all
    return { total: own.length, items: own.slice(0, CODE_IMPORT_LIMITS.listed) }
  }
  return { added: list(paths.added), changed: list(paths.changed), removed: list(paths.removed) }
}

/** Some paths of a version, from all over it. */
export async function somePaths(tx: OrgTx, importId: string, treeSha: string, max: number): Promise<string[]> {
  const files = (await entriesOf(tx, importId, treeSha)).filter((e) => e.type === 'blob')
  const step = Math.max(1, Math.ceil(files.length / max))
  return files.filter((_, i) => i % step === 0).map((e) => e.path)
}

/** A name that is safe in a path and a URL, from the database's own. */
export function repositoryName(name: string, kind: CodeImportKind = 'database'): string {
  const safe = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return safe.replace(/-+$/, '') || (kind === 'database' ? 'database' : 'code')
}

/** The repository an import is, made with its first version. `connect` ties it to the project. */
export async function makeRepository(tx: OrgTx, row: ImportRow, name: string, publicUrl: string, createdBy: string | null, at: Date): Promise<string> {
  await tx.named('specs.code_imports.names')`select pg_advisory_xact_lock(hashtextextended(${`specs.code_imports.names:${tx.orgId}`}, 0))`
  const [own] = await tx.named('specs.code_imports.installation')<{ id: string }>`
    select id from git_installations where org_id = ${tx.orgId} and provider = 'import' and removed_at is null`
  let installationId = own?.id
  if (!installationId) {
    installationId = Bun.randomUUIDv7()
    await tx.named('specs.code_imports.insert_installation')`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installationId}, ${tx.orgId}, 'import', ${tx.orgId}, 'imports', 'import', 'all', '{}'::jsonb, ${createdBy}, ${at}, ${at})`
  }
  const taken = new Set((await tx.named('specs.code_imports.taken_names')<{ name: string }>`
    select lower(full_name) as name from repositories where org_id = ${tx.orgId} and provider = 'import'`).map((r) => r.name))
  const base = `${CODE_IMPORT_FOLDERS[row.kind]}/${repositoryName(name, row.kind)}`
  let fullName = base
  for (let n = 2; taken.has(fullName.toLowerCase()); n++) fullName = `${base}-${n}`
  const id = Bun.randomUUIDv7()
  // addresses that hold for the row alone: citations and runners make theirs from the ids and names of the moment
  const url = `${publicUrl.replace(/\/+$/, '')}/api/v1/git/${fullName}`
  await tx.named('specs.code_imports.insert_repository')`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, archived, html_url, clone_url, pushed_at, synced_at)
    values (${id}, ${tx.orgId}, ${installationId}, 'import', ${row.id}, ${fullName}, ${IMPORT_BRANCH}, true, false, ${url}, ${`${url}.git`}, ${at}, ${at})`
  await tx.named('specs.code_imports.set_repository')`update code_imports set repository_id = ${id}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
  return id
}

/** The code page that the project chose for the EBCDIC files of the import's repository. */
export async function codePageOf(tx: OrgTx, row: ImportRow): Promise<CodePage | null> {
  const [connected] = await tx.named('specs.code_imports.code_page')<{ codePage: CodePage | null }>`select code_page as "codePage" from spec_project_repositories where org_id = ${tx.orgId} and id = ${row.connectionId}`
  return connected?.codePage ?? null
}

export async function repositoryPushed(tx: OrgTx, gitRepositoryId: string, at: Date): Promise<void> {
  await tx.named('specs.code_imports.pushed')`update repositories set pushed_at = ${at}, synced_at = ${at} where org_id = ${tx.orgId} and id = ${gitRepositoryId}`
}

export async function renameImport(tx: OrgTx, importId: string, name: string, at: Date): Promise<void> {
  await tx.named('specs.code_imports.rename')`update code_imports set name = ${name}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${importId}`
}

/** The import behind a repository, for the clients that get one; null when it is no import. */
export async function importOfRepository(tx: OrgTx, gitRepositoryId: string): Promise<{ id: string; projectId: string; kind: CodeImportKind } | null> {
  const [row] = await tx.named('specs.code_imports.of_repository')<{ id: string; projectId: string; kind: CodeImportKind }>`
    select id, project_id as "projectId", kind from code_imports where org_id = ${tx.orgId} and repository_id = ${gitRepositoryId}`
  return row ?? null
}

/** Deletes the import and everything made of it. The answer: its stored objects, the uploads that have not been read yet among them. */
export async function deleteImport(tx: OrgTx, row: ImportRow): Promise<{ objectIds: string[] }> {
  const stored = await tx.named('specs.code_imports.stored')<{ id: string }>`
    select object_id as id from code_import_versions where org_id = ${tx.orgId} and import_id = ${row.id} and object_id is not null and upload_id is null
    union all
    select object_id from code_import_segments where org_id = ${tx.orgId} and import_id = ${row.id}`
  await tx.named('specs.code_imports.delete')`delete from code_imports where org_id = ${tx.orgId} and id = ${row.id}`
  if (row.gitRepositoryId) await deleteRepository(tx, row.gitRepositoryId)
  return { objectIds: stored.map((o) => o.id) }
}

/** A repository of an import, with its place in workspaces and what the code index noted of it. */
export async function deleteRepository(tx: OrgTx, gitRepositoryId: string): Promise<void> {
  await tx.named('specs.code_imports.leave_workspaces')`delete from workspace_repositories where org_id = ${tx.orgId} and repository_id = ${gitRepositoryId}`
  await tx.named('specs.code_imports.leave_projects')`delete from spec_project_repositories where org_id = ${tx.orgId} and git_repository_id = ${gitRepositoryId}`
  await tx.named('specs.code_imports.delete_repository')`delete from repositories where org_id = ${tx.orgId} and id = ${gitRepositoryId} and provider = 'import'`
}

// ── authorization: an import resolves to its project ────────────────────────

export function registerCodeImportResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_code_import')) return
  registry.register(
    specsResolver('spec_code_import', async (tx, id) => {
      const rows = await tx.named('specs.authz.code_import')<{ projectId: string }>`select project_id as "projectId" from code_imports where id = ${id} and org_id = ${tx.orgId}`
      return rows[0] ? { projectId: rows[0].projectId } : null
    }),
  )
}

export const codeImportResource = (i: { params: { orgId: string; importId: string } }): ResourceRef => ({ type: 'spec_code_import', id: i.params.importId, orgId: i.params.orgId })
