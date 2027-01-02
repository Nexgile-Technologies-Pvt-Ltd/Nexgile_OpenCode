/**
 * Export of a project's specs to a connected repository (SPC-13 step 3).
 *
 * `startExport` (the route) checks what it can before anything is written to the repository, so a refusal is the
 * route's answer and no blob, tree or branch exists: the selection, 10 exports an hour per project, one running export
 * per project and repository (the partial unique index: 409 `export_running` naming who started it), the paths (422
 * `path_not_allowed`), credentials in the text (422 `secret_in_export`, naming the file and line, never the value)
 * and files changed in the repository since the last sync (409 `repository_changed` with the paths, unless
 * `overwriteRepositoryChanges`). Then it queues the `specs.repo_sync.export` job (dedupe key `export:<id>`).
 *
 * `runExport` (the job) records the step it finished in `spec_exports.step`, so a deploy in the middle resumes:
 *
 * 1. `versions`: an `export` version of each document (SPC-02's `writeDocumentVersion`, which materializes first);
 * 2. `checked`: the files again from the materialized text, the same checks, and the grammar's findings (`lintSpec`),
 *    which go into the pull request body and do not stop the export;
 * 3. `committed`: the base branch head and the target paths' blobs read again (a push since the route's check stops
 *    the export with `repository_changed`), then blobs, a tree and one commit. When the project's last export pull
 *    request for this base branch can take the commit (open-branch.ts), it goes on that branch (its head is the
 *    parent); otherwise on `nexgile/specs/<project key>-<yyyymmdd-hhmm>`;
 * 4. `branch`: the branch is made, or moved without force (`not_fast_forward`: someone pushed to it meanwhile, so the
 *    export stops with `repository_changed` instead of overwriting their commit);
 * 5. `pull_request`: the pull request is opened, or its body updated, and the export is `opened` or `updated`.
 *
 * A 401 asks PLT-05 for a new token once (git-host.ts). PLT-05's `GitHubInstallationUnavailableError` fails the export
 * with 409 `conflict` (`installation_suspended` or `installation_removed`). A rate limit of at most 60 s is waited out
 * within the job; GitHub failures worth retrying (5xx, a longer rate limit) fail the attempt, and the last attempt
 * marks the export `failed` with GitHub's status. An export still `running` 15 minutes after its last step is
 * `abandoned` by the next request for that project and repository, or by the hourly sweep.
 *
 * RUN-19: a repository of a GitLab connection (PLT-06) exports the same way through `GitLabHostClient`: the same
 * branch, commit message, body and checks, and a merge request. The route refuses a token without the `api` scope
 * (409 `api_scope_missing`) before anything is written; the commit goes onto the branch itself, so a push to a reused
 * branch between its read and the commit is `repository_changed`. GitLab's refusals are `gitlab_refused`,
 * `gitlab_unavailable`, `gitlab_rate_limited` and `gitlab_access_unavailable` (the token was refused, or PLT-06 marked
 * it invalid or expired). A generic Git server is still refused (`provider_not_supported`).
 *
 * SPC-17: the images of a spec's documents go with it (assets.ts): each link to a ready image of a document of the
 * project becomes `assets/<id>-<name>` in the committed Markdown, and the image's stored bytes are committed at
 * `<specs root>/<slug>/assets/<id>-<name>` (and recorded with the export's files). The stored documents keep their
 * attachment addresses. Without the object store (`objects`), links are written as they are.
 *
 * KNW-2: with `includeKnowledge` the pages of Knowledge that everybody of the project may open go along (knowledge/tree/export-pages.ts),
 * with their pictures. An import passes them over. A page that was moved or deleted here stays in the repository where it was.
 *
 * DSI-1: a spec's API contracts go with it as `api/<file name>`, byte for byte: no link in them is rewritten. The contracts
 * of one export (or archive) add up to at most `REPO_SYNC_LIMITS.contractBytes` (422 `limit_reached`).
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { REPO_SYNC_LIMITS, type CreateSpecExportBody, type SpecExportFile, type SpecExportFinding, type SpecExportStep } from '@nexgile/platform-client'
import { parseWorkflowState, specMetaFromWorkflowState } from '@nexgile/spec-model'
import { lintSpec, parseSpec, type SpecFiles } from '@nexgile/spec-model/grammar'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { GitHubError, GitHubNotFoundError, GitHubRateLimitError, isGitHubUnavailable } from '../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../../modules/git/github/tokens.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { runMaterializedHandlers, type DocumentMaterialized } from '../collab/materialize.ts'
import { writeDocumentVersion } from '../collab/versions.ts'
import { secretsOfDocument } from '../design-docs/document-secrets.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { TermsEnv } from '../terms.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { assetPath } from '../attachment-names.ts'
import { ASSET_LIMITS, assetIdsIn, attachmentIdsIn, documentImages, toAssetLinks, type AssetAttachment } from './assets.ts'
import { GitRelayError, type GitRelayProblem } from '../../relay/git-errors.ts'
import { gitBlobSha, GitHostBranchMovedError, type GitHostClient, type RepoRef } from './git-host.ts'
import { HOST_NAMES, HostAccessError, HostRateLimitError, HostRequestError, HostScopeError, isHostUnavailable } from './host-error-types.ts'
import { FEATURES_ROOT } from '@nexgile/spec-model/features'
import { KNOWLEDGE_EXPORT_ROOT } from '@nexgile/spec-model/knowledge-tree'
import { SKILLS_ROOT } from '@nexgile/spec-model/skills'
import { isExportedGlossary } from '@nexgile/spec-model/terms'
import { branchToContinue, isLostCommit } from './open-branch.ts'
import { isExportedContents } from './contents-file.ts'
import { exportedDocuments, layoutOf, LayoutClashError, SPEC_FILE_KINDS, specFilePath, type LayoutFile, type LayoutSpec } from './layout.ts'
import { assertExportPath, type ExportRoots } from './paths.ts'
import type { SourcesFileEnv } from './sources-file.ts'
import {
  abandonStaleExports,
  connectedRepository,
  exportedBlobs,
  exportsInLastHour,
  getExport,
  importRunning,
  insertExport,
  loadSelection,
  openExportFor,
  removedFrom,
  specSummaries,
  syncStates,
  syncsWith,
  trySyncLock,
  updateExport,
  type ConnectedRepository,
  type ExportRow,
  type Selection,
  type SpecSummary,
} from './store.ts'

export const EXPORT_JOB = 'specs.repo_sync.export'
export const EXPORT_MAX_ATTEMPTS = 3
/** The longest rate limit an export waits out within the job (longer ones fail the attempt and retry later). */
export const RATE_LIMIT_WAIT_MS = 60_000

