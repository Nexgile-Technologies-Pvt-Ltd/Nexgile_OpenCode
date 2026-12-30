/**
 * Which points of a project ask about the same sentence of a source (docs/specs/open-points.md, The same question twice). One sentence of a
 * handbook can speak against several rules and designs, and each is a point; whoever says that the sentence is out of date has answered all.
 *
 * The same sentence is told by the hashes that a side keeps (`passage_keys`), of the same file, page, ticket or comment: one side has all
 * sentences of the other, because an agent quotes one today and two tomorrow. What a document of the project says, what somebody said, and
 * lines of code are no such sentence. Of a side whose source the reader may not open nothing is told. Reads only.
 */
import type { OrgTx } from '@nexgile/db'
import { ALIKE_POINTS_MAX, openPointKey, sentenceAnswer, type OpenPoint, type OpenPointAlike, type OpenPointSideKind, type SentenceAnswer } from '@nexgile/platform-client'
import { textArray } from '../requirement-sources.ts'
import { rulesOfNow } from '../rule-certainty.ts'
import { uuidArray } from '../work-items/rules.ts'
import { pointRows, sideRowsOf, sourceName, type OpenPointRow, type SideRow } from './store.ts'

const QUOTED: readonly OpenPointSideKind[] = ['knowledge', 'web', 'attachment', 'ticket', 'comment']
/** Of a side without words, such as a picture: only of a comment it says what is meant, the whole comment. */
const WITHOUT_WORDS = new Bun.CryptoHasher('sha256').update('').digest('hex')
const isWithin = (a: readonly string[], b: readonly string[]) => a.length > 0 && a.every((k) => b.includes(k))

/** A side whose sentence is looked for in other points. */
export interface QuotedSide {
  id: string
  kind: OpenPointSideKind
  source: string
  sentences: readonly string[]
}
export const quotedSide = (s: SideRow): QuotedSide => ({ id: s.id, kind: s.kind, source: sourceName(s), sentences: s.sentences })

/** The sides of the project's points that have the sentence of one of these: `mine` is that one. */
export async function sidesLike(tx: OrgTx, projectId: string, sides: readonly QuotedSide[]): Promise<Array<{ mine: string; pointId: string; sideId: string }>> {
  const looked = sides.filter((s) => QUOTED.includes(s.kind) && (s.kind === 'comment' || !s.sentences.includes(WITHOUT_WORDS)))
  const keys = [...new Set(looked.flatMap((s) => s.sentences))]
  if (keys.length === 0) return []
  const rows = await tx.named('specs.open_points.alike')<Pick<SideRow, 'id' | 'pointId' | 'kind' | 'fileId' | 'documentId' | 'url' | 'refId' | 'sentences'>>`
    select s.id, s.point_id as "pointId", s.kind, s.file_id as "fileId", s.document_id as "documentId", s.url, s.ref_id as "refId", s.passage_keys as sentences
    from open_point_sides s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.kind = any(${textArray(QUOTED)}::text[]) and s.passage_keys && ${textArray(keys)}::text[]
    order by s.point_id, s.position`
  return looked.flatMap((mine) =>
    rows.filter((r) => sourceName(r) === mine.source && (isWithin(mine.sentences, r.sentences) || isWithin(r.sentences, mine.sentences))).map((r) => ({ mine: mine.id, pointId: r.pointId, sideId: r.id })),
  )
}

/** What was said of the sentence that the side `sideId` of a decided point has. */
export const saidOf = (point: Pick<OpenPointRow, 'kind' | 'verdict' | 'chosenSide'>, sideId: string, sides: readonly SideRow[]): SentenceAnswer =>
  sentenceAnswer(point.kind === 'behaviour' ? { outcome: point.verdict ?? 'keep' } : { outcome: 'decided', sideId: point.chosenSide }, sideId, sides) as SentenceAnswer

/** Whether a decided point said that the sentence does not hold: what the project says stays, another source is right, or a third thing. */
export const isOutdated = (point: Pick<OpenPointRow, 'kind' | 'verdict' | 'chosenSide'>, sideId: string, sides: readonly SideRow[]): boolean => saidOf(point, sideId, sides) !== 'right'

const waits = (state: OpenPointRow['state']) => state === 'open' || state === 'proposed'
/** Those that wait first, then what was decided, the newest first, then what was dismissed. */
const order = (p: Pick<OpenPointRow, 'state'>) => (waits(p.state) ? 0 : p.state === 'dismissed' ? 2 : 1)
const byOrder = (a: OpenPointRow, b: OpenPointRow) => order(a) - order(b) || (order(a) === 0 ? a.number - b.number : b.decidedAt!.getTime() - a.decidedAt!.getTime() || b.number - a.number)

export interface LikePoint {
  row: OpenPointRow
  /** The side of the point that was asked for that has the sentence, and that of this one. */
  mine: string
  theirs: string
}

/** The other points about a sentence of these sides. */
export async function pointsLike(tx: OrgTx, projectId: string, pointId: string | null, sides: readonly QuotedSide[]): Promise<LikePoint[]> {
  const found = new Map<string, { mine: string; sideId: string }>()
  for (const f of await sidesLike(tx, projectId, sides)) if (f.pointId !== pointId && !found.has(f.pointId)) found.set(f.pointId, f)
  if (found.size === 0) return []
  const rows = await pointRows(tx, tx.fragment`p.id = any(${uuidArray([...found.keys()])}::uuid[])`)
  return rows.toSorted(byOrder).map((row) => ({ row, mine: found.get(row.id)!.mine, theirs: found.get(row.id)!.sideId }))
}

