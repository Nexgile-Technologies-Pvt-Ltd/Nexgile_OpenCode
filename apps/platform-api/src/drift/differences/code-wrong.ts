/**
 * QAL-2: "The code is wrong", beside lines that a rule rests on and that a push changed (docs/specs/rule-evidence.md): the other answer to
 * "still right". The rule stays as it is, and what the two say is a difference (DFT-1) like one that a check found: written down unless it is
 * known, and decided at once by whoever pressed it, so that the bug and the test for it are made as for every other (work.ts).
 *
 * Two steps, each in a transaction of its own, because the first may ask the Git host. When the second does not come, the difference waits
 * for an answer, and pressing it again gives that answer.
 */
import { valueLeft } from '@nexgile/spec-model/differences'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor } from '../../specs/activity.ts'
import { documentActionsOf, type SpecsActor } from '../../specs/authz.ts'
import { readerOf, readRows, sourcesFor } from '../../specs/requirement-sources.ts'
import { sourceDifferencesShown } from '../../specs/source-changes/switch.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import { decide } from './decide.ts'
import { recordDifferences, type FoundDifference, type RecordProblem } from './record.ts'
import { actionsOf, RIGHT_FOR } from './rights.ts'
import { placesOf, readDifference } from './store.ts'
import type { DifferenceWorkEnv } from './work.ts'

export interface SourcePlace {
  orgId: string
  documentId: string
  sourceId: string
}

const conflict = (reason: string, message: string, more: object = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const NO_LINES = () => conflict('no_lines', 'There are no new lines to say this of: the code of this source is as it was, or no longer there.')

function refusalOf(problem: RecordProblem): ApiError {
  if (problem === 'agrees_by_now') return conflict('agrees', 'The rule and the code say the same by now. Look at them once more.')
  if (problem === 'too_many_waiting') return conflict('limit', 'Too many differences of this project wait for an answer already. Decide about some of them first.')
  return problem === 'document_not_found' || problem === 'place_not_found' ? new ApiError('not_found') : NO_LINES()
}

export async function codeIsWrong(env: DifferenceWorkEnv, principal: Principal, actor: SpecsChangeActor, scopes: SpecsActor['scopes'], { orgId, documentId, sourceId }: SourcePlace, changedAt: string): Promise<{ projectId: string; projectKey: string; number: number }> {
  if (!env.enabled(orgId)) throw new ApiError('feature_disabled')
  const reader = readerOf(principal)
  const seen = await env.db.withOrg(
    orgId,
    async (tx) => {
      const access = await documentActionsOf(tx, principal, documentId)
      const [row] = access ? await readRows(tx, [sourceId]) : []
      if (!row || row.documentId !== documentId.toLowerCase() || row.removedAt !== null) throw new ApiError('not_found')
      const { actions } = await actionsOf(tx, { userId: reader.userId, source: 'person', scopes }, row.projectId)
      if (!RIGHT_FOR.code_wrong.some((action) => actions.has(action))) throw new ApiError('forbidden')
      const [source] = await sourcesFor(tx, reader, documentId, row.projectId, [row])
      const code = source?.code
      if (row.kind !== 'code' || !sourceDifferencesShown(orgId) || !code || !source.readable || source.state !== 'active') throw NO_LINES()
      const [at] = await tx.named('drift.differences.source_at')<{ projectKey: string; gitRepositoryId: string | null; title: string }>`
        select p.key as "projectKey", (select c.git_repository_id from spec_project_repositories c where c.org_id = p.org_id and c.project_id = p.id and c.id = ${code.repositoryId}::uuid) as "gitRepositoryId", left(coalesce(s.title, d.title), 120) as title
        from spec_projects p join spec_documents d on d.org_id = p.org_id and d.project_id = p.id left join specs s on s.org_id = d.org_id and s.id = d.spec_id where p.org_id = ${orgId} and p.id = ${row.projectId} and d.id = ${documentId}`
      const known = code.difference?.number ?? null
      if (known === null) {
        if (code.now === null || code.changedAt === null || at!.gitRepositoryId === null) throw NO_LINES()
        if (new Date(code.changedAt).getTime() !== new Date(changedAt).getTime()) throw conflict('changed_again', 'A push changed these lines again. Look at them once more.')
      }
      return { projectId: row.projectId, projectKey: at!.projectKey, gitRepositoryId: at!.gitRepositoryId, title: at!.title, known, anchor: row.anchor, rule: source.anchorText, code }
    },
    { userId: reader.userId, name: 'drift.differences.code_wrong.read' },
  )
  const { projectId, projectKey, code, anchor } = seen
  let number = seen.known
  if (number === null) {
    const now = code.now!
    const left = code.text === null ? null : valueLeft(seen.rule, code.text, now.text)
    const found: FoundDifference = {
      question: `Does the code do what ${anchor} of ${seen.title} says?`,
      passages: [{ documentId, anchor, ...(left ? { value: left.rule } : {}) }],
      code: [{ repositoryId: seen.gitRepositoryId!, commit: now.commit, path: now.path, lineFrom: now.lineFrom, code: now.text, ...(left?.code ? { value: left.code } : {}) }],
    }
    const [result] = await recordDifferences(env, orgId, projectId, { by: 'person', key: `source:${sourceId}:${code.changedAt}`, userId: reader.userId }, [found], { ...eventActor(actor), ...(actor.meta ? { meta: actor.meta } : {}) })
    if (!result) throw new ApiError('feature_disabled')
    if (result.is === 'refused') throw refusalOf(result.problem)
    number = result.number
  }
  const which = number
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readDifference(tx, projectId, which)
      if (!row) throw new ApiError('not_found')
      if (row.state === 'code_wrong') return
      const { actions } = await actionsOf(tx, { userId: reader.userId, source: 'person', scopes }, projectId)
      const right = (await placesOf(tx, [row.id])).get(row.id)?.find((p) => p.documentId === documentId.toLowerCase() && p.anchor === anchor)?.position
      try {
        await decide(tx, env, actor, actions, projectId, which, { answer: 'code_wrong', ...(right === undefined ? {} : { right }) })
      } catch (err) {
        // which one it is, so that the page can lead there
        if (err instanceof ApiError && err.code === 'conflict') throw conflict('decided', 'Somebody said something else of this difference. Open it to see what.', { difference: which, projectKey })
        throw err
      }
    },
    { userId: reader.userId, name: 'drift.differences.code_wrong' },
  )
  return { projectId, projectKey, number }
}