export interface ExportMetrics {
  /** `specs_repo_exports_total{result,provider}`: opened, updated, failed, abandoned; github or gitlab. */
  exports?: Pick<Counter, 'inc'>
  /** `specs_repo_export_duration_seconds{provider}`, from the request to the pull request. */
  duration?: Pick<Histogram, 'observe'>
}

export interface ExportEnv {
  db: Db
  events: SpecsEventContext
  maxDocumentBytes: number
  /** The Git host of a connected repository (GitHub with PLT-05's tokens, GitLab with PLT-06's; memory in the unit tests). */
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  /**
   * Refuses a repository whose host this deployment cannot reach: without the GitHub App, anything but a connected
   * GitLab repository (`null`: none is connected under that id), as the route did before RUN-19.
   */
  assertHost?: (orgId: string, repo: ConnectedRepository | null) => void
  /** The web app's origin, for the link back to the project in the pull request body. */
  publicUrl: string
  now: () => number
  logger: Pick<Logger, 'info' | 'warn'>
  metrics?: ExportMetrics
  onVersionWritten?: (kind: 'export') => void
  /** Waits (tests pass a fake). */
  sleep?: (ms: number) => Promise<void>
  /** PLT-17's objects, for the bytes of the documents' images (SPC-17); without it, image links are written as they are. */
  objects?: Pick<ObjectsService, 'read'>
  /** DSI-4: whether the project's terms go along as `glossary.md` (`specs.terms`); without it they do not. */
  terms?: TermsEnv
  /** TRC-1: whether a spec's sources go along as its `sources.json`; without it they do not. */
  sources?: SourcesFileEnv
}

const STEP_ORDER: readonly SpecExportStep[] = ['queued', 'versions', 'checked', 'committed', 'branch', 'pull_request']
const after = (step: SpecExportStep, than: SpecExportStep) => STEP_ORDER.indexOf(step) > STEP_ORDER.indexOf(than)
const done = (step: SpecExportStep, s: SpecExportStep) => STEP_ORDER.indexOf(step) >= STEP_ORDER.indexOf(s)

export const repoRefOf = (orgId: string, repo: ConnectedRepository): RepoRef => ({ orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name })

// ── the checks every export makes ───────────────────────────────────────────

/** The images an export writes (SPC-17): the organisation, and the ready images of the project's documents by id. */
export interface ExportImages<A extends Pick<AssetAttachment, 'name'> = AssetAttachment> {
  orgId: string
  known: ReadonlyMap<string, A>
}


const tooManyFiles = () => new ApiError('limit_reached', `An export holds at most ${REPO_SYNC_LIMITS.filesPerTransfer} files.`, { details: { limit: 'files_per_export', max: REPO_SYNC_LIMITS.filesPerTransfer } })

/**
 * The files of `sel` at the repository's roots; 422 `path_not_allowed`, 409 `conflict` for two documents on one path.
 * With `images`, each link of a spec document and of a page of Knowledge to a known image points at its `assets/` file.
 */
export function exportFiles(repo: Pick<ConnectedRepository, 'specsRoot' | 'steeringRoot'>, sel: Pick<Selection, 'specs' | 'projectDocs'> & Partial<Pick<Selection, 'glossary' | 'featureSources' | 'contents' | 'knowledge'>>, images?: ExportImages<Pick<AssetAttachment, 'name'>>): LayoutFile[] {
  try {
    const files = layoutOf({ specsRoot: repo.specsRoot, steeringRoot: repo.steeringRoot }, sel.specs, sel.projectDocs, sel.glossary ?? null, sel.featureSources ?? null, sel.contents ?? null, sel.knowledge?.pages)
    if (files.length > REPO_SYNC_LIMITS.filesPerTransfer) throw tooManyFiles()
    if (!images) return files
    return files.map((f) => {
      const known = f.knowledge ? sel.knowledge?.pictures : f.specId !== null && f.documentId !== null && !f.contract ? images.known : undefined
      return known && known.size > 0 ? { ...f, content: toAssetLinks(f.content, images.orgId, known).markdown } : f
    })
  } catch (err) {
    if (err instanceof LayoutClashError) throw new ApiError('conflict', `Two documents would be written to ${err.path}: rename one.`, { details: { reason: 'path_taken', path: err.path } })
    throw err
  }
}

/** An image an export commits beside its spec's documents, or beside a page of Knowledge. */
export interface AssetFile {
  path: string
  attachmentId: string
  objectId: string
  specId: string | null
}

/**
 * The `assets/` files of the images the spec documents of `files` (as `exportFiles` wrote them) point at, sorted by
 * path, each path checked (422 `path_not_allowed`); 422 `limit_reached` when they and `files` pass the files limit,
 * or the images (prototypes and videos too, EDT-3) add up to more than 100 MB.
 */