/** Of these sides those with a sentence that a person called out of date at some point, with the newest such decision. */
export async function calledOutdated(tx: OrgTx, projectId: string, sides: readonly QuotedSide[]): Promise<Map<string, { number: number; byName: string | null; at: Date }>> {
  const found = await sidesLike(tx, projectId, sides)
  if (found.length === 0) return new Map()
  const rows = await pointRows(tx, tx.fragment`p.state = 'decided' and p.id = any(${uuidArray([...new Set(found.map((f) => f.pointId))])}::uuid[])`)
  const all = Map.groupBy(await sideRowsOf(tx, rows.map((r) => r.id)), (s) => s.pointId)
  const said = new Map<string, { number: number; byName: string | null; at: Date }>()
  for (const row of rows.toSorted(byOrder)) {
    for (const f of found) if (f.pointId === row.id && !said.has(f.mine) && isOutdated(row, f.sideId, all.get(row.id) ?? [])) said.set(f.mine, { number: row.number, byName: row.decidedByName?.slice(0, 200) ?? null, at: row.decidedAt! })
  }
  return said
}

/** What the one document says that a contradiction sets against the sentence: everybody of the project reads that. */
export const documentAgainst = (sides: readonly SideRow[], theirs: string): SideRow | null => {
  const others = sides.filter((s) => s.id !== theirs)
  return others.length === 1 && others[0]!.kind === 'document' && others[0]!.quote ? others[0]! : null
}

const readable = (point: Pick<OpenPoint, 'sides'>, sides: readonly SideRow[]) => {
  const open = new Set(point.sides.filter((s) => s.readable).map((s) => s.id))
  return sides.filter((s) => open.has(s.id)).map(quotedSide)
}

/** The other points about a sentence of this one that its reader may open. `point`: as they see it. */
export const pointsLikeThis = async (tx: OrgTx, point: Pick<OpenPoint, 'id' | 'projectId' | 'sides'>): Promise<LikePoint[]> =>
  pointsLike(tx, point.projectId, point.id, readable(point, await sideRowsOf(tx, [point.id])))

/** The same as the page of the point shows them. */
export async function alikeOf(tx: OrgTx, point: OpenPoint): Promise<OpenPointAlike[]> {
  const like = (await pointsLikeThis(tx, point)).slice(0, ALIKE_POINTS_MAX)
  if (like.length === 0) return []
  const sides = Map.groupBy(await sideRowsOf(tx, like.map((l) => l.row.id)), (s) => s.pointId)
  const rules = await rulesOfNow(tx, like.flatMap((l) => (l.row.ruleId ? [l.row.ruleId] : [])))
  return like.map(({ row, mine, theirs }) => {
    const rule = row.ruleId ? rules.get(row.ruleId) : undefined
    return {
      number: row.number,
      key: openPointKey(row.number),
      kind: row.kind,
      state: row.state,
      title: row.title,
      updatedAt: row.updatedAt.toISOString(),
      sideId: mine,
      rule: rule && !rule.gone ? { ref: rule.ref, text: rule.text } : null,
      today: row.kind === 'contradiction' ? (documentAgainst(sides.get(row.id) ?? [], theirs)?.quote ?? null) : null,
      decision: row.state === 'decided' && row.decidedAt ? { says: saidOf(row, theirs, sides.get(row.id) ?? []), text: row.decision, reason: row.reason, byName: row.decidedByName?.slice(0, 200) ?? null, at: row.decidedAt.toISOString() } : null,
    }
  })
}

/** Each point of a list with the numbers of the others about the same sentence, without those that were dismissed. */
export async function withAlike(tx: OrgTx, projectId: string, points: readonly OpenPoint[]): Promise<OpenPoint[]> {
  const rows = Map.groupBy(await sideRowsOf(tx, points.map((p) => p.id)), (s) => s.pointId)
  const pointOf = new Map<string, string>()
  const mine = points.flatMap((p) => readable(p, rows.get(p.id) ?? []).map((side) => (pointOf.set(side.id, p.id), side)))
  const like = await sidesLike(tx, projectId, mine)
  if (like.every((l) => pointOf.get(l.mine) === l.pointId)) return [...points]
  const known = await tx.named('specs.open_points.alike_numbers')<{ id: string; number: number; isDecided: boolean }>`
    select id, number, state = 'decided' as "isDecided" from open_points where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(like.map((l) => l.pointId))])}::uuid[]) and state <> 'dismissed'`
  const numberOf = new Map(known.map((k) => [k.id, k.number]))
  const decided = new Set(known.flatMap((k) => (k.isDecided ? [k.number] : [])))
  const of = Map.groupBy(like, (l) => pointOf.get(l.mine)!)
  return points.map((p) => {
    const numbers = [...new Set((of.get(p.id) ?? []).flatMap((l) => (l.pointId === p.id ? [] : [numberOf.get(l.pointId) ?? []].flat())))].toSorted((a, b) => a - b)
    if (numbers.length === 0) return p
    const alikeDecided = numbers.filter((n) => decided.has(n)).slice(0, ALIKE_POINTS_MAX)
    return { ...p, alike: numbers.slice(0, ALIKE_POINTS_MAX), ...(alikeDecided.length > 0 ? { alikeDecided } : {}) }
  })
}
