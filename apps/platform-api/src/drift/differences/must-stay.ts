/**
 * MAP-5: "not a difference, it must stay" (docs/specs/oddities.md#do-not-touch). What the code does looks wrong beside the documents, and
 * a person says that it stays: an oddity at the places of the difference in the code, kept on purpose for the reason of the answer.
 *
 * One that is there for the same words or the same lines is taken instead of a second one. It is kept from now on when nobody had
 * decided it; one that is to be fixed says the opposite of this answer, and is named (409 `open_point_exists`).
 *
 * In the transaction of the answer, which holds the difference's row. The words of the lines are those that the difference has:
 * the Git host is not asked.
 */
import type { OrgTx } from '@nexgile/db'
import type { DecideDifferenceBody } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { oddityThere } from '../../specs/open-points/oddities.ts'
import type { OddityPlace } from '../../specs/open-points/oddity-rows.ts'
import { decidePoint, keepNewOddity, OpenPointExists, requireOpenPoints, rightsOn, type NewPoint, type OpenPointsEnv } from '../../specs/open-points/service.ts'
import { lockProjectPoints, readPoint } from '../../specs/open-points/store.ts'
import type { SourceReader } from '../../specs/requirement-sources.ts'
import { codeRepositories } from '../../specs/rule-evidence/check.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import { placesOf, type DifferenceRow } from './store.ts'

export type MustStay = NonNullable<Extract<z.output<typeof DecideDifferenceBody>, { answer: 'not_a_difference' }>['mustStay']>

/** What writes an oddity for an answer: the open points' own environment, and who answers. */
export interface MustStayEnv {
  points: OpenPointsEnv
  reader: SourceReader
}

/** The places of a difference in the code of repositories that are connected, as those of an oddity. */
async function codeOf(tx: OrgTx, row: DifferenceRow): Promise<OddityPlace[]> {
  const connected = new Map((await codeRepositories(tx, row.projectId)).map((r) => [r.gitRepositoryId, r]))
  return ((await placesOf(tx, [row.id])).get(row.id) ?? []).flatMap((p): OddityPlace[] => {
    const repo = p.kind === 'code' && p.goneAt === null && p.repositoryId ? connected.get(p.repositoryId) : undefined
    return repo && p.path ? [{ repositoryId: repo.id, repository: repo.fullName, path: p.path, lineFrom: p.lineFrom, lineTo: p.lineTo, commit: p.commit, text: p.says }] : []
  })
}

/** Keeps the code of a difference as it is, and answers the id of the oddity that says so. */
export async function keepAsItIs(tx: OrgTx, { points, reader }: MustStayEnv, actor: SpecsChangeActor, row: DifferenceRow, body: MustStay, reason: string): Promise<string> {
  requireOpenPoints(points, tx.orgId, reader.userId)
  const { project, edit } = await rightsOn(tx, reader, row.projectId)
  if (!edit) throw new ApiError('forbidden', 'You need to be an editor of the project to say that it stays.')
  const places = await codeOf(tx, row)
  if (places.length === 0) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.mustStay', message: 'needs code that is still there' }] })
  await lockProjectPoints(tx, row.projectId)
  const there = await oddityThere(tx, row.projectId, body.title, places)
  const known = there && there.state !== 'dismissed' ? await readPoint(tx, row.projectId, there.number, { lock: true }) : null
  if (known?.verdict === 'fix') throw new OpenPointExists(there!, 'oddity')
  if (known) {
    if (known.state !== 'decided') await decidePoint(tx, points, reader, actor, row.projectId, known.number, { outcome: 'keep', reason, reliedOnBy: body.reliedOnBy ?? known.reliedOnBy, dueOn: body.until ?? null, updatedAt: new Date(known.updatedAt).toISOString() })
    return known.id
  }
  const point: NewPoint = { kind: 'oddity', title: body.title, sides: [], reliedOnBy: body.reliedOnBy ?? null, dueOn: body.until ?? null, evenIfThere: true }
  const number = await keepNewOddity(tx, points, reader, actor, project, { body: point, links: [], places }, reason)
  return (await readPoint(tx, row.projectId, number))!.id
}
