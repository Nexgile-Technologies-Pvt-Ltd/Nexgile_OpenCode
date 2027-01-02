/**
 * The API contracts of a spec (DSI-1): rows of `spec_documents` with kind `contract`, a spec and a file name
 * (migration 0183). Their text is a document's text: it is edited live, versioned, commented on and approved like the
 * spec's Markdown documents, and kept byte for byte.
 *
 * - A spec holds at most `MAX_CONTRACTS_PER_SPEC` of them (422 `limit_reached`, `contracts_per_spec`), each at most
 *   2 MB (`document_bytes`), and they count among the project's documents. Creating locks the project's row and then
 *   the spec's, so the counts are exact.
 * - A file name is unique in its spec whatever the case of its letters (409 `name_taken`). Once the contract was
 *   exported it is its file name in a repository: 409 `name_locked`.
 * - A contract belongs to the spec's Design phase: while that is approved none is added, renamed, replaced or deleted
 *   (409 `document_locked`).
 * - A deleted one can be brought back for 30 days (`restoreContract`, listed and called by ../deleted-documents.ts). Its name did not stay
 *   taken: 409 `name_taken` when another contract of the spec has it by now.
 * - Events `specs.contract.created|updated|replaced|deleted|restored`: ids, sizes and field names, never a name or text.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import { CONTRACT_LIMITS, type SpecContract } from '@nexgile/platform-client'
import { MAX_CONTRACT_BYTES, MAX_CONTRACTS_PER_SPEC, type ContractFormat } from '@nexgile/spec-model/contracts/files'
import { sniffContractFormat } from '@nexgile/spec-model/contracts/source'
import { starterContract } from '@nexgile/spec-model/contracts/starter'
import { isPhaseApproved, parseWorkflowState } from '@nexgile/spec-model/flows'
import { ApiError } from '../../http/errors.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { apiRenamed } from '../api-callers/store.ts'
import { notifyRightsChanged } from '../collab/rights.ts'
import { documentAtPath, documentFileOf, documentLeft } from '../design-docs/store.ts'
import { documentWasExported } from '../project-docs.ts'
import { connectedRepository } from '../repo-sync/store.ts'
import { carryTo } from '../restricted/carry.ts'
import { getProject, limitReached, liveDocumentCount, touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** The start of a text in which its standard is looked for (`openapi: 3.1.0`), so a list reads no whole contract. */
const FORMAT_HEAD_CHARS = 4096

export interface ContractRow {
  id: string
  specId: string
  projectId: string
  name: string
  head: string
  revision: number
  sizeBytes: number
  lock: 'none' | 'approved'
  repositoryId: string | null
  repositoryPath: string | null
  approvedVersionId: string | null
  approvedRevision: number | null
  approvedAt: Date | null
  /** The frozen releases that hold the contract, the newest first. */
  releases: Array<{ id: string; name: string; at: string }>
  createdAt: Date
  updatedAt: Date
}

const CONTRACT_COLUMNS = (tx: OrgTx) => tx.fragment`
  d.id, d.spec_id as "specId", d.project_id as "projectId", d.name, left(d.markdown, ${FORMAT_HEAD_CHARS}) as head, d.revision::float8 as revision, d.size_bytes as "sizeBytes", d.lock,
  d.repository_id as "repositoryId", d.repository_path as "repositoryPath", v.id as "approvedVersionId", v.revision::float8 as "approvedRevision", v.created_at as "approvedAt",
  coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'at', r.frozen_at) order by r.frozen_at desc, r.id desc) from (
    select r.id, r.name, r.frozen_at from spec_release_documents h join spec_releases r on r.org_id = h.org_id and r.id = h.release_id
    where h.org_id = d.org_id and h.document_id = d.id and r.state = 'frozen' and r.deleted_at is null order by r.frozen_at desc, r.id desc limit ${CONTRACT_LIMITS.releases}) r), '[]') as releases,
  d.created_at as "createdAt", d.updated_at as "updatedAt"`
const CONTRACT_FROM = (tx: OrgTx) => tx.fragment`
  spec_documents d join specs s on s.id = d.spec_id and s.org_id = d.org_id left join spec_document_versions v on v.id = d.approved_version_id and v.org_id = d.org_id`

