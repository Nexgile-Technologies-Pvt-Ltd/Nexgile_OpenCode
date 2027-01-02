/**
 * The answers side by side (SCP-6): the same question, in whichever sets of a project it was asked, with what everybody
 * said about it, whether they agree, and what became of it.
 *
 * - The same question is told by its words, kind, options and unit (`sameQuestionKey`), the same answer by its value
 *   (`answerKey`). Of a person who was asked twice the newest answer counts.
 * - Two texts that differ may still mean the same, so they are never told to contradict each other: `compare` asks a
 *   person. A choice or a number that differs does (`differ`).
 */
import type { OrgTx } from '@nexgile/db'
import { QUESTION_SET_LIMITS, type AnswerVerdict, type AskState, type MergedQuestion, type OpenPointState, type QuestionKind, type QuestionOutcomeKind, type SuggestionStatus } from '@nexgile/platform-client'
import { givenOf } from './answers.ts'
import { comparable, sha256Hex, type Said } from './same.ts'
import { mayAnswer, WHO_KNOWS } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface AnswerRow extends Said {
  key: string
  questionId: string
  kind: QuestionKind
  text: string
  options: string[]
  unit: string | null
  becomes: string | null
  documentId: string | null
  documentTitle: string | null
  openPointId: string | null
  openPoint: number | null
  setId: string
  setTitle: string
  forRole: string | null
  setOpen: boolean
  sentBy: string | null
  createdBy: string | null
  askId: string
  state: AskState
  note: string | null
  who: string | null
  valueKey: string | null
  at: Date | null
  personId: string
  userId: string | null
  personName: string | null
  email: string | null
  outside: boolean
  /** Their answer can still come. */
  waits: boolean
}

export interface OutcomeRow {
  id: string
  key: string
  kind: QuestionOutcomeKind
  answersKey: string
  at: Date
  byId: string | null
  byName: string | null
  note: string | null
  openPointId: string | null
  openPoint: number | null
  openPointState: OpenPointState | null
  suggestionId: string | null
  suggestionStatus: SuggestionStatus | null
  documentId: string | null
}

export interface Merged {
  key: string
  rows: AnswerRow[]
  /** The answers that count, one for a person. */
  given: AnswerRow[]
  verdict: AnswerVerdict
  answersKey: string
  outcome: OutcomeRow | null
}

/** Which questions: those of a set, or these; else those of the project. */
export interface WhichQuestions {
  setId?: string | undefined
  keys?: readonly string[] | undefined
}

const personKey = (r: Pick<AnswerRow, 'userId' | 'personId'>) => r.userId ?? r.personId

/** The newest answer of each person, the older one of somebody who was asked twice left out. */
export function countingAnswers<T extends Pick<AnswerRow, 'userId' | 'personId' | 'state' | 'at'>>(rows: readonly T[]): T[] {
  const newest = new Map<string, T>()
  for (const r of rows) {
    if (r.state !== 'answered') continue
    const before = newest.get(personKey(r))
    if (!before || r.at!.getTime() > before.at!.getTime()) newest.set(personKey(r), r)
  }
  return rows.filter((r) => newest.get(personKey(r)) === r)
}

export function verdictOf(rows: ReadonlyArray<Pick<AnswerRow, 'userId' | 'personId' | 'state' | 'at' | 'valueKey' | 'kind' | 'waits'>>): AnswerVerdict {
  if (rows.some((r) => r.waits)) return 'waiting'
  const said = new Set(countingAnswers(rows).map((r) => r.valueKey))
  if (said.size === 0) return 'nobody'
  if (said.size === 1) return 'same'
  return comparable(rows[0]!.kind) ? 'differ' : 'compare'
}

/** Stands for what everybody said, whoever is still asked. */
export const answersKeyOf = (rows: ReadonlyArray<Pick<AnswerRow, 'askId' | 'state' | 'valueKey'>>): string =>
  sha256Hex(JSON.stringify(rows.filter((r) => r.state !== 'waiting').map((r) => [r.askId, r.state, r.valueKey]).sort((a, b) => (a[0]! < b[0]! ? -1 : 1))))