export function assetFiles(roots: ExportRoots, sel: Pick<Selection, 'specs'> & Partial<Pick<Selection, 'knowledge'>>, files: readonly LayoutFile[], images: ExportImages): AssetFile[] {
  const out: AssetFile[] = []
  let bytes = 0
  const add = (path: string, a: AssetAttachment, specId: string | null) => {
    assertExportPath(path, roots)
    out.push({ path, attachmentId: a.id, objectId: a.objectId, specId })
    bytes += a.sizeBytes
  }
  for (const spec of sel.specs) {
    const ids = new Set<string>()
    for (const f of files) if (f.specId === spec.id && f.documentId !== null && !f.contract) for (const id of assetIdsIn(f.content)) if (images.known.has(id)) ids.add(id)
    for (const id of ids) {
      const a = images.known.get(id)!
      add(specFilePath(roots, spec.slug, assetPath(id, a.name)), a, spec.id)
    }
  }
  const beside = new Set<string>()
  for (const f of files) {
    if (!f.knowledge) continue
    for (const id of assetIdsIn(f.content)) {
      const a = sel.knowledge?.pictures.get(id)
      const path = a && f.path.slice(0, f.path.lastIndexOf('/') + 1) + assetPath(id, a.name)
      if (!path || beside.has(path)) continue
      beside.add(path)
      add(path, a, null)
    }
  }
  if (files.length + out.length > REPO_SYNC_LIMITS.filesPerTransfer) throw tooManyFiles()
  if (bytes > ASSET_LIMITS.exportBytes) {
    throw new ApiError('limit_reached', 'The images, prototypes and videos of an export add up to at most 100 MB: export fewer specs at once.', { details: { limit: 'export_asset_bytes', max: ASSET_LIMITS.exportBytes } })
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** The ready images of the project's documents that the selected specs' documents link to. */
export async function exportImages(tx: OrgTx, projectId: string, sel: Pick<Selection, 'specs'>): Promise<ExportImages> {
  const ids = sel.specs.flatMap((s) => s.documents.flatMap((d) => (d.kind === 'contract' ? [] : attachmentIdsIn(d.markdown, tx.orgId))))
  return { orgId: tx.orgId, known: await documentImages(tx, projectId, ids) }
}

/** The stored bytes of each asset, read one after the other (each at most an attachment's size). */
export async function assetBytes(objects: Pick<ObjectsService, 'read'>, orgId: string, assets: readonly AssetFile[]): Promise<Uint8Array[]> {
  const out: Uint8Array[] = []
  for (const a of assets) out.push(new Uint8Array(await new Response(await objects.read(orgId, a.objectId)).arrayBuffer()))
  return out
}

/** 422 `secret_in_export` for the first file holding something that looks like a credential: the file and line, never the value. */
export function assertNoSecrets(files: readonly LayoutFile[]): void {
  for (const f of files) {
    const found = secretsOfDocument(f.content)[0]
    if (found) {
      throw new ApiError('secret_in_export', `${f.path} holds what looks like ${found.label}${found.line ? ` on line ${found.line}` : ''}. Remove it, then export again.`, {
        details: { path: f.path, line: found.line ?? null, kind: found.label },
      })
    }
  }
}

/** The grammar's findings of each spec's files (they go into the pull request; they do not stop the export). */
export function lintFindings(files: readonly LayoutFile[], specs: readonly LayoutSpec[]): SpecExportFinding[] {
  const out: SpecExportFinding[] = []
  for (const spec of specs) {
    const own = files.filter((f) => f.specId === spec.id && f.documentId !== null)
    const texts: SpecFiles = {}
    const pathOf = new Map<string, string>()
    for (const kind of SPEC_FILE_KINDS[spec.type]) {
      const doc = spec.documents.find((d) => d.kind === kind)
      const file = doc ? own.find((f) => f.documentId === doc.id) : undefined
      if (doc && file) {
        ;(texts as Record<string, string>)[kind] = file.content
        pathOf.set(kind, file.path)
      }
    }
    const parsed = parseWorkflowState(spec.workflow)
    const meta = parsed ? specMetaFromWorkflowState(parsed) : { type: spec.type, workflow: 'requirements-first' as const }
    for (const d of lintSpec(parseSpec(spec.slug, texts, { type: spec.type, workflow: meta.workflow }))) {
      const path = (d.file && pathOf.get(d.file)) ?? own[0]?.path
      if (!path) continue
      out.push({ path, line: d.line >= 1 ? d.line : null, code: d.code.slice(0, 100), message: d.message.slice(0, 500), severity: d.severity })
    }
  }
  return out.slice(0, 500)
}

/**
 * The target paths someone changed in the repository since the last sync: a file the repository has (or a symlink,
 * submodule or folder at its path) that is neither what the export writes, nor the text both sides held at the last
 * sync, nor a file an earlier export committed (`ours`: `<path>\n<blob sha>`). With no sync state yet, any other
 * different file counts.
 */
export async function changedInRepository(
  host: GitHostClient,
  ref: RepoRef,
  treeSha: string,
  files: readonly Pick<LayoutFile, 'path' | 'content' | 'documentId' | 'glossary' | 'contents' | 'knowledge'>[],
  states: ReadonlyMap<string, { baseBlobSha: string }>,
  ours: ReadonlySet<string> = new Set(),
  roots?: readonly string[],
): Promise<string[]> {
  const tree = new Map((await host.readTree(ref, treeSha, roots, files.map((f) => f.path))).map((e) => [e.path, e]))
  const changed: string[] = []
  for (const f of files) {
    const there = tree.get(f.path)
    if (!there) continue
    if (there.type !== 'blob' || there.mode === '120000') {
      changed.push(f.path)
      continue
    }
    if (there.sha === gitBlobSha(f.content)) continue
    const base = f.documentId ? states.get(f.documentId)?.baseBlobSha : undefined
    if (base && base === there.sha) continue
    if (ours.has(`${f.path}\n${there.sha}`)) continue // an earlier export's file, merged or on its way
    // DSI-4: a glossary.md with the export's own line is the export's, whoever changed it; the team's own is not
    if (f.glossary) {
      if (!isExportedGlossary(new TextDecoder().decode(await host.readBlob(ref, there.sha)))) changed.push(f.path)
      continue
    }
    // DOC-7: the same for the files of the folders
    if (f.contents) {
      if (!isExportedContents(f.path, new TextDecoder().decode(await host.readBlob(ref, there.sha)))) changed.push(f.path)
      continue
    }
    if (!f.documentId && !f.knowledge) continue // workflow.json and sources.json: the export owns them (the import reads what they add separately)
    changed.push(f.path)
  }
  return changed
}

/** Whether the tree has each of the files as the export writes it, so that a commit of them would change nothing. */
export async function allInRepository(host: GitHostClient, ref: RepoRef, treeSha: string, files: readonly Pick<SpecExportFile, 'path' | 'blobSha'>[], roots?: readonly string[]): Promise<boolean> {
  const tree = new Map((await host.readTree(ref, treeSha, roots, files.map((f) => f.path))).map((e) => [e.path, e]))
  return files.every((f) => {
    const there = tree.get(f.path)
    return there?.type === 'blob' && there.mode !== '120000' && there.sha === f.blobSha
  })
}

const alreadyInRepository = (branch: string) =>
  new ApiError('conflict', `The branch ${branch} has all of these documents already, as they are here. There is nothing to merge.`, { details: { reason: 'already_in_repository', branch } })

export const repositoryChanged = (paths: string[]) =>
  new ApiError('repository_changed', `Someone changed ${paths.length === 1 ? `${paths[0]} ` : `${paths.length} files `}in the repository since the last sync. Import first, or export again and overwrite them.`, {
    details: { paths: paths.slice(0, 100), choices: ['import_first', 'overwrite'] },
  })

/** The branch an export makes: `nexgile/specs/<project key lower-case>-<yyyymmdd-hhmm>` (UTC). */
export function exportBranchName(projectKey: string, at: Date, suffix = 1): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp = `${at.getUTCFullYear()}${p(at.getUTCMonth() + 1)}${p(at.getUTCDate())}-${p(at.getUTCHours())}${p(at.getUTCMinutes())}`
  return `nexgile/specs/${projectKey.toLowerCase()}-${stamp}${suffix > 1 ? `-${suffix}` : ''}`
}

// ── the route: check, then queue ────────────────────────────────────────────

export interface StartExport {
  orgId: string
  projectId: string
  actor: SpecsChangeActor
  /** `specIds` may be empty here, unlike in the route's body: then only what belongs to the project as a whole goes. */
  body: CreateSpecExportBody
}

/** The route's part (see the file comment): 202 with the export's id, or the refusal. */
export async function startExport(env: ExportEnv, input: StartExport): Promise<{ exportId: string }> {
  const now = new Date(env.now())
  const exportId = Bun.randomUUIDv7()
  const prepared = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      const repo = await connectedRepository(tx, input.projectId, input.body.repositoryId).catch((e: unknown) => {
        if (e instanceof ApiError && e.code === 'not_found') env.assertHost?.(input.orgId, null)
        throw e
      })
      env.assertHost?.(input.orgId, repo)
      if (repo.removed) throw new ApiError('conflict', `The repository was removed from the ${removedFrom(repo.provider)}.`, { details: { reason: 'repository_removed', provider: repo.provider } })
      if (repo.archived) throw new ApiError('conflict', `${repo.fullName} is archived on its Git host, so nothing can be written to it.`, { details: { reason: 'repository_archived', provider: repo.provider } })
      if (!syncsWith(repo.provider)) throw new ApiError('conflict', 'Export goes to repositories on GitHub, GitLab, Azure DevOps and Bitbucket only.', { details: { reason: 'provider_not_supported', provider: repo.provider } })
      // an import being applied from this repository holds the lock exclusively
      if (!(await trySyncLock(tx, input.projectId, repo.id, 'shared'))) throw importRunning()
      const sel = await loadSelection(tx, input.projectId, { specIds: input.body.specIds ?? null, projectDocuments: input.body.includeProjectDocuments === true, knowledge: input.body.includeKnowledge === true, repositoryId: repo.id, ...(env.terms ? { terms: env.terms } : {}), ...(env.sources ? { sources: env.sources } : {}) })
      if (sel.specs.length === 0 && sel.projectDocs.length === 0 && sel.glossary === null && sel.knowledge.pages.length === 0) throw new ApiError('conflict', 'There is nothing to export: the project has no specs.', { details: { reason: 'nothing_to_export' } })
      const hour = await exportsInLastHour(tx, input.projectId, now)
      if (hour.count >= REPO_SYNC_LIMITS.exportsPerHour) {
        const retryAfter = Math.max(1, Math.ceil(((hour.oldest?.getTime() ?? now.getTime()) + 3_600_000 - now.getTime()) / 1000))
        throw new ApiError('rate_limited', `A project can be exported ${REPO_SYNC_LIMITS.exportsPerHour} times an hour.`, { details: { limit: 'exports_per_hour', retryAfterSeconds: retryAfter }, headers: { 'Retry-After': String(retryAfter) } })
      }
      const abandoned = await abandonStaleExports(tx, input.projectId, repo.id, new Date(now.getTime() - REPO_SYNC_LIMITS.abandonedAfterMinutes * 60_000))
      for (const _ of abandoned) env.metrics?.exports?.inc({ result: 'abandoned', provider: repo.provider })
      await insertExport(tx, {
        id: exportId,
        projectId: input.projectId,
        repositoryId: repo.id,
        specIds: sel.specs.map((s) => s.id),
        includeProjectDocuments: input.body.includeProjectDocuments === true,
        includeKnowledge: input.body.includeKnowledge === true,
        overwriteRepositoryChanges: input.body.overwriteRepositoryChanges === true,
        title: input.body.title ?? null,
        baseBranch: input.body.baseBranch ?? repo.defaultBranch ?? 'main',
        createdBy: input.actor.userId,
        at: now,
      })
      return { repo, sel, states: await syncStates(tx, repo.id), images: env.objects ? await exportImages(tx, input.projectId, sel) : undefined }
    },
    { userId: input.actor.userId, name: 'specs.repo_sync.export.start' },
  )
  const { repo, sel, states, images } = prepared
  const baseBranch = input.body.baseBranch ?? repo.defaultBranch ?? 'main'
  let asked: GitHostClient | undefined
  try {
    const files = exportFiles(repo, sel, images)
    if (images) assetFiles(repo, sel, files, images)
    assertNoSecrets(files)
    const host = (asked = env.host(input.orgId, repo))
    const ref = repoRefOf(input.orgId, repo)
    // RUN-19: a GitLab token that cannot write is refused here, before the job writes anything
    await host.assertCanWrite?.(ref)
    const head = await host.getBranchHead(ref, baseBranch)
    if (!head) await host.assertReadable?.(ref)
    if (!head) throw noBaseBranch(repo, baseBranch)
    if (input.body.overwriteRepositoryChanges !== true) {
      const ours = await env.db.withOrg(input.orgId, (tx) => exportedBlobs(tx, repo.id, files.map((f) => f.path)), { name: 'specs.repo_sync.export.ours' })
      const changed = await changedInRepository(host, ref, head.treeSha, files, states, ours, rootsOfRepo(repo))
      if (changed.length > 0) throw repositoryChanged(changed)
    }
  } catch (err) {
    const refusal = refusalOf(err, 'export', asked)
    await failExport(env, input.orgId, exportId, 'queued', refusal, input.actor, repo.provider)
    throw refusal
  }
  await createJobQueue(env.db).enqueue({ kind: EXPORT_JOB, orgId: input.orgId, payload: { orgId: input.orgId, exportId }, dedupeKey: `export:${exportId}`, maxAttempts: EXPORT_MAX_ATTEMPTS })
  return { exportId }
}

