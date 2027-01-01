/**
 * The whole text of a contract changed at once (DSI-1): a file uploaded over it, or taken from the repository. The
 * change goes through the live document as every server change does, so open editors receive it as an edit of the
 * lines that differ, and comments and suggestions on the other lines stay where they are.
 *
 * As a restore does it (`../versions/restore.ts`): under the document's row lock 409 `document_locked` for an approved
 * contract and 409 `stale_revision` when it is not at the revision the person saw, also when somebody typed a moment ago
 * and the revision has not followed yet; what the person themself typed since is no reason to refuse. Then a version of the
 * text before ("Before replace", which takes the change back), the change with the revision as its precondition, and a
 * version `import` of the result.
 */
import type { OrgTx } from '@nexgile/db'
import type { ReplaceContractResult } from '@nexgile/platform-client'
import { MAX_CONTRACT_BYTES } from '@nexgile/spec-model/contracts/files'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { onlyChangedBySince } from '../collab/authors.ts'
import { applyServerChange, ServerChangeStoredError } from '../collab/index.ts'
import { runMaterializedHandlers, type DocumentMaterialized } from '../collab/materialize.ts'
import { writeDocumentVersion, type DocumentVersionKind } from '../collab/versions.ts'
import { limitReached, touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import type { ContractsEnv } from './compare.ts'
import { getContract } from './store.ts'
import { shaOf } from './texts.ts'

export const BEFORE_REPLACE_NAME = 'Before replace'

export interface ReplaceEnv extends Pick<ContractsEnv, 'db'> {
  specs: SpecsContext
  logger: Logger
  maxDocumentBytes: number
  onVersionWritten?: (kind: DocumentVersionKind) => void
}

const stale = (revision: number) => new ApiError('stale_revision', 'The API contract changed since you opened it. Look at it again, then replace it.', { details: { revision } })

async function lockedState(tx: OrgTx, documentId: string, forUpdate: boolean): Promise<{ revision: number; lock: string; sha: string }> {
  const rows = await tx.named('specs.contracts.replace_state')<{ revision: number; lock: string; sha: string }>`
    select revision::float8 as revision, lock, markdown_sha256 as sha from spec_documents where id = ${documentId} and org_id = ${tx.orgId} and deleted_at is null
    ${forUpdate ? tx.fragment`for no key update` : tx.fragment``}`
  if (!rows[0]) throw new ApiError('not_found')
  if (rows[0].lock === 'approved') throw new ApiError('document_locked')
  return rows[0]
}

/** Replaces the text of a contract by `text`, seen at `revision`. */
export async function replaceContract(env: ReplaceEnv, orgId: string, actor: SpecsChangeActor, documentId: string, text: string, revision: number): Promise<{ projectId: string; result: ReplaceContractResult }> {
  if (Buffer.byteLength(text, 'utf8') > MAX_CONTRACT_BYTES) throw limitReached(env.specs, 'document_bytes', MAX_CONTRACT_BYTES)
  const versionCtx = { audit: env.specs.audit, ...(env.specs.onActivityJob ? { onActivityJob: env.specs.onActivityJob } : {}), maxDocumentBytes: env.maxDocumentBytes, ...(env.onVersionWritten ? { onVersionWritten: env.onVersionWritten } : {}) }
  const after: DocumentMaterialized[] = []
  const settle = async () => {
    for (const event of after.splice(0)) await runMaterializedHandlers(event, env.logger)
  }
  const prepared = await env.db.withOrg(
    orgId,
    async (tx) => {
      const contract = await getContract(tx, documentId)
      if (!contract) throw new ApiError('not_found', 'There is no such API contract.')
      const state = await lockedState(tx, documentId, true)
      if (state.revision === revision && state.sha === shaOf(text)) return { contract, before: null }
      // the version holds every stored letter, and its revision counts them: the document's own follows two seconds behind
      const before = await writeDocumentVersion(tx, documentId, { kind: 'auto', name: BEFORE_REPLACE_NAME, createdBy: actor.userId }, versionCtx)
      if (before.revision !== revision) {
        const own = actor.source === 'person' && revision < before.revision && (await onlyChangedBySince(tx, { specId: contract.specId, documentId, revision, userId: actor.userId! }))
        if (!own) throw stale(before.revision)
      }
      if (before.materialized) after.push(before.materialized)
      return { contract, before }
    },
    { userId: actor.userId, name: 'specs.contracts.replace.prepare' },
  )
  await settle()
  const { contract, before } = prepared
  if (!before) return { projectId: contract.projectId, result: { documentId, revision, beforeVersionId: null } }
  try {
    await applyServerChange(orgId, documentId, { kind: 'import', actorUserId: actor.userId, ref: before.versionId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'import'), {
      precondition: async (tx) => {
        const state = await lockedState(tx, documentId, false)
        if (state.revision !== before.revision) throw stale(state.revision)
      },
    })
  } catch (err) {
    // stored and sent to the open editors; its stored text follows, and the version below reads the stored state
    if (!(err instanceof ServerChangeStoredError)) throw err
  }
  const written = await env.db.withOrg(
    orgId,
    async (tx) => {
      const version = await writeDocumentVersion(tx, documentId, { kind: 'import', createdBy: actor.userId }, versionCtx)
      if (version.materialized) after.push(version.materialized)
      await recordSpecsEvent(tx, env.specs, {
        projectId: contract.projectId,
        verb: 'specs.contract.replaced',
        objectType: 'spec_document',
        objectId: documentId,
        specId: contract.specId,
        documentId,
        ...eventActor(actor),
        data: { project_id: contract.projectId, spec_id: contract.specId, revision: version.revision, size_bytes: Buffer.byteLength(text), before_version_id: before.versionId },
        meta: actor.meta,
      })
      await touchProject(tx, contract.projectId, new Date(env.specs.now()))
      return version
    },
    { userId: actor.userId, name: 'specs.contracts.replace.finish' },
  )
  await settle()
  return { projectId: contract.projectId, result: { documentId, revision: written.revision, beforeVersionId: before.versionId } }
}