export async function readMerged(tx: OrgTx, projectId: string, which: WhichQuestions, now: Date, limit: number = QUESTION_SET_LIMITS.answersListed): Promise<{ items: Merged[]; more: boolean }> {
  const setId = which.setId ?? null
  const some = which.keys !== undefined
  const keys = await tx.named('specs.question_answers.keys')<{ key: string }>`
    select q.same_key as key from question_set_questions q join question_sets s on s.org_id = q.org_id and s.id = q.set_id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.sent_at is not null
      and (${setId}::uuid is null or q.same_key in (select x.same_key from question_set_questions x where x.org_id = ${tx.orgId} and x.set_id = ${setId}::uuid))
      and (${!some}::boolean or q.same_key = any(array(select value from jsonb_array_elements_text((${{ v: which.keys ?? [] }}::jsonb) -> 'v'))))
    group by q.same_key order by max(s.sent_at) desc, max(s.id::text) desc, min(q.position), q.same_key limit ${limit + 1}`
  const listed = keys.slice(0, limit).map((k) => k.key)
  if (listed.length === 0) return { items: [], more: false }
  const rows = await tx.named('specs.question_answers.rows')<AnswerRow>`
    select q.same_key as key, q.id as "questionId", q.kind, q.body as text, to_jsonb(q.options) as options, q.unit, q.becomes, d.id as "documentId", d.title as "documentTitle", o.id as "openPointId", o.number as "openPoint",
      s.id as "setId", s.title as "setTitle", s.for_role as "forRole", s.state = 'open' as "setOpen", s.sent_by as "sentBy", s.created_by as "createdBy",
      a.id as "askId", a.state, to_jsonb(a.chosen) as chosen, a.other, a.number::float8 as number, a.words, a.note, ${WHO_KNOWS(tx)} as who, a.value_key as "valueKey", a.answered_at as at,
      p.id as "personId", p.user_id as "userId", left(u.display_name, 200) as "personName", case when p.outside then coalesce(p.email::text, u.primary_email::text) end as email, p.outside,
      (a.state = 'waiting' and s.state = 'open' and ${mayAnswer(tx, now)}) as waits
    from question_set_questions q join question_sets s on s.org_id = q.org_id and s.id = q.set_id and s.project_id = ${projectId} and s.sent_at is not null
      join question_asks a on a.org_id = q.org_id and a.question_id = q.id join question_set_people p on p.org_id = a.org_id and p.id = a.person_id left join users u on u.id = p.user_id
      left join spec_documents d on d.org_id = q.org_id and d.id = q.document_id and d.deleted_at is null left join open_points o on o.org_id = q.org_id and o.id = q.open_point_id
    where q.org_id = ${tx.orgId} and q.same_key = any(array(select value from jsonb_array_elements_text((${{ v: listed }}::jsonb) -> 'v')))
      and (p.ended_at is null or a.state <> 'waiting')
    order by s.sent_at desc, s.id desc, q.position, p.created_at, p.id`
  const outcomes = await tx.named('specs.question_answers.outcomes')<OutcomeRow>`
    select distinct on (t.same_key) t.id, t.same_key as key, t.kind, t.answers_key as "answersKey", t.created_at as at, t.created_by as "byId", (select left(u.display_name, 200) from users u where u.id = t.created_by) as "byName", t.note,
      o.id as "openPointId", o.number as "openPoint", o.state as "openPointState", g.id as "suggestionId", g.status as "suggestionStatus", t.document_id as "documentId"
    from question_outcomes t left join open_points o on o.org_id = t.org_id and o.id = t.open_point_id left join spec_suggestions g on g.org_id = t.org_id and g.id = t.suggestion_id
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.same_key = any(array(select value from jsonb_array_elements_text((${{ v: listed }}::jsonb) -> 'v'))) order by t.same_key, t.created_at desc, t.id desc`
  const byKey = new Map<string, AnswerRow[]>()
  for (const r of rows) byKey.set(r.key, [...(byKey.get(r.key) ?? []), r])
  const outcomeOf = new Map(outcomes.map((o) => [o.key, o]))
  return {
    items: listed.flatMap((key) => {
      const own = byKey.get(key)
      // everybody who was asked was taken out before they said anything
      if (!own) return []
      return [{ key, rows: own, given: countingAnswers(own), verdict: verdictOf(own), answersKey: answersKeyOf(own), outcome: outcomeOf.get(key) ?? null }]
    }),
    more: keys.length > limit,
  }
}

