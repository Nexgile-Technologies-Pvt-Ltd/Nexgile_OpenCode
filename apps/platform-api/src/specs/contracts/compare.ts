/**
 * A contract compared with an earlier text of it (DSI-1): its last approved version, any of its versions, the text a
 * frozen release holds, or its file in a connected repository. The comparison itself is `@nexgile/spec-model/contracts/compare`, on a worker thread; a
 * result is kept by the texts it was made from.
 *
 * Each side brings the other contracts it refers to: the contract as it is now those of now, a version those of its
 * own time, a release those it holds, a repository's file those of the same commit. So a change in a shared schema of another contract is found
 * in every contract that uses it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { ContractChangeJson, ContractComparisonResult } from '@nexgile/platform-client'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import type { ContractChange, ContractComparison } from '@nexgile/spec-model/contracts/compare'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { ChecksStopped } from '../checks/runner.ts'
import { connectedRepository } from '../repo-sync/store.ts'
import { repositoryContract, type RepositoryHost } from './repository.ts'
import { contractWork, type ContractWork } from './runner.ts'
import { getContract } from './store.ts'
import { currentText, projectFiles, projectFilesAt, releaseFiles, TooManyReferences, versionText, withReferences, type ContractFile, type ContractWithFiles, type Query } from './texts.ts'

export interface ContractsEnv {
  db: Pick<Db, 'withOrg'>
  logger: Logger
  /** Reads a connected repository; absent where only versions are compared (an approval). */
  host?: RepositoryHost
  /** `specs_checks_runs_stopped_total`: a run past its time. */
  stopped: Pick<Counter, 'inc'>
  work?: ContractWork
}

/** How long a run that could not be made asks the caller to wait. */
export const RETRY_AFTER_SECONDS = 5

const unavailable = (reason: string) =>
  new ApiError('unavailable', 'The API contract could not be read now: it took too long. Try again shortly.', {
    headers: { 'Retry-After': String(RETRY_AFTER_SECONDS) },
    details: { reason, retryAfterSeconds: RETRY_AFTER_SECONDS },
  })

/** Runs of a contract as the API's answers: too many references are 422, a run that was stopped 503. */
export async function contractRun<T>(env: Pick<ContractsEnv, 'logger' | 'stopped'>, documentId: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (err instanceof TooManyReferences) throw new ApiError('limit_reached', 'The API contract refers to more files than are read together.', { details: { limit: 'contract_references' } })
    if (err instanceof ChecksStopped) env.stopped.inc()
    env.logger.warn('A run over an API contract failed', { event: err instanceof ChecksStopped ? 'specs.contracts.stopped' : 'specs.contracts.unavailable', document_id: documentId, reason: err instanceof Error ? err.name : 'Error' })
    throw unavailable(err instanceof ChecksStopped ? 'contract_stopped' : 'contract_unavailable')
  }
}

/** Two texts compared, from the results kept or on a thread; null when one of them is gone. */
export async function comparison(work: ContractWork, before: ContractWithFiles, after: ContractWithFiles): Promise<ContractComparison | null> {
  const key = `${before.key}>${after.key}`
  const kept = work.comparisons.get(key)
  if (kept) return kept
  const [a, b] = [await before.input(), await after.input()]
  if (!a || !b) return null
  const result = await work.runner.run({ task: 'compare', before: a, after: b })
  work.comparisons.set(key, result)
  return result
}

/** At most `max` UTF-16 units, never half a character. */
export function cutTo(text: string, max: number): string {
  if (text.length <= max) return text
  const end = max - 1
  const code = text.charCodeAt(end - 1)
  return `${text.slice(0, code >= 0xd800 && code <= 0xdbff ? end - 1 : end)}…`
}

export function changeJson(c: ContractChange): ContractChangeJson {
  return {
    id: c.id,
    rule: c.rule,
    breaking: c.breaking,
    routes: c.routes.map((r) => cutTo(r, 1000)),
    routeCount: c.routeCount,
    where: { part: c.where.part, ...(c.where.name === undefined ? {} : { name: cutTo(c.where.name, 1000) }), ...(c.where.status === undefined ? {} : { status: cutTo(c.where.status, 40) }) },
    trail: cutTo(c.trail, 4000),
    place: cutTo(c.place, 6000),
    message: cutTo(c.message, 6000),
    messageKey: c.messageKey,
    values: Object.fromEntries(Object.entries(c.values).map(([k, v]) => [k, typeof v === 'string' ? cutTo(v, 4000) : v])),
    beforeLine: c.beforeLine,
    afterLine: c.afterLine,
  }
}

const NOTHING = { breaking: 0, notes: 0, changes: [], omitted: 0, complete: true, routes: { before: 0, after: 0, added: [] } }

