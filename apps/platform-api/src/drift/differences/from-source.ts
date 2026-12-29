/**
 * QAL-2: a person looked at the lines of code that a source of a text names, as they are now, and they do not do what the text says. "Still
 * right" would make them its proof, so they are written down as a difference, as a check would (record.ts): there somebody says which side
 * is right, and what has to change is a bug or a suggestion. When the check found it already, that one is answered.
 */
import type { OrgTx } from '@nexgile/db'
import type { DifferenceFromSource, DifferenceFromSourceBody } from '@nexgile/platform-client'
import { changedAgainst } from '@nexgile/spec-model/differences'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import type { z } from 'zod'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor } from '../../specs/activity.ts'
import { sourceToJudge } from '../../specs/requirement-sources.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import { DIFFERENCES_FLAG, type DifferencesEnv } from './env.ts'
import { recordDifferences, type FoundDifference, type RecordProblem } from './record.ts'

const REFUSED: Readonly<Partial<Record<RecordProblem, string>>> = {
  too_many_waiting: 'Too many differences of this project wait for a person already. Decide some of them first.',
  place_not_found: 'The text was changed meanwhile and no longer has this place.',
  document_not_found: 'The text was deleted meanwhile.',
  repository_not_connected: 'The repository of these lines is not connected to this project any more.',
}
const refused = (message: string, reason: string) => new ApiError('conflict', message, { details: { reason } })

/** What the person looked at, as something found. */
async function foundOf(tx: OrgTx, principal: Principal, documentId: string, sourceId: string, body: z.output<typeof DifferenceFromSourceBody>): Promise<{ projectId: string; key: string; found: FoundDifference }> {
  const { projectId, source } = await sourceToJudge(tx, principal, documentId, sourceId)
  const { code } = source
  if (source.kind !== 'code') throw new ApiError('validation_failed', undefined, { details: [{ path: 'params.sourceId', message: 'names no lines of code' }] })
  if (!source.readable || !code) throw new ApiError('forbidden', 'You cannot open these lines.')
  if (body.changedAt === undefined ? source.anchorText !== body.words || code.state === 'changed' : code.changedAt !== null && new Date(code.changedAt).getTime() !== new Date(body.changedAt).getTime()) {
    throw refused('The lines or the text changed again. Look at them once more.', 'changed_again')
  }
  const lines = body.changedAt === undefined ? code : code.now
  if (code.state === 'gone' || !lines?.commit || lines.text === null || source.anchorGone) throw refused('There are no lines to compare the text with.', 'no_lines')
  const [repository] = code.repositoryId === null ? [] : await tx.named('drift.differences.source_repository')<{ id: string }>`
    select git_repository_id as id from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${code.repositoryId}`
  if (!repository) throw refused(REFUSED.repository_not_connected!, 'repository_not_connected')
  const values = body.changedAt === undefined || code.text === null ? null : changedAgainst(source.anchorText, code.text, lines.text)
  const place = source.anchor.startsWith('#') ? source.anchorText : writtenAnchorId(source.anchor).id
  const file = lines.path.split('/').at(-1)!
  return {
    projectId,
    // the same lines are the same finding, whoever says it and however often
    key: `source:${sourceId}:${lines.commit}:${lines.lineFrom}`,
    found: {
      question: values ? `${place} says ${values.text}, and ${file} has ${values.code} since its lines were changed: which of the two is right?` : `${file} does something else than ${place} says: which of the two is right?`,
      passages: [{ documentId, anchor: source.anchor, value: values?.text ?? null }],
      code: [{ repositoryId: repository.id, commit: lines.commit, path: lines.path, lineFrom: lines.lineFrom, code: lines.text, value: values?.code ?? null }],
    },
  }
}

export async function differenceFromSource(env: DifferencesEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, documentId: string, sourceId: string, body: z.output<typeof DifferenceFromSourceBody>): Promise<{ projectId: string; difference: DifferenceFromSource }> {
  if (!env.enabled(orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: DIFFERENCES_FLAG } })
  const { projectId, key, found } = await env.db.withOrg(orgId, (tx) => foundOf(tx, principal, documentId, sourceId, body), { userId: actor.userId, name: 'drift.differences.from_source' })
  const [result] = await recordDifferences(env, orgId, projectId, { by: 'person', key, userId: actor.userId }, [found], { ...eventActor(actor), meta: actor.meta })
  if (!result) throw new ApiError('feature_disabled', undefined, { details: { flag: DIFFERENCES_FLAG } })
  if (result.is === 'refused') throw refused(REFUSED[result.problem] ?? 'These lines and the text could not be written down as a difference.', result.problem)
  return { projectId, difference: { number: result.number, state: result.state, isNew: result.is === 'new' } }
}
