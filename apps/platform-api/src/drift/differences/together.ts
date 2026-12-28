/**
 * DFT-6: one answer for several differences (docs/specs/drift-checks.md, "Several at once").
 *
 * - The same answer only: **the designs follow the code**, for differences between code and designs, or **items for the code**, for those
 *   between code and any document. What a requirement says is never changed in a group, whoever asks (400), nor are documents that
 *   contradict each other without any code: there somebody has to say of each one which is right.
 * - Each one is locked, in the order of their ids. One that somebody decided, that ended or that changed since the person saw it is left
 *   as it is and named; the others are answered. The same request twice, or from two people, is one answer.
 * - One agent job suggests what all these designs have to say. When none can be started nothing is decided, and the person reads why.
 * - A difference for which the agent then suggested nothing is open again, with the code of why, and so are all of them when the job fails
 *   or is stopped (changes.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { DecideTogetherBody, DecideTogetherResult } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { eventActor } from '../../specs/activity.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import { groupOf, mayTogether } from './overview.ts'
import { changed, recordOf } from './states.ts'
import { lockRows, textArray, waitingOf, type DifferenceRow } from './store.ts'
import type { DifferenceReader } from './view.ts'
import { startChanges, startWork, type DifferenceWorkEnv } from './work.ts'

type Asked = z.output<typeof DecideTogetherBody>
type Left = z.input<typeof DecideTogetherResult>['left'][number]

/** The rows of these numbers, locked in the order of their ids, as every other change of several takes them. */
async function lockNumbers(tx: OrgTx, projectId: string, numbers: readonly number[]): Promise<Map<number, DifferenceRow>> {
  const found = await tx.named('drift.differences.ids_of_numbers')<{ id: string }>`
    select id from drift_differences where org_id = ${tx.orgId} and project_id = ${projectId} and number = any(${textArray(tx, numbers.map(String))}::int[])`
  return new Map([...(await lockRows(tx, found.map((f) => f.id))).values()].map((r) => [r.number, r]))
}

/** Whether one can have this answer together with others. */
const canHave = (row: Pick<DifferenceRow, 'sides'>, answer: Asked['answer']): boolean => (answer === 'text_wrong' ? groupOf(row.sides) === 'designs' : row.sides.includes('code') && row.sides.some((s) => s !== 'code'))

const REFUSED: Readonly<Record<Asked['answer'], string>> = {
  text_wrong: 'can only be decided by itself: what a requirement says is not changed in a group',
  code_wrong: 'has no code that could be wrong',
}

export async function decideTogether(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, reader: Pick<DifferenceReader, 'actions' | 'me' | 'isForParts' | 'isGuest'>, projectId: string, body: Asked): Promise<z.input<typeof DecideTogetherResult>> {
  if (!mayTogether(reader, body.answer)) throw new ApiError('forbidden')
  const rows = await lockNumbers(tx, projectId, body.differences.map((d) => d.number))
  const not = body.differences.flatMap((d, i) => (rows.has(d.number) && !canHave(rows.get(d.number)!, body.answer) ? [{ path: `body.differences.${i}.number`, message: REFUSED[body.answer] }] : []))
  if (not.length > 0) throw new ApiError('validation_failed', undefined, { details: not })

  const waiting = await waitingOf(tx, projectId, [...rows.values()].map((r) => r.id), reader.me)
  const names = await decidersOf(tx, [...rows.values()])
  const done: number[] = []
  const left: Left[] = []
  const open: DifferenceRow[] = []
  let jobId: string | null = null
  for (const { number, version } of body.differences) {
    const row = rows.get(number)
    const leave = (reason: Left['reason'], by: string | null = null) => left.push({ number, reason, by })
    if (!row) leave('not_found')
    else if (row.state === body.answer) {
      done.push(number)
      jobId ??= row.changesJobId
    } else if (row.state === 'gone') leave('gone')
    else if (row.state !== 'open' && row.state !== 'asked') leave('decided', row.decidedBy ? (names.get(row.decidedBy) ?? null) : null)
    else if ((version !== undefined && version !== row.version) || (!row.beforeMerge && !waiting.has(row.id))) leave('changed')
    else {
      open.push(row)
      done.push(number)
    }
  }
  if (open.length === 0) return { done, left, jobId }

  const at = new Date(env.now())
  const who = { ...eventActor(actor), ...(actor.meta ? { meta: actor.meta } : {}) }
  for (const row of open) {
    await tx.named('drift.differences.decide_together')`
      update drift_differences set state = ${body.answer}, decided_by = ${actor.userId}, decided_at = ${at}, decide_reason = null, right_position = null, changes_problem = null, ${changed(tx, at)}
      where org_id = ${tx.orgId} and id = ${row.id}`
    await recordOf(tx, env.events, who, row, 'specs.difference.decided', { was: row.state, answer: body.answer })
  }
  // what a pull request would bring is worked on when it is merged (work.ts)
  const now = open.filter((r) => !r.beforeMerge)
  if (body.answer === 'code_wrong') for (const row of now) await startWork(tx, env, actor, row)
  else if (now.length > 0) jobId = await startChanges(tx, env, actor, now, { together: true })
  return { done, left, jobId }
}

async function decidersOf(tx: OrgTx, rows: readonly DifferenceRow[]): Promise<Map<string, string | null>> {
  const ids = [...new Set(rows.flatMap((r) => r.decidedBy ?? []))]
  if (ids.length === 0) return new Map()
  const people = await tx.named('drift.differences.deciders')<{ id: string; name: string | null }>`select id, left(display_name, 200) as name from users where id = any(${uuidArray(ids)}::uuid[])`
  return new Map(people.map((p) => [p.id, p.name]))
}