export function contractJson(c: ContractRow): SpecContract {
  return {
    id: c.id,
    specId: c.specId,
    projectId: c.projectId,
    name: c.name,
    format: sniffContractFormat(c.head),
    revision: c.revision,
    sizeBytes: c.sizeBytes,
    lock: c.lock,
    repository: c.repositoryId !== null && c.repositoryPath !== null ? { repositoryId: c.repositoryId, path: c.repositoryPath } : null,
    approved: c.approvedVersionId !== null && c.approvedAt !== null ? { versionId: c.approvedVersionId, revision: c.approvedRevision, at: c.approvedAt.toISOString() } : null,
    releases: c.releases.map((r) => ({ id: r.id, name: r.name, at: new Date(r.at).toISOString() })),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  }
}

/** The live contracts of a live spec, by file name. */
export async function listContracts(tx: OrgTx, specId: string): Promise<ContractRow[]> {
  return tx.named('specs.contracts.list')<ContractRow>`
    select ${CONTRACT_COLUMNS(tx)} from ${CONTRACT_FROM(tx)}
    where d.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.kind = 'contract' and d.deleted_at is null and s.deleted_at is null
    order by ${nameOrder(tx, tx.fragment`d.name`)}`
}

/** One live contract; null for another document, a deleted one, or one of a deleted spec. */
export async function getContract(tx: OrgTx, documentId: string): Promise<ContractRow | null> {
  const rows = await tx.named('specs.contracts.get')<ContractRow>`
    select ${CONTRACT_COLUMNS(tx)} from ${CONTRACT_FROM(tx)}
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.kind = 'contract' and d.deleted_at is null and s.deleted_at is null`
  return rows[0] ?? null
}

export interface ProjectContractRow {
  id: string
  specId: string
  specSlug: string
  specTitle: string
  name: string
  revision: number
}

/** Every live contract of a project, by its spec and file name (what a contract may refer to). */
export async function listProjectContracts(tx: OrgTx, projectId: string): Promise<ProjectContractRow[]> {
  return tx.named('specs.contracts.of_project')<ProjectContractRow>`
    select d.id, d.spec_id as "specId", s.slug as "specSlug", s.title as "specTitle", d.name, d.revision::float8 as revision
    from spec_documents d join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'contract' and d.deleted_at is null and s.deleted_at is null
    order by s.slug, ${nameOrder(tx, tx.fragment`d.name`)}`
}

// ---- changes ----

const locked = () => new ApiError('document_locked', 'The Design phase of the spec is approved: reopen it to change its API contracts.')
const nameTaken = (name: string) => new ApiError('name_taken', 'Another API contract of the spec has this name.', { details: { name } })
const notContract = () => new ApiError('not_found', 'There is no such API contract.')

interface SpecForContracts {
  id: string
  projectId: string
  title: string
  designApproved: boolean
}

/** Locks the project's row, then the spec's (as every create of the project does); 404 when either is gone. */
async function lockSpecOf(tx: OrgTx, specId: string): Promise<SpecForContracts> {
  const read = () => tx.named('specs.contracts.spec')<{ projectId: string }>`select project_id as "projectId" from specs where id = ${specId} and org_id = ${tx.orgId} and deleted_at is null`
  const [spec] = await read()
  if (!spec || !(await getProject(tx, spec.projectId, { forUpdate: true }))) throw new ApiError('not_found')
  const [row] = await tx.named('specs.contracts.spec_lock')<{ title: string; workflow: unknown }>`
    select title, workflow from specs where id = ${specId} and org_id = ${tx.orgId} and deleted_at is null for no key update`
  if (!row) throw new ApiError('not_found')
  const workflow = parseWorkflowState(row.workflow)
  return { id: specId, projectId: spec.projectId, title: row.title, designApproved: workflow !== null && isPhaseApproved(workflow, 'design') }
}

/** 422 `limit_reached` when the spec or its project has no room for one more contract. */
async function checkRoom(tx: OrgTx, ctx: SpecsContext, spec: SpecForContracts): Promise<void> {
  const [counts] = await tx.named('specs.contracts.counts')<{ contracts: number; documents: number }>`
    select (select count(*)::int from spec_documents where org_id = ${tx.orgId} and spec_id = ${spec.id} and kind = 'contract' and deleted_at is null) as contracts,
           (${liveDocumentCount(tx, spec.projectId)}) as documents`
  if (counts!.contracts >= MAX_CONTRACTS_PER_SPEC) throw limitReached(ctx, 'contracts_per_spec', MAX_CONTRACTS_PER_SPEC)
  if (counts!.documents >= ctx.limits.maxDocumentsPerProject) throw limitReached(ctx, 'documents_per_project', ctx.limits.maxDocumentsPerProject)
}