/** The folders an export writes under (a host that lists by folder reads just these, and a design document's own path beside them): the roots, the skills' folder (SSK-1), the features' (DOC-1.3) and that of the pages of Knowledge (KNW-2). */
export const rootsOfRepo = (repo: Pick<ConnectedRepository, 'specsRoot' | 'steeringRoot'>) => [repo.specsRoot, repo.steeringRoot, SKILLS_ROOT, FEATURES_ROOT, KNOWLEDGE_EXPORT_ROOT]

/** The calls whose 404 is about the repository itself: a branch or a file has calls of its own. */
const REPOSITORY_READS = new Set(['repositories.get', 'repos.get', 'projects.get'])

/** The host's status, under the name that GitLab's had first. */
const statusOf = (err: HostRateLimitError | HostRequestError) => (err.provider === 'gitlab' ? { gitlabStatus: err.status } : { hostStatus: err.status })

/** What a missing right is called: GitLab's reasons had their names first. */
const scopeReason = (err: HostScopeError) => (err.provider === 'azure_devops' ? 'azure_devops_permission_missing' : err.provider === 'bitbucket' ? 'bitbucket_scope_missing' : err.writes ? 'api_scope_missing' : 'missing_scope')

/** What the relay in front of a host did not do, which the host's client tells as an answer of the host. The others pass. */
const RELAY_REASONS: Partial<Record<GitRelayProblem, string>> = {
  push_not_allowed: 'relay_read_only',
  credential_refused: 'relay_credential_refused',
  repository_not_listed: 'relay_not_listed',
  source_not_listed: 'relay_not_listed',
  host_not_listed: 'relay_not_listed',
}