/** A suggestion that was never written, or is gone, settles nothing. */
const holds = (o: OutcomeRow): boolean => (o.kind === 'requirement' ? o.suggestionStatus !== null && o.suggestionStatus !== 'withdrawn' && o.suggestionStatus !== 'outdated' : o.kind === 'open_point' ? o.openPointId !== null : true)

/** Whether a person has to look at the answers now. */
export const toSettle = (m: Pick<Merged, 'verdict' | 'outcome' | 'answersKey'>): boolean => m.verdict !== 'waiting' && (m.outcome === null || !holds(m.outcome) || m.outcome.answersKey !== m.answersKey)

export function mergedJson(m: Merged): MergedQuestion {
  const first = m.rows[0]!
  const groups = new Map<string, number>()
  for (const r of m.given) if (!groups.has(r.valueKey!)) groups.set(r.valueKey!, groups.size + 1)
  const counts = new Set(m.given.map((r) => r.askId))
  const document = m.rows.find((r) => r.documentId !== null)
  const sets = new Map(m.rows.map((r) => [r.setId, { id: r.setId, title: r.setTitle, open: r.setOpen }]))
  const o = m.outcome
  return {
    key: m.key,
    kind: first.kind,
    text: first.text,
    options: first.options,
    unit: first.unit,
    becomes: m.rows.find((r) => r.becomes !== null)?.becomes ?? null,
    document: document ? { id: document.documentId!, title: document.documentTitle ?? '' } : null,
    openPoint: m.rows.find((r) => r.openPoint !== null)?.openPoint ?? null,
    sets: [...sets.values()],
    answers: m.rows.map((r) => ({
      askId: r.askId,
      setId: r.setId,
      personName: r.personName,
      email: r.email,
      outside: r.outside,
      role: r.forRole,
      state: r.state,
      given: givenOf(r),
      group: counts.has(r.askId) ? groups.get(r.valueKey!)! : null,
      note: r.note,
      who: r.who,
      at: r.at?.toISOString() ?? null,
    })),
    verdict: m.verdict,
    answersKey: m.answersKey,
    outcome: o
      ? {
          kind: o.kind,
          at: o.at.toISOString(),
          byName: o.byName,
          note: o.note,
          openPoint: o.openPoint !== null ? { number: o.openPoint, state: o.openPointState! } : null,
          suggestion: o.suggestionId !== null && o.documentId !== null ? { id: o.suggestionId, status: o.suggestionStatus!, documentId: o.documentId } : null,
          changedSince: o.answersKey !== m.answersKey,
        }
      : null,
    toSettle: toSettle(m),
  }
}

/** The requirements documents of the project that a requirement can be suggested in. */
export const requirementDocuments = (tx: OrgTx, projectId: string) => tx.named('specs.question_answers.documents')<{ id: string; title: string; specSlug: string | null }>`
  select d.id, case when s.title is null or s.title = d.title then d.title else left(s.title || ': ' || d.title, 4000) end as title, s.slug as "specSlug" from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'requirements' and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null) order by s.updated_at desc nulls last, ${nameOrder(tx, tx.fragment`d.title`)}, d.id limit 1000`
