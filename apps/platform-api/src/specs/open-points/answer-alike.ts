/**
 * One answer for several points about the same sentence of a source (alike.ts): the person who decides one of them chose the others in the
 * same dialog, where each says what becomes of it.
 *
 * - What the project says **stays**: a rule stays as it is, and a contradiction follows the document that the sentence speaks against.
 * - The sentence is **right**, or what the person wrote in its place: each rule is to be fixed too, with one bug for all of them, because
 *   it is one mistake of the code.
 * - A **third** answer, or **dismissed**: the same for the others.
 *
 * Each point is decided by `decidePoint`, so its history, its places in documents and whoever took part have what they always have. All or
 * none: one that somebody changed or decided since the person saw it refuses the press (409 `conflict`, `alike_changed`), and so does one
 * about another sentence, or about one that the person may not read.
 */
import type { OrgTx } from '@nexgile/db'
import { answersToo, OPEN_POINT_LIMITS, sentenceAnswer, type AnsweredToo, type DecideOpenPointBody, type OpenPointDetail, type SentenceAnswer } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { SourceReader } from '../requirement-sources.ts'
import { rightRule } from '../rule-checks/correction.ts'
import { rulesOfNow, wordingKey } from '../rule-certainty.ts'
import type { SpecsChangeActor } from '../store.ts'
import { documentAgainst, pointsLikeThis, type LikePoint } from './alike.ts'
import { decidePoint, pointDetail, type OpenPointsEnv } from './service.ts'
import { holdPages, lockProjectPoints, pointsFor, readPoint, sideRowsOf, type OpenPointRow } from './store.ts'

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

const changed = (points: readonly number[]) =>
  new ApiError('conflict', 'Somebody changed or decided some of the other points meanwhile; nothing was decided. Read them, then decide.', { details: { reason: 'alike_changed', points: [...points] } })

/**
 * The points that one press decides, held in one order whoever presses where: two people who decide two of them wait for each other. What comes
 * after can need a new point (a question to an expert), so the lock of the project's numbers is taken here, in its place (`holdPages`).
 */
export async function holdPoints(tx: OrgTx, projectId: string, numbers: readonly number[]): Promise<void> {
  await holdPages(tx, projectId, { points: numbers })
  await lockProjectPoints(tx, projectId)
  await tx.named('specs.open_points.hold')`
    select id from open_points where org_id = ${tx.orgId} and project_id = ${projectId} and number = any(array(select n::int from jsonb_array_elements_text(${[...new Set(numbers)]}::jsonb) n)) order by number for no key update`
}

/** The other points about a sentence of this one that the person may read: to be asked before it is decided. */
export async function likePoint(tx: OrgTx, reader: SourceReader, row: OpenPointRow): Promise<LikePoint[]> {
  return pointsLikeThis(tx, (await pointsFor(tx, reader, row.projectId, [row]))[0]!)
}

/** What the first point came to, as the others get it. */
export interface FirstAnswer {
  /** What it says of the sentence that a side of the first point has. */
  says: (sideId: string) => SentenceAnswer | 'dismissed' | null
  /** What holds, in the person's words or in those of the rule. */
  text: string
  reason: string | null
  bugId: string | null
}

type Who = [tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor]

/** Decides `also` as the first point was decided. `like`: what `likePoint` said before that one was. */
export async function answerAlike([tx, env, reader, actor]: Who, projectId: string, like: readonly LikePoint[], also: AnsweredToo, first: FirstAnswer): Promise<void> {
  const wanted = [...new Map(also.map((a) => [a.number, a])).values()].map((a) => {
    const found = like.find((l) => l.row.number === a.number)
    const says = found && first.says(found.mine)
    const fits = found && says && (found.row.state === 'open' || found.row.state === 'proposed') && found.row.updatedAt.getTime() === new Date(a.updatedAt).getTime() && answersToo(says, { kind: found.row.kind, rule: found.row.ruleId })
    return { a, point: fits ? { ...found, says } : null }
  })
  const missing = wanted.filter((w) => w.point === null).map((w) => w.a.number)
  if (missing.length > 0) throw changed(missing)
  const rules = await rulesOfNow(tx, wanted.flatMap((w) => (w.point?.row.ruleId ? [w.point.row.ruleId] : [])))
  let { bugId } = first
  for (const { a, point } of wanted) {
    const { row, theirs, says } = point!
    const seen = { updatedAt: row.updatedAt.toISOString(), reason: first.reason ?? '' }
    let body: DecideOpenPointBody
    if (says === 'dismissed') body = { outcome: 'dismissed', updatedAt: seen.updatedAt, ...(first.reason ? { reason: first.reason } : {}) }
    else if (row.kind === 'behaviour') {
      // a rule that says already what is right is not to be changed
      const rule = rules.get(row.ruleId!)
      const isRight = says === 'right' && rule !== undefined && wordingKey(rightRule(first.text, rule)) === rule.textKey
      body = { ...(says === 'right' && !isRight ? { outcome: 'fix', right: cut(first.text, OPEN_POINT_LIMITS.decisionChars) } : { outcome: 'keep' }), rule: a.rule, ...seen }
      if (body.outcome === 'fix' && bugId && row.bugId === null) await tx.named('specs.open_points.same_bug')`update open_points set bug_id = ${bugId}::uuid where org_id = ${tx.orgId} and id = ${row.id}`
    } else {
      const document = says === 'stays' ? documentAgainst(await sideRowsOf(tx, [row.id]), theirs) : null
      const decision = cut(document?.quote ?? first.text, OPEN_POINT_LIMITS.decisionChars)
      body = { outcome: 'decided', sideId: document?.id ?? (says === 'right' ? theirs : null), decision, ...seen }
    }
    try {
      const { point: decided } = await decidePoint(tx, env, reader, actor, projectId, row.number, body)
      bugId ??= decided.fix?.bug?.id ?? null
    } catch (err) {
      const reason = err instanceof ApiError && (err.details as { reason?: unknown } | undefined)?.reason
      if (reason === 'reworded' || reason === 'not_in_text') throw changed([row.number])
      throw err
    }
  }
}

/** A person's answer to a point, and with it to those of `also`. */
export async function decidePoints(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, projectId: string, number: number, body: DecideOpenPointBody): Promise<OpenPointDetail> {
  const also = ('also' in body && body.also) || []
  if (also.length === 0) return decidePoint(tx, env, reader, actor, projectId, number, body)
  await holdPoints(tx, projectId, [number, ...also.map((a) => a.number)])
  const before = await readPoint(tx, projectId, number)
  if (!before) throw new ApiError('not_found')
  const like = await likePoint(tx, reader, before)
  const sides = await sideRowsOf(tx, [before.id])
  const { point } = await decidePoint(tx, env, reader, actor, projectId, number, body)
  await answerAlike([tx, env, reader, actor], projectId, like, also, {
    says: (sideId) => sentenceAnswer(body, sideId, sides),
    text: point.decision?.decision ?? '',
    reason: point.decision?.reason ?? null,
    bugId: (await readPoint(tx, projectId, number))!.bugId,
  })
  return pointDetail(tx, reader, (await readPoint(tx, projectId, number))!)
}