/** Beside the name of a branch that is missing: that it is the repository's own default branch, as in a new one without a commit. */
export const ofDefaultBranch = (repo: Pick<ConnectedRepository, 'defaultBranch'>, branch: string): { isDefault?: true } => (branch === (repo.defaultBranch ?? 'main') ? { isDefault: true } : {})

const noBaseBranch = (repo: Pick<ConnectedRepository, 'defaultBranch' | 'fullName'>, branch: string) =>
  new ApiError('not_found', `The branch ${branch} does not exist in ${repo.fullName}.`, { details: { reason: 'base_branch_not_found', branch, ...ofDefaultBranch(repo, branch) } })

/** An error as the API's refusal: GitHub's, GitLab's and PLT-05's become 409 or 503 answers that name no secret. `host`: who was asked. */
export function refusalOf(err: unknown, what: 'export' | 'import' = 'export', host?: Pick<GitHostClient, 'relayProblem'>): ApiError {
  if (err instanceof ApiError) return err
  if (err instanceof GitHostBranchMovedError) return repositoryChanged([err.branch])
  const problem = host?.relayProblem
  if (problem && (err instanceof HostAccessError || err instanceof HostScopeError || err instanceof HostRequestError)) {
    const reason = RELAY_REASONS[problem]
    return new ApiError(reason ? 'conflict' : 'unavailable', new GitRelayError(problem).message, { details: { reason: reason ?? 'relay_unavailable', relay: problem } })
  }
  if (err instanceof HostScopeError) return new ApiError('conflict', err.message, { details: { reason: scopeReason(err), scope: err.scope } })
  if (err instanceof HostAccessError) return new ApiError('conflict', err.message, { details: { reason: `${err.provider}_access_unavailable`, cause: err.reason } })
  if (err instanceof HostRateLimitError) return new ApiError('unavailable', `${HOST_NAMES[err.provider]} is limiting calls; try again later.`, { details: { reason: `${err.provider}_rate_limited`, ...statusOf(err) } })
  if (err instanceof HostRequestError) {
    if (err.retryable || err.status === null) return new ApiError('unavailable', `${HOST_NAMES[err.provider]} did not answer as expected; try again later.`, { details: { reason: `${err.provider}_unavailable`, ...statusOf(err), endpoint: err.op } })
    if (err.status === 404 && REPOSITORY_READS.has(err.op)) return new ApiError('conflict', `${HOST_NAMES[err.provider]}: ${err.message}`, { details: { reason: 'repository_not_there', provider: err.provider, ...statusOf(err) } })
    return new ApiError('conflict', `${HOST_NAMES[err.provider]} refused the ${what}: ${err.message}`, { details: { reason: `${err.provider}_refused`, ...statusOf(err), endpoint: err.op } })
  }
  if (err instanceof GitHubInstallationUnavailableError) {
    return new ApiError('conflict', err.reason === 'suspended' ? 'The GitHub installation is suspended.' : 'The GitHub installation was removed.', { details: { reason: err.reason === 'suspended' ? 'installation_suspended' : 'installation_removed' } })
  }
  if (err instanceof GitHubTokenRefusedError) return new ApiError('conflict', 'GitHub refused a token for this repository.', { details: { reason: err.reason } })
  if (err instanceof GitHubRateLimitError) return new ApiError('unavailable', 'GitHub is limiting calls; try again later.', { details: { reason: 'github_rate_limited', githubStatus: err.status } })
  if (isGitHubUnavailable(err)) {
    return new ApiError('unavailable', 'GitHub did not answer as expected; try again later.', { details: { reason: 'github_unavailable', githubStatus: err.status, endpoint: err.endpoint } })
  }
  if (err instanceof GitHubNotFoundError && REPOSITORY_READS.has(err.endpoint)) {
    return new ApiError('conflict', 'GitHub: The repository is not there, or the App may not see it.', { details: { reason: 'repository_not_there', provider: 'github', githubStatus: err.status } })
  }
  if (err instanceof GitHubError) return new ApiError('conflict', `GitHub refused the ${what}.`, { details: { reason: 'github_refused', githubStatus: err.status, endpoint: err.endpoint } })
  return new ApiError('internal', `The ${what} failed.`, { cause: err })
}