const FAILURE = { before_unreadable: 'base_unreadable', after_unreadable: 'unreadable', other_format: 'other_format' } as const

/** The part of an answer a comparison gives. */
export function comparisonJson(result: ContractComparison): Pick<ContractComparisonResult, 'state' | 'breaking' | 'notes' | 'changes' | 'omitted' | 'complete' | 'routes'> {
  if (!result.ok) return { ...NOTHING, state: FAILURE[result.failure] }
  return {
    state: 'compared',
    breaking: result.counts.breaking,
    notes: result.counts.notes,
    changes: [...result.breaking, ...result.notes].map(changeJson),
    omitted: result.omitted,
    complete: result.complete,
    routes: { before: result.routes.before, after: result.routes.after, added: result.routes.added.slice(0, 500).map((r) => cutTo(r, 1000)) },
  }
}

interface Compared {
  id: string
  projectId: string
  path: string
  sha: string
  sizeBytes: number
  revision: number
  approvedVersionId: string | null
}

async function comparedContract(tx: OrgTx, documentId: string): Promise<Compared | null> {
  const contract = await getContract(tx, documentId)
  if (!contract) return null
  const [row] = await tx.named('specs.contracts.compared')<{ slug: string; sha: string; revision: number; sizeBytes: number }>`
    select s.slug, d.markdown_sha256 as sha, d.revision::float8 as revision, d.size_bytes as "sizeBytes" from spec_documents d join specs s on s.id = d.spec_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId}`
  if (!row) return null
  return { id: contract.id, projectId: contract.projectId, path: contractPath(row.slug, contract.name), sha: row.sha, sizeBytes: row.sizeBytes, revision: row.revision, approvedVersionId: contract.approvedVersionId }
}

const contractFile = (query: Query, c: Compared): ContractFile => ({ path: c.path, sha: c.sha, bytes: c.sizeBytes, text: () => currentText(query, c.id) })

interface VersionRow {
  id: string
  documentId: string
  kind: NonNullable<ContractComparisonResult['base']>['versionKind']
  name: string | null
  revision: number | null
  createdAt: Date
  sha: string
  bytes: number
}

async function versionRow(tx: OrgTx, versionId: string): Promise<VersionRow | null> {
  const rows = await tx.named('specs.contracts.version')<VersionRow>`
    select id, document_id as "documentId", kind, name, revision::float8 as revision, created_at as "createdAt", markdown_sha256 as sha, octet_length(markdown) as bytes
    from spec_document_versions where id = ${versionId} and org_id = ${tx.orgId}`
  return rows[0] ?? null
}

/** What a drift check finds between a contract and the API file of the repository at one commit. */
export interface ContractAgainstFile {
  state: 'compared' | 'file_missing' | 'file_unreadable' | 'contract_unreadable' | 'other_format'
  breaking: number
  notes: number
  changes: ContractChangeJson[]
}

/**
 * The repository's file `path` at `commitSha` against the contract `documentId` as it is now: a breaking change is what
 * a client that follows the contract does not find in the code's API. Null when the contract is gone.
 */
export async function contractAgainstFile(env: ContractsEnv & { host: RepositoryHost }, orgId: string, documentId: string, repositoryId: string, path: string, commitSha: string): Promise<ContractAgainstFile | null> {
  const work = env.work ?? contractWork()
  const query: Query = (run) => env.db.withOrg(orgId, run, { name: 'specs.contracts.drift' })
  const found = await query(async (tx) => {
    const contract = await comparedContract(tx, documentId)
    return contract ? { contract, repo: await connectedRepository(tx, contract.projectId, repositoryId) } : null
  })
  if (!found) return null
  const { contract, repo } = found
  const read = await repositoryContract(env.host, orgId, repo, path, commitSha)
  const nothing = { breaking: 0, notes: 0, changes: [] }
  const file = read.file
  if (!file) return { state: 'file_missing', ...nothing }
  if ((await file.text()) === null) return { state: 'file_unreadable', ...nothing }
  return contractRun(env, documentId, async () => {
    const before = await withReferences(work, contractFile(query, contract), projectFiles(query, contract.projectId))
    const after = await withReferences(work, file, read.files)
    const result = await comparison(work, before, after)
    if (!result) return null
    if (!result.ok) return { state: ({ before_unreadable: 'contract_unreadable', after_unreadable: 'file_unreadable', other_format: 'other_format' } as const)[result.failure], ...nothing }
    return { state: 'compared', breaking: result.counts.breaking, notes: result.counts.notes, changes: [...result.breaking, ...result.notes].map(changeJson) }
  })
}