/** A live contract to change, with its spec locked; 404, or 409 `document_locked` while the Design phase is approved. */
async function lockContract(tx: OrgTx, documentId: string, opts: { whileApproved?: boolean } = {}): Promise<ContractRow> {
  const found = await getContract(tx, documentId)
  if (!found) throw notContract()
  const spec = await lockSpecOf(tx, found.specId)
  await tx.named('specs.contracts.lock')`select 1 from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for no key update`
  const row = await getContract(tx, documentId)
  if (!row) throw notContract()
  if (!opts.whileApproved && (spec.designApproved || row.lock === 'approved')) throw locked()
  return row
}

/** Links that already name the contract's file (`[Orders](api/orders.openapi.yaml)` in requirements.md) become links to it. */
async function linksFollow(tx: OrgTx, projectId: string, documentId: string): Promise<void> {
  const path = await documentFileOf(tx, documentId)
  if (path !== null) await documentAtPath(tx, projectId, path, documentId)
}

export interface CreateContractInput {
  name: string
  /** Its text; without one it starts from `starterContract`. */
  text?: string
  format?: ContractFormat
  /** The API file of a connected repository it is compared with from now on. */
  repository?: { repositoryId: string; path: string } | null
  /** Where the text came from, for the event. */
  from: 'text' | 'repository' | 'starter' | 'import'
}

/** A new contract and its first `auto` version. */
export async function createContract(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string, input: CreateContractInput): Promise<ContractRow> {
  const spec = await lockSpecOf(tx, specId)
  if (spec.designApproved) throw locked()
  await checkRoom(tx, ctx, spec)
  const text = input.text ?? starterContract(input.name, spec.title, input.format)
  const size = Buffer.byteLength(text, 'utf8')
  if (size > MAX_CONTRACT_BYTES) throw limitReached(ctx, 'document_bytes', MAX_CONTRACT_BYTES)
  const repository = input.repository ? { id: (await connectedRepository(tx, spec.projectId, input.repository.repositoryId)).id, path: input.repository.path } : null
  const at = new Date(ctx.now())
  const id = Bun.randomUUIDv7()
  const sha = new Bun.CryptoHasher('sha256').update(text).digest('hex')
  const inserted = await tx.named('specs.contracts.insert')`
    insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, repository_id, repository_path, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${spec.projectId}, ${specId}, 'contract', ${input.name}, ${input.name}, ${text}, ${sha}, ${size}, ${repository?.id ?? null}, ${repository?.path ?? null}, ${at}, ${at})
    on conflict do nothing
    returning id`
  if (inserted.length === 0) throw nameTaken(input.name)
  await tx.named('specs.version.insert')`
    insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${id}, ${spec.projectId}, 'auto', ${text}, ${sha}, ${actor.userId}, ${at})`
  await recordSpecsEvent(tx, ctx, {
    projectId: spec.projectId,
    verb: 'specs.contract.created',
    objectType: 'spec_document',
    objectId: id,
    specId,
    documentId: id,
    ...eventActor(actor),
    data: { project_id: spec.projectId, spec_id: specId, from: input.from, size_bytes: size },
    meta: actor.meta,
  })
  await carryTo(tx, id, null, at)
  await linksFollow(tx, spec.projectId, id)
  await touchProject(tx, spec.projectId, at)
  return (await getContract(tx, id))!
}

export interface UpdateContractInput {
  name?: string
  repository?: { repositoryId: string; path: string } | null
  /** What the person saw of both: somebody else's name or file is not replaced in silence. */
  was?: { name?: string; repository?: { repositoryId: string; path: string } | null }
}