/** Marks the export `failed` with the refusal's code and details, and records `specs.repo.export_failed`. */
export async function failExport(env: ExportEnv, orgId: string, exportId: string, step: SpecExportStep, err: ApiError, actor: SpecsChangeActor | null, provider?: string): Promise<void> {
  const details: Record<string, unknown> = { ...(err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? (err.details as Record<string, unknown>) : {}), step }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await getExport(tx, exportId, { lock: true })
      if (!row || row.status !== 'running') return
      await updateExport(tx, exportId, { status: 'failed', error: err.code.slice(0, 100), errorDetails: details })
      await recordSpecsEvent(tx, env.events, {
        projectId: row.projectId,
        verb: 'specs.repo.export_failed',
        objectType: 'spec_export',
        objectId: exportId,
        source: actor?.source ?? 'person',
        actorUserId: actor?.userId ?? row.createdBy,
        data: {
          repository_id: row.repositoryId,
          step,
          error: err.code.slice(0, 100),
          github_status: typeof details.githubStatus === 'number' ? details.githubStatus : typeof details.gitlabStatus === 'number' ? details.gitlabStatus : null,
          paths: Array.isArray(details.paths) ? details.paths.length : 0,
        },
      })
    },
    { name: 'specs.repo_sync.export.fail' },
  )
  env.metrics?.exports?.inc({ result: 'failed', provider: provider ?? '' })
  env.logger.warn('specs.repo.export_failed', {
    event: 'specs.repo.export_failed',
    export_id: exportId,
    step,
    error: err.code,
    provider: provider ?? null,
    ...(details.gitlabStatus !== undefined ? { gitlab_status: details.gitlabStatus } : { github_status: details.githubStatus ?? null }),
  })
}

// ── the job ─────────────────────────────────────────────────────────────────