/** The text of a contract that a frozen release holds, and its place at that time; null when it holds none, or the release is gone. */
async function heldContract(tx: OrgTx, documentId: string, releaseId: string): Promise<{ versionId: string; path: string; name: string; at: Date } | null> {
  const [row] = await tx.named('specs.contracts.held')<{ versionId: string; slug: string; file: string; name: string; at: Date }>`
    select h.version_id as "versionId", h.spec_slug as slug, h.name as file, r.name, r.frozen_at as at
    from spec_release_documents h join spec_releases r on r.org_id = h.org_id and r.id = h.release_id
    where h.org_id = ${tx.orgId} and h.release_id = ${releaseId} and h.document_id = ${documentId} and h.kind = 'contract' and r.state = 'frozen' and r.deleted_at is null`
  return row ? { versionId: row.versionId, path: contractPath(row.slug, row.file), name: row.name, at: row.at } : null
}

const RELEASE_BASE = 'release:'

/** The contract `documentId` against `base`: its last approved version, its file in the repository, the text a release holds, or a version of it. */
export async function compareContract(env: ContractsEnv, orgId: string, userId: string, documentId: string, base: string): Promise<{ projectId: string; result: ContractComparisonResult }> {
  const work = env.work ?? contractWork()
  const query: Query = (run) => env.db.withOrg(orgId, run, { userId, name: 'specs.contracts.compare' })
  const contract = await query((tx) => comparedContract(tx, documentId))
  if (!contract) throw new ApiError('not_found', 'There is no such API contract.')
  const answer = (rest: Omit<ContractComparisonResult, 'documentId' | 'revision'>) => ({ projectId: contract.projectId, result: { documentId, revision: contract.revision, ...rest } })
  const nothing = (state: ContractComparisonResult['state'], of: ContractComparisonResult['base'] = null) => answer({ ...NOTHING, base: of, state })
  const compareWith = (before: ContractWithFiles, of: NonNullable<ContractComparisonResult['base']>) =>
    contractRun(env, documentId, async () => {
      const after = await withReferences(work, contractFile(query, contract), projectFiles(query, contract.projectId))
      const result = await comparison(work, before, after)
      if (!result) throw new ApiError('not_found', 'There is no such API contract.')
      return answer({ base: of, ...comparisonJson(result) })
    })

  if (base === 'repository') {
    if (!env.host) throw new TypeError('compareContract: no repository host')
    const chosen = await query(async (tx) => {
      const row = await getContract(tx, documentId)
      return row?.repositoryId && row.repositoryPath ? { repo: await connectedRepository(tx, contract.projectId, row.repositoryId), path: row.repositoryPath } : null
    })
    if (!chosen) return nothing('no_repository_file')
    const read = await repositoryContract(env.host, orgId, chosen.repo, chosen.path)
    const of = {
      kind: 'repository' as const,
      versionId: null,
      versionKind: null,
      versionName: null,
      revision: null,
      at: null,
      release: null,
      repository: { repositoryId: chosen.repo.id, fullName: read.fullName, path: chosen.path, branch: read.branch, commitSha: read.commitSha },
    }
    if (!read.file || (await read.file.text()) === null) return nothing('repository_file_missing', of)
    const before = await contractRun(env, documentId, () => withReferences(work, read.file!, read.files))
    return compareWith(before, of)
  }

  const releaseId = base.startsWith(RELEASE_BASE) ? base.slice(RELEASE_BASE.length) : null
  const held = releaseId === null ? null : await query((tx) => heldContract(tx, documentId, releaseId))
  if (releaseId !== null && !held) throw new ApiError('not_found', 'There is no such release with this API contract.')
  const versionId = held ? held.versionId : base === 'approved' ? contract.approvedVersionId : base
  if (versionId === null) return nothing('never_approved')
  const version = await query((tx) => versionRow(tx, versionId))
  if (!version) throw new ApiError('not_found', 'There is no such version.')
  if (version.documentId !== documentId) throw new ApiError('different_documents')
  const before = await contractRun(env, documentId, () =>
    withReferences(
      work,
      { path: held?.path ?? contract.path, sha: version.sha, bytes: version.bytes, text: () => versionText(query, version.id) },
      held && releaseId ? releaseFiles(query, contract.projectId, releaseId, held.at) : projectFilesAt(query, contract.projectId, version.createdAt),
    ),
  )
  return compareWith(before, {
    kind: held ? 'release' : base === 'approved' ? 'approved' : 'version',
    versionId: version.id,
    versionKind: version.kind,
    versionName: version.name,
    revision: version.revision,
    at: (held?.at ?? version.createdAt).toISOString(),
    release: held && releaseId ? { id: releaseId, name: held.name } : null,
    repository: null,
  })
}
