/**
 * Import of specs from a connected repository (SPC-13 steps 4 and 5).
 *
 * Preview (`previewImport`, the route `specs.imports.create`): 10 an hour per project. The tree of the ref (a branch,
 * or a full commit sha) is listed once; under the specs folder each `<slug>/` folder's `requirements.md`, `bugfix.md`,
 * `design.md`, `tasks.md` and `workflow.json`, under the steering folder each `<name>.md` (`design-<name>.md` is the
 * system design document `<name>` when the project has one). Before any blob is read, the listing is checked: a file
 * over 512 KB is `refused: too_large` and never read, a folder or file name the layout does not allow `invalid_name`,
 * a symlink or submodule `not_a_file`, any other file of a spec folder `unknown_file`; more than 2,000 files, 200
 * specs or 50 MB of text answers 422 `import_too_large`. Each spec's type is its `workflow.json` flow, or, without one,
 * whether it has `bugfix.md` (the grammar's rule); a spec of the project whose type differs is `type_changed`. Each file
 * is then planned against the document here and the sync base (plan.ts), and the plan is stored (`spec_imports`):
 * nothing else changes.
 *
 * Apply (`applyImport`): every `conflict` needs a resolution (422 `unresolved_conflicts`). Under an advisory lock per
 * project and repository (a second apply, or an export running, answers 409 `export_running`), each file is applied
 * in path order, a spec's `workflow.json` after its documents: an `import` version of the document (which
 * materializes it), the plan made again against that text (an edit made since the preview is merged in; a file that
 * became a conflict answers 422 `unresolved_conflicts`), `applyServerChange` with source `import` through SPC-15's
 * `applyMarkdown` (only changed blocks) while the document is still at that revision (else up to three tries, then 409
 * `stale_revision`), a second `import` version, and the sync state (the repository's text, blob and commit become the
 * base of the next merge). A new spec is made with SPC-01's `createSpec` holding the repository's text; a new steering
 * file with SPC-08's `createProjectDoc`. The phases `workflow.json` approved that are not approved here become
 * approvals of the importing person with source `import` (`recordImportedApproval`), which lock their documents.
 * SPC-10's sync runs on each new `tasks.md` revision (a task ticked in the repository becomes Done). The first file
 * that fails stops the apply: the files before it stay applied and recorded (`applied`), the import is `failed` with
 * the error, and applying again continues with the next file.
 *
 * Activity and audit: `specs.repo.import_previewed`, `specs.repo.imported`, `specs.repo.import_failed` (counts and
 * codes, never text).
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  REPO_SYNC_LIMITS,
  SPEC_DOCUMENT_MAX_BYTES,
  PROJECT_DOC_NAME_PATTERN,
  type CreateSpecImportBody,
  type SpecImport,
  type SpecImportFile,
  type SpecImportRefusal,
  type SpecImportResolution,
  type SpecPhase,
} from '@nexgile/platform-client'
import { flowPhases, isPhaseApproved, parseWorkflowState, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar'
import { starterProjectDoc } from '@nexgile/spec-model/project-docs'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { recordSpecsEvent } from '../activity.ts'
import { recordImportedApproval, type ApprovalsEnv } from '../approvals.ts'
import { applyServerChange, ServerChangeStoredError } from '../collab/index.ts'
import { runMaterializedHandlers, type DocumentMaterialized } from '../collab/materialize.ts'
import { writeDocumentVersion } from '../collab/versions.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createSpec, getProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { refusalOf, repoRefOf } from './export.ts'
import type { GitHostClient, GitTreeEntry } from './git-host.ts'
import { SPEC_FILE_KINDS, WORKFLOW_FILE, type SpecDocumentKind, type SpecType } from './layout.ts'
import { conflictCount, planFile, resolveConflict, unresolved } from './plan.ts'
import {
  connectedRepository,
  getImport,
  importJson,
  importRunning,
  importsInLastHour,
  importTargets,
  insertImport,
  putSyncState,
  runningExport,
  stripPlanText,
  syncStates,
  trySyncLock,
  updateImport,
  type ConnectedRepository,
  type ImportRow,
  type ImportTargetDocument,
  type ImportTargetSpec,
  type SyncState,
} from './store.ts'

export interface ImportEnv {
  db: Db
  /** SPC-01's context (audit, limits, clock) for the specs and project documents an import makes. */
  specs: SpecsContext
  /** SPC-07's environment, for the approvals read from `workflow.json`. */
  approvals: ApprovalsEnv
  /** The Git host of a connected repository (GitHub with PLT-05's `repository_read` tokens; memory in the tests). */
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  maxDocumentBytes: number
  now: () => number
  logger: Logger
  /** `specs_repo_imports_total{result}`: previewed, applied, failed. */
  imports?: Pick<Counter, 'inc'>
  /** `specs_repo_import_files_total{result}`: the files of applied imports by their plan status. */
  importFiles?: Pick<Counter, 'inc'>
  /** `specs_repo_conflicts_total`: the conflicting regions previews found. */
  conflicts?: Pick<Counter, 'inc'>
  onVersionWritten?: (kind: 'import') => void
}

