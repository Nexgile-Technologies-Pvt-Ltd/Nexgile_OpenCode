/**
 * TRC-9: whoever takes a document out of its project is asked first when it rests on restricted sources: 409 `confirmation_required`
 * with `details.reason` `restricted_sources` and what it rests on, in numbers. The same request with that `mark` goes through and is in
 * the audit log. With another source since, or another label, the person is asked again.
 *
 * What counts here is everybody of the organisation, not the project alone: a file that the whole project may read asks as well, when
 * others of the organisation may not. Nobody is there to ask when no person sent the request, so what runs by itself stops and says
 * why: publishing after an approval waits as `asks` (publishing/job.ts), and a repository made from a template gets no pull request.
 */
import type { OrgTx } from '@nexgile/db'
import { RESTRICTED_SOURCES_REASON, type DocumentMark, type RestrictedQuestion, type RestrictedWay } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { documentsForExport } from '../../knowledge/tree/export-pages.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import type { SpecsRequestMeta } from '../activity.ts'
import { peopleOf, peopleOfOrg, restrictedAmong } from './files.ts'
import { markOfAll, markOfFiles } from './marks.ts'
import { RESTRICTED_FLAG } from './switch.ts'

export interface AskEnv {
  flags: Pick<AppDeps['flags'], 'isEnabled'>
  audit: AuditSink
}

export const askEnv = (deps: Pick<AppDeps, 'flags' | 'auditSink'>): AskEnv => ({ flags: deps.flags, audit: deps.auditSink })

export interface Asked {
  userId: string
  meta?: SpecsRequestMeta | undefined
}

/**
 * What goes out. A spec, and what a release holds, with all their documents. `fileIds`: files that are quoted beside the documents (OLD-7).
 * `knowledge`: the pages of Knowledge that an export takes too (KNW-2).
 */
export type Leaving =
  | { documentIds: readonly string[]; fileIds?: readonly string[] }
  | { specIds: readonly string[] | null; projectDocuments: boolean; knowledge?: boolean | undefined }
  | { releaseId: string }

async function documentsOf(tx: OrgTx, projectId: string, what: Leaving): Promise<string[]> {
  if ('documentIds' in what) return [...what.documentIds]
  if ('releaseId' in what) {
    return (await tx.named('specs.restricted.of_release')<{ id: string }>`select document_id as id from spec_release_documents where org_id = ${tx.orgId} and release_id = ${what.releaseId} and document_id is not null`).map((r) => r.id)
  }
  const specs = what.specIds === null ? null : textArray([...what.specIds])
  const own = (
    await tx.named('specs.restricted.of_project')<{ id: string }>`
      select d.id from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and s.deleted_at is null and d.kind <> 'knowledge'
        and case when d.spec_id is null then ${what.projectDocuments} else ${specs === null} or d.spec_id = any(${specs}::uuid[]) end`
  ).map((r) => r.id)
  return what.knowledge ? [...own, ...(await documentsForExport(tx, projectId))] : own
}

/** Refuses until the person said yes to this mark, and records that they did. */
async function requireYes(tx: OrgTx, env: AskEnv, person: Asked, from: { way: RestrictedWay; projectId: string | null; documents: number }, mark: DocumentMark | null, accepted: string | undefined): Promise<void> {
  if (!mark) return
  if (accepted !== mark.mark) throw new ApiError('confirmation_required', 'This rests on restricted sources: the person is asked first.', { details: { reason: RESTRICTED_SOURCES_REASON, way: from.way, sources: mark } satisfies RestrictedQuestion })
  await env.audit.record(
    {
      action: 'specs.restricted.accepted',
      orgId: tx.orgId,
      actor: { type: 'user', id: person.userId },
      target: from.projectId === null ? { type: 'organization', id: tx.orgId } : { type: 'spec_project', id: from.projectId },
      outcome: 'success',
      details: { way: from.way, documents: from.documents, sources: mark.files, limited: mark.limited, labelled: mark.label !== null },
      requestId: person.meta?.requestId ?? null,
      ip: person.meta?.ip ?? null,
      userAgent: person.meta?.userAgent ?? null,
    },
    tx,
  )
}

const isOn = (env: AskEnv, tx: OrgTx, person: Asked): boolean => env.flags.isEnabled(RESTRICTED_FLAG, { orgId: tx.orgId, userId: person.userId })

/** Before documents of a project go to people outside of it. */
export async function askBeforeSending(tx: OrgTx, env: AskEnv, person: Asked, way: RestrictedWay, projectId: string, what: Leaving, accepted: string | undefined): Promise<void> {
  if (!isOn(env, tx, person)) return
  const ids = await documentsOf(tx, projectId, what)
  const fileIds = ('documentIds' in what && what.fileIds) || []
  if (ids.length === 0 && fileIds.length === 0) return
  const mark = await markOfAll(tx, ids, { reach: 'organisation' }, { projectId, fileIds })
  // a guest takes away what they were let read; whoever let them in was asked, and the numbers are not for people from outside
  if (mark && !(await peopleOfOrg(tx)).includes(person.userId)) return
  await requireYes(tx, env, person, { way, projectId, documents: ids.length }, mark, accepted)
}

/** Before everybody of a project (null: of the organisation; or `only` these people) reads what comes from these files themselves: a shared chat, a list of what a file demands. */
export async function askBeforeShowing(tx: OrgTx, env: AskEnv, person: Asked, way: RestrictedWay, projectId: string | null, fileIds: readonly string[], accepted: string | undefined, only: readonly string[] | null = null): Promise<void> {
  if (fileIds.length === 0 || !isOn(env, tx, person)) return
  const people = only ? [...new Set(only)] : await (projectId === null ? peopleOfOrg(tx) : peopleOf(tx, projectId))
  const files = await restrictedAmong(tx, projectId, people, fileIds)
  await requireYes(tx, env, person, { way, projectId, documents: 1 }, files.length === 0 ? null : await markOfFiles(tx, people, files), accepted)
}