/** Runs or resumes the export (see the file comment). Throws only for a failure worth another attempt. */
export async function runExport(env: ExportEnv, orgId: string, exportId: string, job?: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<void> {
  const started = await env.db.withOrg(orgId, (tx) => getExport(tx, exportId), { name: 'specs.repo_sync.export.read' })
  if (!started || started.status !== 'running') return
  let step: SpecExportStep = started.step
  const actor: SpecsChangeActor = { userId: started.createdBy, source: 'person' } as SpecsChangeActor
  let provider: string | undefined
  let asked: GitHostClient | undefined
  try {
    // 1. versions
    if (!done(step, 'versions')) {
      await writeExportVersions(env, orgId, started)
      step = 'versions'
    }
    // 2. checked: the files from the text the versions hold
    const { repo, sel, files, assets, findings, states, ours } = await env.db.withOrg(
      orgId,
      async (tx) => {
        const repo = await connectedRepository(tx, started.projectId, started.repositoryId)
        const sel = await loadSelection(tx, started.projectId, { specIds: started.specIds, projectDocuments: started.includeProjectDocuments, knowledge: started.includeKnowledge, repositoryId: started.repositoryId, ...(env.terms ? { terms: env.terms } : {}), ...(env.sources ? { sources: env.sources } : {}) })
        const images = env.objects ? await exportImages(tx, started.projectId, sel) : undefined
        const files = exportFiles(repo, sel, images)
        const assets = images ? assetFiles(repo, sel, files, images) : []
        assertNoSecrets(files)
        const findings = lintFindings(files, sel.specs)
        if (!done(step, 'checked')) await updateExport(tx, exportId, { step: 'checked', findings, files: files.map(fileRecord) })
        return { repo, sel, files, assets, findings, states: await syncStates(tx, repo.id), ours: await exportedBlobs(tx, repo.id, files.map((f) => f.path)) }
      },
      { name: 'specs.repo_sync.export.check' },
    )
    if (!done(step, 'checked')) step = 'checked'
    provider = repo.provider
    const host = (asked = env.host(orgId, repo))
    const ref = repoRefOf(orgId, repo)
    let row = (await env.db.withOrg(orgId, (tx) => getExport(tx, exportId), { name: 'specs.repo_sync.export.read' }))!

    // 3. committed
    if (!done(step, 'committed')) {
      const head = await waitingOutRateLimits(env, () => host.getBranchHead(ref, row.baseBranch))
      if (!head) await host.assertReadable?.(ref)
      if (!head) throw noBaseBranch(repo, row.baseBranch)
      if (!row.overwriteRepositoryChanges) {
        const changed = await waitingOutRateLimits(env, () => changedInRepository(host, ref, head.treeSha, files, states, ours, rootsOfRepo(repo)))
        if (changed.length > 0) throw repositoryChanged(changed)
      }
      const names = sel.specs.map((s) => s.slug)
      const message = `Specs: update ${names.length > 0 ? names.join(', ') : 'project documents'} from Nexgile Specs (export ${row.id})`
      // the images' bytes (SPC-17), read once the repository check passed
      const bytes = assets.length > 0 ? await assetBytes(env.objects!, orgId, assets) : []
      const changes = [...files.map((f) => ({ path: f.path, content: f.content as string | Uint8Array })), ...assets.map((a, i) => ({ path: a.path, content: bytes[i]! }))]
      const records = [...files.map(fileRecord), ...assets.map((a, i) => ({ path: a.path, blobSha: gitBlobSha(bytes[i]!), documentId: null, specId: a.specId, revision: null }))]
      // the open export pull request's branch, when it can take this commit (open-branch.ts)
      const open = await env.db.withOrg(orgId, (tx) => openExportFor(tx, row.projectId, row.repositoryId, row.baseBranch, row.id), { name: 'specs.repo_sync.export.open' })
      const openHead = open
        ? await branchToContinue(host, ref, { branch: open.branch!, commitSha: open.commitSha!, prNumber: open.prNumber!, message }, { ...head, branch: row.baseBranch }, changes, rootsOfRepo(repo), (call) => waitingOutRateLimits(env, call))
        : null
      const reused = openHead !== null
      const lost = reused ? null : await lostCommit(env, host, ref, row, message)
      const parent = openHead ?? lost ?? head
      const branch = openHead ? open!.branch! : lost ? row.branch! : await freeBranchName(env, host, ref, sel.project.key, new Date(env.now()))
      // The branch has every file already: a second press of Export. No commit, and no request for a merge that changes nothing
      const same = await waitingOutRateLimits(env, () => allInRepository(host, ref, parent.treeSha, records, rootsOfRepo(repo)))
      if (same && !reused && !lost) throw alreadyInRepository(row.baseBranch)
      // noted before it is asked for: the next try looks there when the answer is lost
      if (!same && !lost) await env.db.withOrg(orgId, (tx) => updateExport(tx, exportId, { branch, parentSha: parent.commitSha, reusedBranch: reused }), { name: 'specs.repo_sync.export.asked' })
      const { commitSha } = same || lost
        ? parent
        : await waitingOutRateLimits(env, () =>
            host.createCommit(ref, { parentSha: parent.commitSha, baseTreeSha: parent.treeSha, files: changes, message, branch, roots: rootsOfRepo(repo) }),
          )
      await env.db.withOrg(orgId, (tx) => updateExport(tx, exportId, { step: 'committed', branch, commitSha, parentSha: parent.commitSha, reusedBranch: reused, files: records }), {
        name: 'specs.repo_sync.export.committed',
      })
      step = 'committed'
      row = { ...row, branch, commitSha, parentSha: parent.commitSha, reusedBranch: reused }
      if (reused) row = { ...row, prNumber: open!.prNumber, prUrl: open!.prUrl }
      env.logger.info('specs.repo.export_step', { event: 'specs.repo.export_step', export_id: exportId, step: 'committed', duration_ms: env.now() - started.createdAt.getTime() })
    }

    // 4. branch
    if (!done(step, 'branch')) {
      const branch = row.branch!
      const current = await waitingOutRateLimits(env, () => host.getBranchHead(ref, branch))
      if (!current) await waitingOutRateLimits(env, () => host.createBranch(ref, branch, row.commitSha!))
      else if (current.commitSha !== row.commitSha) {
        if (current.commitSha !== row.parentSha) throw repositoryChanged([branch])
        const moved = await waitingOutRateLimits(env, () => host.updateBranch(ref, branch, row.commitSha!))
        if (moved === 'not_fast_forward') throw repositoryChanged([branch])
      }
      await env.db.withOrg(orgId, (tx) => updateExport(tx, exportId, { step: 'branch' }), { name: 'specs.repo_sync.export.branch' })
      step = 'branch'
    }

    // 5. pull request
    const summaries = await env.db.withOrg(orgId, (tx) => specSummaries(tx, sel.specs.map((s) => s.id)), { name: 'specs.repo_sync.export.summaries' })
    const fresh = (await env.db.withOrg(orgId, (tx) => getExport(tx, exportId), { name: 'specs.repo_sync.export.read' }))!
    const title = row.title ?? `Specs: ${sel.specs.length > 0 ? sel.specs.map((s) => s.slug).join(', ').slice(0, 180) : 'project documents'}`
    let pr: { number: number; url: string }
    let status: 'opened' | 'updated'
    const previous = await env.db.withOrg(orgId, (tx) => openExportFor(tx, fresh.projectId, fresh.repositoryId, fresh.baseBranch, fresh.id), { name: 'specs.repo_sync.export.open' })
    const continues = fresh.reusedBranch && previous?.branch === fresh.branch
    // a pull request that could not take the commit stays open until a person closes it: the new one names it
    const left = previous && !continues ? await waitingOutRateLimits(env, () => host.findOpenPullRequest(ref, previous.branch!, fresh.baseBranch)) : null
    const body = pullRequestBody({ project: sel.project, publicUrl: env.publicUrl, exportId, repository: repo.fullName, files: fresh.files, specs: sel.specs, summaries, findings, leftOutOfKnowledge: sel.knowledge.leftOut, ...(left ? { left: { url: left.url, baseBranch: fresh.baseBranch, mergeRequest: repo.provider === 'gitlab' } } : {}) })
    if (continues && previous?.prNumber) {
      await waitingOutRateLimits(env, () => host.updatePullRequestBody(ref, previous.prNumber!, body))
      pr = { number: previous.prNumber, url: previous.prUrl ?? '' }
      status = 'updated'
    } else {
      pr = (await waitingOutRateLimits(env, () => host.findOpenPullRequest(ref, fresh.branch!, fresh.baseBranch))) ?? (await waitingOutRateLimits(env, () => host.openPullRequest(ref, { head: fresh.branch!, base: fresh.baseBranch, title, body })))
      status = 'opened'
    }
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const locked = await getExport(tx, exportId, { lock: true })
        if (!locked || locked.status !== 'running') return
        await updateExport(tx, exportId, { step: 'pull_request', status, prNumber: pr.number, prUrl: pr.url.slice(0, 500) })
        // the earlier export of the same pull request is superseded by this one
        if (status === 'updated' && previous) await updateExport(tx, previous.id, { status: 'closed' })
        await recordSpecsEvent(tx, env.events, {
          projectId: locked.projectId,
          verb: 'specs.repo.exported',
          objectType: 'spec_export',
          objectId: exportId,
          source: actor.source,
          actorUserId: actor.userId,
          data: { repository_id: locked.repositoryId, status, files: fresh.files.length, specs: sel.specs.length, pr_number: pr.number, findings: findings.length },
        })
      },
      { name: 'specs.repo_sync.export.done' },
    )
    env.metrics?.exports?.inc({ result: status, provider: repo.provider })
    env.metrics?.duration?.observe({ provider: repo.provider }, (env.now() - started.createdAt.getTime()) / 1000)
    env.logger.info('specs.repo.export_step', { event: 'specs.repo.export_step', export_id: exportId, step: 'pull_request', duration_ms: env.now() - started.createdAt.getTime() })
  } catch (err) {
    const retry = !(err instanceof ApiError) && (isGitHubUnavailable(err) || isHostUnavailable(err)) && job !== undefined && job.attempt < job.maxAttempts
    if (retry) throw err
    await failExport(env, orgId, exportId, step, refusalOf(err, 'export', asked), actor, provider)
  }
}

const fileRecord = (f: LayoutFile): SpecExportFile => ({ path: f.path, blobSha: gitBlobSha(f.content), documentId: f.documentId, specId: f.specId, revision: f.revision })

async function writeExportVersions(env: ExportEnv, orgId: string, row: ExportRow): Promise<void> {
  const ids = await env.db.withOrg(
    orgId,
    async (tx) => {
      const sel = await loadSelection(tx, row.projectId, { specIds: row.specIds, projectDocuments: row.includeProjectDocuments, repositoryId: row.repositoryId })
      // by id, as everybody takes several pages at once
      return [...sel.specs.flatMap((s) => exportedDocuments(s).map((d) => d.id)), ...sel.projectDocs.map((d) => d.id)].sort()
    },
    { name: 'specs.repo_sync.export.documents' },
  )
  const materialized: DocumentMaterialized[] = []
  await env.db.withOrg(
    orgId,
    async (tx: OrgTx) => {
      for (const id of ids) {
        const v = await writeDocumentVersion(tx, id, { kind: 'export', ...(row.createdBy ? { createdBy: row.createdBy } : {}) }, { ...env.events, maxDocumentBytes: env.maxDocumentBytes, ...(env.onVersionWritten ? { onVersionWritten: () => env.onVersionWritten!('export') } : {}) })
        if (v.materialized) materialized.push(v.materialized)
      }
      await updateExport(tx, row.id, { step: 'versions' })
    },
    { name: 'specs.repo_sync.export.versions', ...(row.createdBy ? { userId: row.createdBy } : {}) },
  )
  for (const m of materialized) await runMaterializedHandlers(m, env.logger as Logger)
}