const SHA = /^[0-9a-f]{40,64}$/
/** The files a spec folder may hold. */
const SPEC_FILES = new Set(['requirements.md', 'bugfix.md', 'design.md', 'tasks.md', WORKFLOW_FILE])
/** Blobs read at once. */
const READ_CONCURRENCY = 8
/** A stored plan stays under the column's 8 MB check. */
const PLAN_MAX_BYTES = 7 * 1024 * 1024
/** Tries of one file whose document changed between its version and the change. */
const APPLY_TRIES = 3

const tooLarge = (limit: string, max: number, message: string) => new ApiError('import_too_large', message, { details: { limit, max } })

// ── the listing ─────────────────────────────────────────────────────────────

export interface ListedFile {
  path: string
  entry: GitTreeEntry
}

export interface Listing {
  /** Spec folders by slug: file name → entry. */
  specs: Map<string, Map<string, ListedFile>>
  /** Steering files by name (`<name>.md` without `.md`). */
  steering: Map<string, ListedFile>
  /** Files refused before anything was read. */
  refused: SpecImportFile[]
}

export const refusedFile = (path: string, reason: SpecImportRefusal, extra: Partial<SpecImportFile> = {}): SpecImportFile => ({
  path: path.slice(0, REPO_SYNC_LIMITS.pathChars),
  status: 'refused',
  reason,
  spec: null,
  kind: null,
  documentId: null,
  revision: null,
  blobSha: null,
  chunks: [],
  approvals: [],
  ...extra,
})

const notAFile = (e: GitTreeEntry) => e.type !== 'blob' || e.mode === '120000'
const blobShaOf = (e: GitTreeEntry) => (e.type === 'blob' && SHA.test(e.sha) ? e.sha : null)

/**
 * The tree's spec and steering files (see the file comment), refused ones apart; `paths` keeps only those files and the
 * files under those folders. Pure. 422 `import_too_large` past 2,000 files, 200 specs or 50 MB.
 */