/** Renames a contract, or says which API file of a connected repository it is compared with. */
export async function updateContract(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, input: UpdateContractInput): Promise<ContractRow> {
  // the file it is compared with is no part of what was approved: it can change at any time
  const renames = input.name !== undefined
  const contract = await lockContract(tx, documentId, { whileApproved: !renames })
  const fields: Array<'name' | 'repository'> = []
  const file = contract.repositoryId !== null && contract.repositoryPath !== null ? { repositoryId: contract.repositoryId, path: contract.repositoryPath } : null
  refuseOverwriting<Pick<UpdateContractInput, 'name' | 'repository'>>({ name: contract.name, repository: file }, { name: input.name, repository: input.repository }, input.was)
  if (input.name !== undefined && input.name !== contract.name) {
    if (await documentWasExported(tx, documentId)) throw new ApiError('name_locked')
    fields.push('name')
  }
  let repository = contract.repositoryId !== null && contract.repositoryPath !== null ? { id: contract.repositoryId, path: contract.repositoryPath } : null
  if (input.repository !== undefined) {
    const next = input.repository === null ? null : { id: (await connectedRepository(tx, contract.projectId, input.repository.repositoryId)).id, path: input.repository.path }
    if (next?.id !== repository?.id || next?.path !== repository?.path) fields.push('repository')
    repository = next
  }
  if (fields.length === 0) return contract
  const name = input.name ?? contract.name
  const at = new Date(ctx.now())
  try {
    await tx.named('specs.contracts.update')`
      update spec_documents set name = ${name}, title = ${name}, repository_id = ${repository?.id ?? null}, repository_path = ${repository?.path ?? null}, updated_at = ${at}
      where id = ${documentId} and org_id = ${tx.orgId}`
  } catch (err) {
    if (sqlState(err) === '23505') throw nameTaken(name)
    throw err
  }
  if (fields.includes('name')) {
    await documentLeft(tx, documentId)
    await linksFollow(tx, contract.projectId, documentId)
    await apiRenamed(tx, contract.projectId, contract.name, name)
  }
  await recordSpecsEvent(tx, ctx, {
    projectId: contract.projectId,
    verb: 'specs.contract.updated',
    objectType: 'spec_document',
    objectId: documentId,
    specId: contract.specId,
    documentId,
    ...eventActor(actor),
    data: { project_id: contract.projectId, spec_id: contract.specId, fields },
    meta: actor.meta,
  })
  await touchProject(tx, contract.projectId, at)
  return (await getContract(tx, documentId))!
}

/** Takes a contract out of its spec: it answers 404 from then on, and `specs.purge` removes it after 30 days. */
export async function deleteContract(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string): Promise<{ projectId: string }> {
  const contract = await lockContract(tx, documentId)
  const at = new Date(ctx.now())
  await tx.named('specs.contracts.delete')`update spec_documents set deleted_at = ${at}, updated_at = ${at} where id = ${documentId} and org_id = ${tx.orgId}`
  await recordSpecsEvent(tx, ctx, {
    projectId: contract.projectId,
    verb: 'specs.contract.deleted',
    objectType: 'spec_document',
    objectId: documentId,
    specId: contract.specId,
    documentId,
    ...eventActor(actor),
    data: { project_id: contract.projectId, spec_id: contract.specId },
    meta: actor.meta,
  })
  await documentLeft(tx, documentId)
  // open editors of the contract are closed (their access is checked again and the document is gone)
  await notifyRightsChanged(tx, contract.projectId)
  await touchProject(tx, contract.projectId, at)
  return { projectId: contract.projectId }
}

/**
 * Puts a deleted contract back into its spec, with its text, versions and comments; links to its file lead to it again. The caller read it
 * as deleted less than 30 days ago (../deleted-documents.ts). 404 while the spec itself is deleted, 409 `document_locked` while its Design
 * phase is approved, 409 `name_taken`, 422 `limit_reached`.
 */
export async function restoreContract(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, contract: { id: string; specId: string; name: string }): Promise<void> {
  const spec = await lockSpecOf(tx, contract.specId)
  if (spec.designApproved) throw locked()
  await checkRoom(tx, ctx, spec)
  const at = new Date(ctx.now())
  try {
    await tx.named('specs.contracts.restore')`update spec_documents set deleted_at = null, updated_at = ${at} where id = ${contract.id} and org_id = ${tx.orgId}`
  } catch (err) {
    if (sqlState(err) === '23505') throw nameTaken(contract.name)
    throw err
  }
  await recordSpecsEvent(tx, ctx, {
    projectId: spec.projectId,
    verb: 'specs.contract.restored',
    objectType: 'spec_document',
    objectId: contract.id,
    specId: spec.id,
    documentId: contract.id,
    ...eventActor(actor),
    data: { project_id: spec.projectId, spec_id: spec.id },
    meta: actor.meta,
  })
  await linksFollow(tx, spec.projectId, contract.id)
  await notifyRightsChanged(tx, spec.projectId)
  await touchProject(tx, spec.projectId, at)
}