/** The commit that an earlier try of this export asked for on a new branch, when it stands there and its answer did not arrive. */
async function lostCommit(env: ExportEnv, host: GitHostClient, ref: RepoRef, row: ExportRow, message: string): Promise<{ commitSha: string; treeSha: string } | null> {
  const { branch, parentSha } = row
  if (!branch || !parentSha || row.reusedBranch) return null
  const head = await waitingOutRateLimits(env, () => host.getBranchHead(ref, branch))
  return head && (await isLostCommit(host, ref, head.commitSha, { parentSha, message }, (call) => waitingOutRateLimits(env, call))) ? head : null
}

/** The first `nexgile/specs/<key>-<stamp>[-n]` that does not exist yet. */
async function freeBranchName(env: ExportEnv, host: GitHostClient, ref: RepoRef, projectKey: string, at: Date): Promise<string> {
  for (let n = 1; n <= 20; n++) {
    const name = exportBranchName(projectKey, at, n)
    if (!(await waitingOutRateLimits(env, () => host.getBranchHead(ref, name)))) return name
  }
  throw new ApiError('conflict', 'Too many export branches were made this minute.', { details: { reason: 'branch_taken' } })
}

/** Runs `fn`, waiting out a rate limit of the host of at most `RATE_LIMIT_WAIT_MS` once per call. */
async function waitingOutRateLimits<T>(env: ExportEnv, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (!(err instanceof GitHubRateLimitError) && !(err instanceof HostRateLimitError)) throw err
    const wait = err.resetAt - env.now()
    if (wait > RATE_LIMIT_WAIT_MS) throw err
    await (env.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(Math.max(0, wait))
    return fn()
  }
}

// ── the pull request body ───────────────────────────────────────────────────

export interface PullRequestBodyInput {
  project: Selection['project']
  publicUrl: string
  exportId: string
  repository: string
  files: readonly SpecExportFile[]
  specs: readonly LayoutSpec[]
  summaries: ReadonlyMap<string, SpecSummary>
  findings: readonly SpecExportFinding[]
  /** KNW-2: how many pages of Knowledge the export was asked for and does not have. */
  leftOutOfKnowledge?: number
  /** The pull request of the export before, when it is still open and could not take this export's commit. */
  left?: { url: string; baseBranch: string; mergeRequest: boolean }
}

const PHASE_NAMES: Record<string, string> = { requirements: 'Requirements', bugfix: 'Bugfix', design: 'Design', tasks: 'Tasks' }
const md = (s: string) => s.replace(/[\\`*_[\]<>|]/g, (c) => `\\${c}`)

const PULL_REQUEST_BODY_MAX = 60_000

/**
 * The pull request's body: a link back to the project, the phases approved and by whom (display names, never email
 * addresses), the number of work items with their keys, the grammar's findings, and each file with the revision it
 * holds. The files come last, because a project's skills alone are about fifty and a host may cut the text (Azure
 * DevOps after 4,000 characters): the pull request itself shows its files, but not who approved them. Comment text is
 * never in it.
 */
export function pullRequestBody(i: PullRequestBodyInput): string {
  const lines: string[] = []
  const link = `${i.publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(i.project.orgSlug)}/specs/${encodeURIComponent(i.project.key)}`
  lines.push(`Exported from Nexgile Specs: project [${md(i.project.name)} (${i.project.key})](${link}), export \`${i.exportId}\`.`)
  if (i.left)
    lines.push('', `The [${i.left.mergeRequest ? 'merge' : 'pull'} request of the export before](${i.left.url}) is still open. It could not take these documents, because somebody pushed to its branch or the same files changed on \`${i.left.baseBranch}\` since. Close it when this one replaces it.`)
  for (const spec of i.specs) {
    const s = i.summaries.get(spec.id)
    lines.push('', `### ${md(spec.title)} (\`${spec.slug}\`)`, '')
    const approved = s?.approvals ?? []
    lines.push(approved.length > 0 ? `- Approved: ${approved.map((a) => `${PHASE_NAMES[a.phase] ?? a.phase} by ${a.by.map(md).join(', ')}`).join('; ')}` : '- No phase approved yet')
    const items = s?.workItems ?? { count: 0, keys: [] }
    lines.push(items.count > 0 ? `- Work items: ${items.count} (${items.keys.join(', ')}${items.count > items.keys.length ? ', …' : ''})` : '- Work items: none')
  }
  const left = i.leftOutOfKnowledge ?? 0
  if (left > 0) lines.push('', `${left === 1 ? 'One page of Knowledge is' : `${left} pages of Knowledge are`} not in this export: not everybody of the project may open ${left === 1 ? 'it' : 'them'}, or ${left === 1 ? 'it waits' : 'they wait'} for a decision.`)
  lines.push('', '### Checks', '')
  if (i.findings.length === 0) lines.push('No grammar findings.')
  else {
    for (const f of i.findings.slice(0, 50)) lines.push(`- ${f.severity === 'error' ? 'Error' : f.severity === 'warning' ? 'Warning' : 'Note'} \`${f.code}\` in \`${f.path}\`${f.line ? ` line ${f.line}` : ''}: ${md(f.message)}`)
    if (i.findings.length > 50) lines.push(`- … and ${i.findings.length - 50} more`)
  }
  lines.push('', '### Files', '')
  let length = lines.join('\n').length
  for (const [n, f] of i.files.entries()) {
    const line = `- \`${f.path}\`${f.revision !== null ? ` (revision ${f.revision})` : ''}`
    length += line.length + 1
    if (length > PULL_REQUEST_BODY_MAX - 40) {
      lines.push(`- … and ${i.files.length - n} more`)
      break
    }
    lines.push(line)
  }
  return lines.join('\n').slice(0, PULL_REQUEST_BODY_MAX)
}