export function listRepository(entries: readonly GitTreeEntry[], roots: { specsRoot: string; steeringRoot: string }, paths?: readonly string[]): Listing {
  const wanted = (path: string) => !paths || paths.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`))
  const out: Listing = { specs: new Map(), steering: new Map(), refused: [] }
  const badFolders = new Set<string>()
  let files = 0
  let bytes = 0
  const take = (f: ListedFile): boolean => {
    if (notAFile(f.entry)) {
      out.refused.push(refusedFile(f.path, 'not_a_file'))
      return false
    }
    if ((f.entry.size ?? 0) > SPEC_DOCUMENT_MAX_BYTES) {
      out.refused.push(refusedFile(f.path, 'too_large', { blobSha: blobShaOf(f.entry) }))
      return false
    }
    files += 1
    bytes += f.entry.size ?? 0
    return true
  }
  for (const entry of [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (entry.type === 'tree' || !wanted(entry.path)) continue
    if (entry.path.startsWith(`${roots.specsRoot}/`)) {
      const rest = entry.path.slice(roots.specsRoot.length + 1).split('/')
      if (rest.length < 2) {
        // a submodule where a spec folder would be; a file beside the folders (a README) is left alone
        if (entry.type === 'commit') out.refused.push(refusedFile(entry.path, 'not_a_file'))
        continue
      }
      const [slug, file] = rest as [string, string]
      if (!SPEC_NAME_REGEX.test(slug)) {
        if (!badFolders.has(slug)) out.refused.push(refusedFile(`${roots.specsRoot}/${slug}`, 'invalid_name'))
        badFolders.add(slug)
        continue
      }
      if (rest.length > 2 || !SPEC_FILES.has(file)) {
        out.refused.push(refusedFile(entry.path, 'unknown_file', { spec: slug }))
        continue
      }
      const f = { path: entry.path, entry }
      if (!take(f)) {
        out.refused[out.refused.length - 1]!.spec = slug
        continue
      }
      const folder = out.specs.get(slug) ?? new Map<string, ListedFile>()
      folder.set(file, f)
      out.specs.set(slug, folder)
      continue
    }
    if (entry.path.startsWith(`${roots.steeringRoot}/`)) {
      const rest = entry.path.slice(roots.steeringRoot.length + 1)
      if (rest.includes('/') || !rest.endsWith('.md')) continue // the steering folder holds other things too
      const name = rest.slice(0, -3)
      if (!PROJECT_DOC_NAME_PATTERN.test(name)) {
        out.refused.push(refusedFile(entry.path, 'invalid_name'))
        continue
      }
      const f = { path: entry.path, entry }
      if (take(f)) out.steering.set(name, f)
    }
  }
  if (files > REPO_SYNC_LIMITS.filesPerTransfer) throw tooLarge('files_per_import', REPO_SYNC_LIMITS.filesPerTransfer, `An import reads at most ${REPO_SYNC_LIMITS.filesPerTransfer} files: choose folders.`)
  if (out.specs.size > REPO_SYNC_LIMITS.specsPerTransfer) throw tooLarge('specs_per_import', REPO_SYNC_LIMITS.specsPerTransfer, `An import reads at most ${REPO_SYNC_LIMITS.specsPerTransfer} specs: choose folders.`)
  if (bytes > REPO_SYNC_LIMITS.importTextBytes) throw tooLarge('import_text_bytes', REPO_SYNC_LIMITS.importTextBytes, 'An import reads at most 50 MB of text: choose folders.')
  return out
}

/** Each listed file's text, by path; null for one that is not UTF-8. */
async function readTexts(host: GitHostClient, ref: ReturnType<typeof repoRefOf>, listing: Listing): Promise<Map<string, string | null>> {
  const all = [...[...listing.specs.values()].flatMap((m) => [...m.values()]), ...listing.steering.values()]
  const out = new Map<string, string | null>()
  let bytes = 0
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (let i = 0; i < all.length; i += READ_CONCURRENCY) {
    const batch = all.slice(i, i + READ_CONCURRENCY)
    const blobs = await Promise.all(batch.map((f) => host.readBlob(ref, f.entry.sha)))
    batch.forEach((f, j) => {
      const b = blobs[j]!
      bytes += b.byteLength
      if (b.byteLength > SPEC_DOCUMENT_MAX_BYTES) {
        out.set(f.path, null)
        return
      }
      try {
        out.set(f.path, decoder.decode(b))
      } catch {
        out.set(f.path, null)
      }
    })
    // a tree without sizes (GitHub gives them; a host may not) is checked as the bytes come
    if (bytes > REPO_SYNC_LIMITS.importTextBytes) throw tooLarge('import_text_bytes', REPO_SYNC_LIMITS.importTextBytes, 'An import reads at most 50 MB of text: choose folders.')
  }
  return out
}

// ── the plan ────────────────────────────────────────────────────────────────

export interface PlanTargets {
  specs: Map<string, ImportTargetSpec>
  projectDocs: ImportTargetDocument[]
  states: Map<string, SyncState>
}

/** The parsed `workflow.json` of a spec folder: undefined without one, null when it does not parse. */
export function workflowOf(text: string | null | undefined): SpecWorkflowState | null | undefined {
  if (text === undefined) return undefined
  if (text === null) return null
  try {
    return parseWorkflowState(JSON.parse(text))
  } catch {
    return null
  }
}

/** The type of a spec folder: its workflow's flow, or the grammar's rule (a `bugfix.md` makes a bugfix spec). */
export const typeOfFolder = (state: SpecWorkflowState | null | undefined, files: ReadonlyMap<string, unknown>): SpecType =>
  state ? (state.flow === 'bugfix' ? 'bugfix' : 'feature') : files.has('bugfix.md') ? 'bugfix' : 'feature'

/** The phases `theirs` approved that `ours` has not, in the flow's order. */
export function approvalsToImport(theirs: SpecWorkflowState, ours: SpecWorkflowState | null): SpecPhase[] {
  const flow = ours?.flow ?? theirs.flow
  return flowPhases(flow).filter((p) => isPhaseApproved(theirs, p) && !(ours && isPhaseApproved(ours, p))) as SpecPhase[]
}

/** Where a steering file goes: the document of that name here, or the system design document `<x>` for `design-<x>.md`. */
function steeringTarget(name: string, docs: readonly ImportTargetDocument[]): ImportTargetDocument | null {
  const design = name.startsWith('design-') ? docs.find((d) => d.kind === 'system_design' && d.name === name.slice('design-'.length)) : undefined
  return design ?? docs.find((d) => (d.kind === 'product' || d.kind === 'steering') && d.name === name) ?? null
}

/** The kind of a new steering file: a starter document's kind by name, else steering. */
export const newSteeringKind = (name: string): 'product' | 'steering' => starterProjectDoc(name)?.kind ?? 'steering'

function planDocument(path: string, spec: string | null, kind: SpecDocumentKind, doc: ImportTargetDocument, text: string, blobSha: string | null, states: Map<string, SyncState>): SpecImportFile {
  const base = states.get(doc.id)?.baseMarkdown ?? null
  const p = planFile({ base, mine: doc.markdown, theirs: text, kind })
  const file: SpecImportFile = { path, status: p.status, reason: null, spec, kind, documentId: doc.id, revision: doc.revision, blobSha, chunks: p.status === 'conflict' ? p.chunks : [], approvals: [] }
  if (p.status !== 'unchanged' && doc.lock === 'approved') return { ...file, status: 'refused', reason: 'document_locked', chunks: [] }
  return file
}

/** The plan of every listed file (see the file comment), sorted by path. Pure. */
export function buildPlan(listing: Listing, texts: ReadonlyMap<string, string | null>, targets: PlanTargets): SpecImportFile[] {
  const out: SpecImportFile[] = [...listing.refused]
  for (const [slug, files] of listing.specs) {
    const wf = files.get(WORKFLOW_FILE)
    const theirs = workflowOf(wf ? texts.get(wf.path) : undefined)
    const existing = targets.specs.get(slug) ?? null
    const repoType = typeOfFolder(theirs, files)
    const type = existing?.type ?? repoType
    for (const [name, f] of files) {
      const blobSha = blobShaOf(f.entry)
      const text = texts.get(f.path)
      if (existing && existing.type !== repoType) {
        out.push(refusedFile(f.path, 'type_changed', { spec: slug, blobSha }))
        continue
      }
      if (name === WORKFLOW_FILE) {
        if (!theirs) {
          out.push(refusedFile(f.path, 'invalid_workflow', { spec: slug, kind: 'workflow', blobSha }))
          continue
        }
        const ours = existing ? parseWorkflowState(existing.workflow) : null
        const approvals = approvalsToImport(theirs, ours)
        out.push({ ...refusedFile(f.path, 'invalid_workflow'), status: existing ? (approvals.length > 0 ? 'fast_forward' : 'unchanged') : 'new', reason: null, spec: slug, kind: 'workflow', blobSha, approvals })
        continue
      }
      const kind = name.slice(0, -3) as SpecDocumentKind
      if (!SPEC_FILE_KINDS[type].includes(kind)) {
        out.push(refusedFile(f.path, 'unknown_file', { spec: slug, blobSha }))
        continue
      }
      if (text === null || text === undefined) {
        out.push(refusedFile(f.path, 'invalid_text', { spec: slug, kind, blobSha }))
        continue
      }
      if (!existing) {
        out.push({ ...refusedFile(f.path, 'invalid_text'), status: 'new', reason: null, spec: slug, kind, blobSha })
        continue
      }
      const doc = existing.documents.find((d) => d.kind === kind)
      if (!doc) {
        out.push(refusedFile(f.path, 'unknown_file', { spec: slug, kind, blobSha }))
        continue
      }
      out.push(planDocument(f.path, slug, kind, doc, text, blobSha, targets.states))
    }
  }
  for (const [name, f] of listing.steering) {
    const blobSha = blobShaOf(f.entry)
    const text = texts.get(f.path)
    const doc = steeringTarget(name, targets.projectDocs)
    const kind = (doc?.kind ?? newSteeringKind(name)) as SpecDocumentKind
    if (text === null || text === undefined) {
      out.push(refusedFile(f.path, 'invalid_text', { kind, blobSha }))
      continue
    }
    out.push(doc ? planDocument(f.path, null, kind, doc, text, blobSha, targets.states) : { ...refusedFile(f.path, 'invalid_text'), status: 'new', reason: null, kind, blobSha })
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

// ── the preview ─────────────────────────────────────────────────────────────

export interface PreviewImport {
  orgId: string
  projectId: string
  actor: SpecsChangeActor
  body: CreateSpecImportBody
}

/** The ref's commit and tree: a full sha is a commit first, anything else a branch; 404 `ref_not_found`. */
async function resolveRef(host: GitHostClient, ref: ReturnType<typeof repoRefOf>, name: string, repo: ConnectedRepository) {
  const head = (SHA.test(name) ? await host.getCommit(ref, name) : null) ?? (await host.getBranchHead(ref, name))
  if (!head) throw new ApiError('not_found', `${name} is not a branch or commit of ${repo.fullName}.`, { details: { reason: 'ref_not_found', ref: name } })
  return head
}

export async function previewImport(env: ImportEnv, input: PreviewImport): Promise<SpecImport> {
  const now = new Date(env.now())
  const repo = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      if (!(await getProject(tx, input.projectId))) throw new ApiError('not_found')
      const repo = await connectedRepository(tx, input.projectId, input.body.repositoryId)
      if (repo.removed) throw new ApiError('conflict', 'The repository was removed from the GitHub installation.', { details: { reason: 'repository_removed' } })
      if (repo.provider !== 'github') throw new ApiError('conflict', 'Import reads GitHub repositories only for now.', { details: { reason: 'provider_not_supported', provider: repo.provider } })
      const hour = await importsInLastHour(tx, input.projectId, now)
      if (hour.count >= REPO_SYNC_LIMITS.importsPerHour) {
        const retryAfter = Math.max(1, Math.ceil(((hour.oldest?.getTime() ?? now.getTime()) + 3_600_000 - now.getTime()) / 1000))
        throw new ApiError('rate_limited', `A project can be imported ${REPO_SYNC_LIMITS.importsPerHour} times an hour.`, { details: { limit: 'imports_per_hour', retryAfterSeconds: retryAfter }, headers: { 'Retry-After': String(retryAfter) } })
      }
      return repo
    },
    { userId: input.actor.userId, name: 'specs.repo_sync.import.start' },
  )
  const refName = input.body.ref ?? repo.defaultBranch ?? 'main'
  let plan: SpecImportFile[]
  let commitSha: string
  try {
    const host = env.host(input.orgId, repo)
    const ref = repoRefOf(input.orgId, repo)
    const head = await resolveRef(host, ref, refName, repo)
    commitSha = head.commitSha
    const listing = listRepository(await host.readTree(ref, head.treeSha), repo, input.body.paths)
    const texts = await readTexts(host, ref, listing)
    const targets = await env.db.withOrg(
      input.orgId,
      async (tx) => ({ ...(await importTargets(tx, input.projectId, [...listing.specs.keys()])), states: await syncStates(tx, repo.id) }),
      { userId: input.actor.userId, name: 'specs.repo_sync.import.targets' },
    )
    plan = buildPlan(listing, texts, targets)
    if (Buffer.byteLength(JSON.stringify(plan), 'utf8') > PLAN_MAX_BYTES) throw tooLarge('plan_bytes', PLAN_MAX_BYTES, 'The import has too many conflicts to show at once: choose folders.')
  } catch (err) {
    throw refusalOf(err, 'import')
  }
  const importId = Bun.randomUUIDv7()
  const row = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      await insertImport(tx, { id: importId, projectId: input.projectId, repositoryId: repo.id, ref: refName, commitSha, plan, createdBy: input.actor.userId, at: now })
      const count = (s: SpecImportFile['status']) => plan.filter((f) => f.status === s).length
      await recordSpecsEvent(tx, env.specs, {
        projectId: input.projectId,
        verb: 'specs.repo.import_previewed',
        objectType: 'spec_import',
        objectId: importId,
        source: input.actor.source,
        actorUserId: input.actor.userId,
        ...(input.actor.meta ? { meta: input.actor.meta } : {}),
        data: { repository_id: repo.id, files: plan.length, conflicts: count('conflict'), refused: count('refused') },
      })
      return getImport(tx, importId)
    },
    { userId: input.actor.userId, name: 'specs.repo_sync.import.insert' },
  )
  env.imports?.inc({ result: 'previewed' })
  const regions = plan.reduce((sum, f) => sum + conflictCount(f.chunks), 0)
  if (regions > 0) env.conflicts?.inc({}, regions)
  return importJson(row as ImportRow, repo.fullName)
}

// ── apply ───────────────────────────────────────────────────────────────────

export interface ApplyImport {
  orgId: string
  importId: string
  actor: SpecsChangeActor
  resolutions?: Record<string, SpecImportResolution>
}

class Stale extends Error {
  constructor() {
    super('stale')
  }
}

interface DocumentNow {
  id: string
  projectId: string
  kind: SpecDocumentKind
  revision: number
  lock: string
  markdown: string
}

async function documentNow(tx: OrgTx, documentId: string, lock: boolean): Promise<DocumentNow | null> {
  const rows = await tx.named(lock ? 'specs.repo_sync.import.document_lock' : 'specs.repo_sync.import.document')<DocumentNow>`
    select d.id, d.project_id as "projectId", d.kind, d.revision::int as revision, d.lock, d.markdown
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
    ${lock ? tx.fragment`for no key update of d` : tx.fragment``}`
  return rows[0] ?? null
}

const versionCtx = (env: ImportEnv) => ({ ...env.specs, maxDocumentBytes: env.maxDocumentBytes, ...(env.onVersionWritten ? { onVersionWritten: () => env.onVersionWritten!('import') } : {}) })

/** Applies `text` to the live document while it is still at `revision` and not approved. */
async function applyText(orgId: string, importId: string, documentId: string, text: string, actor: SpecsChangeActor, revision: number | null): Promise<void> {
  try {
    await applyServerChange(
      orgId,
      documentId,
      { kind: 'import', actorUserId: actor.userId, ref: importId },
      ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'import'),
      revision === null
        ? {}
        : {
            precondition: async (tx) => {
              const now = await documentNow(tx, documentId, false)
              if (!now) throw new ApiError('not_found')
              if (now.lock === 'approved') throw new ApiError('document_locked', 'The document was approved meanwhile: reopen it, then import again.')
              if (now.revision !== revision) throw new Stale()
            },
          },
    )
  } catch (err) {
    // stored and broadcast; its Markdown copy follows from the instance that is ahead (the version below reads the stored state)
    if (!(err instanceof ServerChangeStoredError)) throw err
  }
}

interface ApplyContext {
  env: ImportEnv
  row: ImportRow & { orgId: string }
  repo: ConnectedRepository
  actor: SpecsChangeActor
  texts: Map<string, string>
  resolutions: Record<string, SpecImportResolution>
  applied: string[]
  after: DocumentMaterialized[]
  createdSpecs: number
  approvals: number
}

/** The steps of one existing document (see the file comment). */
async function applyDocument(c: ApplyContext, f: SpecImportFile): Promise<void> {
  const { env, row, actor } = c
  const theirs = c.texts.get(f.path)!
  for (let attempt = 1; ; attempt++) {
    const prepared = await env.db.withOrg(
      row.orgId,
      async (tx) => {
        const doc = await documentNow(tx, f.documentId!, true)
        if (!doc) throw new ApiError('not_found', `The document of ${f.path} was deleted meanwhile.`, { details: { path: f.path } })
        const state = (await syncStates(tx, c.repo.id)).get(doc.id) ?? null
        const p = planFile({ base: state?.baseMarkdown ?? null, mine: doc.markdown, theirs, kind: doc.kind })
        let text: string | null
        // a resolution is for a file the preview showed as a conflict
        const resolution = f.status === 'conflict' ? c.resolutions[f.path] : undefined
        if (resolution && 'text' in resolution) {
          if (doc.revision !== f.revision) throw new ApiError('stale_revision', `${f.path} changed here since the preview: preview the import again.`, { details: { paths: [f.path], revision: doc.revision } })
          text = resolveConflict(f.path, [], resolution)
        } else if (p.status === 'conflict') {
          if (!resolution) throw unresolved([f.path], `${f.path} changed here since the preview and now conflicts: preview the import again.`, 'changed')
          text = resolveConflict(f.path, p.chunks, resolution)
        } else text = p.status === 'unchanged' ? null : p.text
        if (text !== null && text === doc.markdown) text = null
        if (text !== null && doc.lock === 'approved') throw new ApiError('document_locked', `${f.path} is approved here: reopen its phase, then import again.`, { details: { paths: [f.path] } })
        if (text !== null && Buffer.byteLength(text, 'utf8') > env.maxDocumentBytes) throw new ApiError('limit_reached', `${f.path} would be larger than a document can be.`, { details: { limit: 'document_bytes', max: env.maxDocumentBytes, path: f.path } })
        if (text === null) return { text, revision: doc.revision, state }
        const before = await writeDocumentVersion(tx, doc.id, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
        if (before.materialized) c.after.push(before.materialized)
        return { text, revision: before.revision, state }
      },
      { userId: actor.userId, name: 'specs.repo_sync.import.prepare' },
    )
    if (prepared.text !== null) {
      try {
        await applyText(row.orgId, row.id, f.documentId!, prepared.text, actor, prepared.revision)
      } catch (err) {
        if (!(err instanceof Stale)) throw err
        if (attempt >= APPLY_TRIES) throw new ApiError('stale_revision', `${f.path} kept changing while the import was applied: apply again.`, { details: { paths: [f.path] } })
        continue
      }
    }
    await env.db.withOrg(
      row.orgId,
      async (tx) => {
        if (prepared.text !== null) {
          const after = await writeDocumentVersion(tx, f.documentId!, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
          if (after.materialized) c.after.push(after.materialized)
        }
        await putSyncState(tx, c.repo.id, { documentId: f.documentId!, path: f.path, baseMarkdown: theirs, baseBlobSha: f.blobSha!, baseCommitSha: row.commitSha! })
        c.applied.push(f.path)
        await updateImport(tx, row.id, { applied: c.applied })
      },
      { userId: actor.userId, name: 'specs.repo_sync.import.applied' },
    )
    return
  }
}

/** A spec the project does not have: made with the repository's text, then its approvals (one transaction). */
async function applyNewSpec(c: ApplyContext, slug: string, files: SpecImportFile[]): Promise<void> {
  const { env, row, actor } = c
  const wf = files.find((f) => f.kind === 'workflow')
  const docs = files.filter((f) => f.kind !== 'workflow')
  const theirs = workflowOf(wf ? c.texts.get(wf.path) : undefined) ?? null
  const type = typeOfFolder(theirs, new Map(docs.map((f) => [`${f.kind}.md`, f])))
  await env.db.withOrg(
    row.orgId,
    async (tx) => {
      const markdown = Object.fromEntries(docs.map((f) => [f.kind!, c.texts.get(f.path)!]))
      const created = await createSpec(tx, env.specs, actor, row.projectId, {
        name: slug,
        type,
        ...(theirs ? { flow: theirs.flow, ...(theirs.designLevel ? { designLevel: theirs.designLevel } : {}) } : {}),
        markdown,
      })
      for (const f of docs) {
        const doc = created.documents.find((d) => d.kind === f.kind)
        if (!doc) continue
        const v = await writeDocumentVersion(tx, doc.id, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
        if (v.materialized) c.after.push(v.materialized)
        await putSyncState(tx, c.repo.id, { documentId: doc.id, path: f.path, baseMarkdown: c.texts.get(f.path)!, baseBlobSha: f.blobSha!, baseCommitSha: row.commitSha! })
      }
      for (const phase of theirs ? approvalsToImport(theirs, null) : []) {
        const approved = await recordImportedApproval(env.approvals, tx, created.spec.id, phase, actor)
        if (approved?.materialized) c.after.push(approved.materialized)
        if (approved) c.approvals += 1
      }
      c.applied.push(...files.map((f) => f.path))
      await updateImport(tx, row.id, { applied: c.applied })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.new_spec' },
  )
  c.createdSpecs += 1
}

/** A spec's `workflow.json`: the phases the repository approved, as imported approvals. */
async function applyWorkflow(c: ApplyContext, f: SpecImportFile): Promise<void> {
  const { env, row, actor } = c
  const theirs = workflowOf(c.texts.get(f.path))
  await env.db.withOrg(
    row.orgId,
    async (tx) => {
      const [spec] = await tx.named('specs.repo_sync.import.spec')<{ id: string; workflow: unknown }>`
        select id, workflow from specs where org_id = ${tx.orgId} and project_id = ${row.projectId} and slug = ${f.spec} and deleted_at is null`
      if (!spec) throw new ApiError('not_found', `The spec ${f.spec} was deleted meanwhile.`, { details: { path: f.path } })
      for (const phase of theirs ? approvalsToImport(theirs, parseWorkflowState(spec.workflow)) : []) {
        const approved = await recordImportedApproval(env.approvals, tx, spec.id, phase, actor)
        if (approved?.materialized) c.after.push(approved.materialized)
        if (approved) c.approvals += 1
      }
      c.applied.push(f.path)
      await updateImport(tx, row.id, { applied: c.applied })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.workflow' },
  )
}

/** A steering file the project does not have: SPC-08's document, then the repository's text. */
async function applyNewSteering(c: ApplyContext, f: SpecImportFile): Promise<void> {
  const { env, row, actor } = c
  const name = f.path.slice(c.repo.steeringRoot.length + 1, -3)
  const kind = newSteeringKind(name)
  const doc = await env.db.withOrg(
    row.orgId,
    (tx) => createProjectDoc(tx, env.specs, actor, row.projectId, { kind, name, title: starterProjectDoc(name)?.title ?? name }),
    { userId: actor.userId, name: 'specs.repo_sync.import.new_steering' },
  )
  await applyText(row.orgId, row.id, doc.id, c.texts.get(f.path)!, actor, null)
  await env.db.withOrg(
    row.orgId,
    async (tx) => {
      const v = await writeDocumentVersion(tx, doc.id, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
      if (v.materialized) c.after.push(v.materialized)
      await putSyncState(tx, c.repo.id, { documentId: doc.id, path: f.path, baseMarkdown: c.texts.get(f.path)!, baseBlobSha: f.blobSha!, baseCommitSha: row.commitSha! })
      c.applied.push(f.path)
      await updateImport(tx, row.id, { applied: c.applied })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.new_steering_applied' },
  )
}

/** Marks the import `failed` with the refusal and records `specs.repo.import_failed`. */
async function failImport(c: ApplyContext, err: ApiError): Promise<void> {
  const details: Record<string, unknown> = err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? { ...(err.details as Record<string, unknown>) } : {}
  await c.env.db.withOrg(
    c.row.orgId,
    async (tx) => {
      await updateImport(tx, c.row.id, { status: 'failed', applied: c.applied, error: err.code.slice(0, 100), errorDetails: details })
      await recordSpecsEvent(tx, c.env.specs, {
        projectId: c.row.projectId,
        verb: 'specs.repo.import_failed',
        objectType: 'spec_import',
        objectId: c.row.id,
        source: c.actor.source,
        actorUserId: c.actor.userId,
        ...(c.actor.meta ? { meta: c.actor.meta } : {}),
        data: { repository_id: c.repo.id, error: err.code.slice(0, 100), applied: c.applied.length },
      })
    },
    { userId: c.actor.userId, name: 'specs.repo_sync.import.fail' },
  )
  c.env.imports?.inc({ result: 'failed' })
  c.env.logger.warn('specs.repo.import_failed', { event: 'specs.repo.import_failed', import_id: c.row.id, error: err.code, applied: c.applied.length })
}

/** The files still to apply, in order: each spec's documents, then its `workflow.json`; then the steering files. */
function applyOrder(plan: readonly SpecImportFile[], applied: ReadonlySet<string>): SpecImportFile[] {
  const todo = plan.filter((f) => f.status !== 'refused' && !applied.has(f.path))
  const rank = (f: SpecImportFile) => (f.spec === null ? 2 : f.kind === 'workflow' ? 1 : 0)
  return todo.sort((a, b) => (a.spec ?? '￿').localeCompare(b.spec ?? '￿') || rank(a) - rank(b) || (a.path < b.path ? -1 : 1))
}

export async function applyImport(env: ApplyImportEnv, input: ApplyImport): Promise<SpecImport> {
  const loaded = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      const row = await getImport(tx, input.importId)
      if (!row) throw new ApiError('not_found')
      const repo = await connectedRepository(tx, row.projectId, row.repositoryId)
      return { row: { ...row, orgId: input.orgId }, repo }
    },
    { userId: input.actor.userId, name: 'specs.repo_sync.import.read' },
  )
  const { row, repo } = loaded
  if (row.status === 'applied') throw new ApiError('conflict', 'This import was applied already.', { details: { reason: 'import_applied' } })
  if (row.status === 'discarded') throw new ApiError('conflict', 'This import was discarded: preview it again.', { details: { reason: 'import_discarded' } })
  const resolutions = input.resolutions ?? {}
  const done = new Set(row.applied)
  const missing = row.plan.filter((f) => f.status === 'conflict' && !done.has(f.path) && !resolutions[f.path]).map((f) => f.path)
  if (missing.length > 0) throw unresolved(missing)
  // a resolution that cannot resolve its conflict as previewed is refused before anything changes
  for (const f of row.plan) if (f.status === 'conflict' && !done.has(f.path)) resolveConflict(f.path, f.chunks, resolutions[f.path]!)

  return env.db.withOrg(
    input.orgId,
    async (lockTx) => {
      if (!(await trySyncLock(lockTx, row.projectId, repo.id, 'exclusive'))) throw importRunning()
      const running = await runningExport(lockTx, row.projectId, repo.id)
      if (running) {
        throw new ApiError('export_running', running.name ? `${running.name} is exporting this project to this repository. Wait for it to finish.` : 'An export of this project to this repository is running. Wait for it to finish.', {
          details: { exportId: running.id, startedBy: { userId: running.userId, name: running.name }, startedAt: running.startedAt.toISOString() },
        })
      }
      const c: ApplyContext = { env, row, repo, actor: input.actor, texts: new Map(), resolutions, applied: [...row.applied], after: [], createdSpecs: 0, approvals: 0 }
      try {
        const todo = applyOrder(row.plan, done)
        // the repository's text again, by blob (a blob never changes): the plan keeps no file text
        const host = env.host(input.orgId, repo)
        const ref = repoRefOf(input.orgId, repo)
        const decoder = new TextDecoder('utf-8', { fatal: true })
        const needed = todo.filter((f) => f.blobSha)
        for (let i = 0; i < needed.length; i += READ_CONCURRENCY) {
          const batch = needed.slice(i, i + READ_CONCURRENCY)
          const blobs = await Promise.all(batch.map((f) => host.readBlob(ref, f.blobSha!)))
          batch.forEach((f, j) => c.texts.set(f.path, decoder.decode(blobs[j]!)))
        }
        const newSpecs = new Map<string, SpecImportFile[]>()
        for (const f of todo) if (f.status === 'new' && f.spec !== null) newSpecs.set(f.spec, [...(newSpecs.get(f.spec) ?? []), f])
        for (const f of todo) {
          if (f.spec !== null && newSpecs.has(f.spec)) {
            const files = newSpecs.get(f.spec)!
            newSpecs.delete(f.spec)
            await applyNewSpec(c, f.spec, files)
          } else if (f.spec !== null && f.status === 'new') continue // applied with its spec
          else if (f.kind === 'workflow') await applyWorkflow(c, f)
          else if (f.status === 'new') await applyNewSteering(c, f)
          else await applyDocument(c, f)
          for (const m of c.after.splice(0)) await runMaterializedHandlers(m, env.logger)
        }
      } catch (err) {
        for (const m of c.after.splice(0)) await runMaterializedHandlers(m, env.logger)
        const refusal = refusalOf(err, 'import')
        await failImport(c, refusal)
        throw refusal
      }
      const finished = await env.db.withOrg(
        input.orgId,
        async (tx) => {
          await updateImport(tx, row.id, { status: 'applied', plan: stripPlanText(row.plan), applied: c.applied, error: null, errorDetails: null })
          await recordSpecsEvent(tx, env.specs, {
            projectId: row.projectId,
            verb: 'specs.repo.imported',
            objectType: 'spec_import',
            objectId: row.id,
            source: input.actor.source,
            actorUserId: input.actor.userId,
            ...(input.actor.meta ? { meta: input.actor.meta } : {}),
            data: { repository_id: repo.id, files: c.applied.length, specs_created: c.createdSpecs, approvals: c.approvals },
          })
          return getImport(tx, row.id)
        },
        { userId: input.actor.userId, name: 'specs.repo_sync.import.finish' },
      )
      env.imports?.inc({ result: 'applied' })
      const byStatus: Record<string, number> = {}
      const appliedPaths = new Set(c.applied)
      for (const f of row.plan) {
        const status = appliedPaths.has(f.path) ? f.status : f.status === 'refused' ? 'refused' : null
        if (status) byStatus[status] = (byStatus[status] ?? 0) + 1
      }
      for (const [result, count] of Object.entries(byStatus)) env.importFiles?.inc({ result }, count)
      env.logger.info('An import was applied', { event: 'specs.repo.import_applied', import_id: row.id, files: byStatus, specs_created: c.createdSpecs, approvals: c.approvals })
      return importJson(finished as ImportRow, repo.fullName)
    },
    { userId: input.actor.userId, name: 'specs.repo_sync.import.apply' },
  )
}

export type ApplyImportEnv = ImportEnv

/** Drops a preview and its conflict text: 204; an applied import is 409 `conflict` (`import_applied`). */
export async function discardImport(env: ImportEnv, orgId: string, importId: string, actor: SpecsChangeActor): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await getImport(tx, importId, { lock: true })
      if (!row) throw new ApiError('not_found')
      if (row.status === 'applied') throw new ApiError('conflict', 'This import was applied already.', { details: { reason: 'import_applied' } })
      if (row.status === 'discarded') return
      await updateImport(tx, importId, { status: 'discarded', plan: stripPlanText(row.plan) })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.discard' },
  )
}
