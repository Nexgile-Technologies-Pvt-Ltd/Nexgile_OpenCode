/**
 * The rows of question sets (SCP-6): what a set says, whom it asks, and how far they are.
 *
 * A person of a set is a member of the organisation, or somebody outside it who is a guest by the rules of
 * `../guests/`: until they open their link the row has their address, after it their account. Whether somebody can answer
 * is asked of their membership or their access at the moment of the question, never kept.
 */
import type { OrgTx } from '@nexgile/db'
import type { AskedPerson, AskedState, QuestionKind, QuestionSet, QuestionSetGap, QuestionSetState, QuestionSetSummary } from '@nexgile/platform-client'
import { hasAccount } from '../../modules/identity/has-account.ts'
import { lockGuests } from '../guests/service.ts'
import { dayOf } from '../guests/store.ts'

export interface SetRow {
  id: string
  projectId: string
  state: QuestionSetState
  title: string
  intro: string | null
  forRole: string | null
  dueOn: string | null
  createdBy: string | null
  createdByName: string | null
  sentBy: string | null
  sentByName: string | null
  sentAt: Date | null
  closedBy: string | null
  closedAt: Date | null
  toldDoneAt: Date | null
  updatedAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  s.id, s.project_id as "projectId", s.state, s.title, s.intro, s.for_role as "forRole", s.due_on::text as "dueOn", s.created_by as "createdBy", s.sent_by as "sentBy", s.sent_at as "sentAt",
  s.closed_by as "closedBy", s.closed_at as "closedAt", s.told_done_at as "toldDoneAt", s.updated_at as "updatedAt",
  (select left(u.display_name, 200) from users u where u.id = s.created_by) as "createdByName", (select left(u.display_name, 200) from users u where u.id = s.sent_by) as "sentByName"`

/**
 * A set of the project, locked for a change: whoever sends, closes or answers it waits for the others. `guests`: the change can go on to the
 * access of who is outside, so the organisation's guests come first. Whoever changes a guest has them before they come to the person of a set.
 */
export async function lockSet(tx: OrgTx, setId: string, projectId?: string, opts: { guests?: boolean } = {}): Promise<SetRow | null> {
  if (opts.guests) await lockGuests(tx)
  const [row] = await tx.named('specs.question_sets.lock')<SetRow>`
    select ${COLUMNS(tx)} from question_sets s where s.org_id = ${tx.orgId} and s.id = ${setId} and (${projectId ?? null}::uuid is null or s.project_id = ${projectId ?? null}::uuid) for no key update of s`
  return row ?? null
}

/** The next `updated_at`: later than the one before, also within the same millisecond. */
export const nextUpdate = (tx: OrgTx, now: Date) => tx.fragment`updated_at = greatest(${now}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')`

/**
 * Whether the person `p` of a set can still answer it: a member of the organisation, or somebody outside it who has not
 * opened their link yet or whose access is good at `now`.
 */
export const mayAnswer = (tx: OrgTx, now: Date) => tx.fragment`(p.ended_at is null and (p.email is not null
  or exists (select 1 from memberships m where m.org_id = p.org_id and m.user_id = p.user_id and ${hasAccount(tx, tx.fragment`m.user_id`)})
  or exists (select 1 from org_guest_grants gr left join org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id
    where gr.org_id = p.org_id and gr.question_person_id = p.id and gr.ended_at is null and gr.ends_at > ${now} and (g.id is null or (g.user_id = p.user_id and g.ended_at is null)))))`

/** Who would know instead, of an answer `a`: in the words of the person who was asked, or the name of the member they chose. */
export const WHO_KNOWS = (tx: OrgTx) => tx.fragment`coalesce(a.passed_to, (select left(k.display_name, 200) from users k where k.id = a.passed_to_user))`

interface Counts {
  id: string
  questions: number
  people: number
  done: number
  answers: number
  asked: number
  left: boolean
}

/** Of a set that was not sent, everybody would be asked everything. */
async function countsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, Counts>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.question_sets.counts')<Counts>`
    select s.id, (select count(*)::int from question_set_questions q where q.org_id = s.org_id and q.set_id = s.id) as questions,
      count(p.id) filter (where p.ended_at is null or p.answered > 0)::int as people, count(p.id) filter (where p.asked > 0 and p.answered = p.asked)::int as done,
      coalesce(sum(p.answered), 0)::int as answers, coalesce(sum(p.asked) filter (where p.ended_at is null or p.answered > 0), 0)::int as asked,
      coalesce(bool_or(p.email is null and not p.member), false) as left
    from question_sets s left join lateral (
      select p.id, p.ended_at, p.email, exists (select 1 from memberships m where m.org_id = p.org_id and m.user_id = p.user_id) as member, count(a.id)::int as asked, count(a.id) filter (where a.state <> 'waiting')::int as answered
      from question_set_people p left join question_asks a on a.org_id = p.org_id and a.person_id = p.id where p.org_id = s.org_id and p.set_id = s.id group by p.id
    ) p on true
    where s.org_id = ${tx.orgId} and s.id = any(array(select value::uuid from jsonb_array_elements_text((${{ v: ids }}::jsonb) -> 'v'))) group by s.org_id, s.id`
  return new Map(rows.map((r) => [r.id, r]))
}

/** What keeps a set from being sent. `dueOn`: the day it would get. */
export function gapsOf(set: Pick<SetRow, 'dueOn'>, counts: Pick<Counts, 'questions' | 'people' | 'left'>, now: Date): QuestionSetGap[] {
  return [
    ...(counts.questions === 0 ? (['no_questions'] as const) : []),
    ...(counts.people === 0 ? (['no_people'] as const) : []),
    ...(counts.left ? (['person_left'] as const) : []),
    ...(set.dueOn === null ? (['no_date'] as const) : set.dueOn < dayOf(now.getTime()) ? (['date_over'] as const) : []),
  ]
}

const summaryOf = (s: SetRow, counts: Counts, now: Date): QuestionSetSummary => ({
  id: s.id,
  state: s.state,
  title: s.title,
  forRole: s.forRole,
  dueOn: s.dueOn,
  questions: counts.questions,
  people: counts.people,
  done: counts.done,
  answers: counts.answers,
  asked: counts.asked,
  gaps: s.sentAt === null ? gapsOf(s, counts, now) : [],
  createdByName: s.createdByName,
  sentByName: s.sentByName,
  sentAt: s.sentAt?.toISOString() ?? null,
  closed: s.closedAt === null ? null : { at: s.closedAt.toISOString(), early: s.closedBy !== null || dayOf(s.closedAt.getTime()) <= s.dueOn! },
  updatedAt: s.updatedAt.toISOString(),
})

export async function listSets(tx: OrgTx, projectId: string, now: Date, limit: number): Promise<QuestionSetSummary[]> {
  const rows = await tx.named('specs.question_sets.list')<SetRow>`
    select ${COLUMNS(tx)} from question_sets s where s.org_id = ${tx.orgId} and s.project_id = ${projectId}
    order by array_position(array['proposed', 'draft', 'open', 'closed'], s.state), coalesce(s.sent_at, s.created_at) desc, s.id limit ${limit}`
  const counts = await countsOf(tx, rows.map((r) => r.id))
  return rows.map((r) => summaryOf(r, counts.get(r.id)!, now))
}

/** The gaps of these sets, as they are. */
export async function gapsBefore(tx: OrgTx, sets: readonly SetRow[], now: Date): Promise<Map<string, QuestionSetGap[]>> {
  const counts = await countsOf(tx, sets.map((s) => s.id))
  return new Map(sets.map((s) => [s.id, gapsOf(s, counts.get(s.id)!, now)]))
}

export interface QuestionRow {
  id: string
  position: number
  kind: QuestionKind
  text: string
  help: string | null
  options: string[]
  unit: string | null
  becomes: string | null
  sameKey: string
  documentId: string | null
  documentTitle: string | null
  openPointId: string | null
  openPoint: number | null
}

export const questionsOfSet = (tx: OrgTx, setId: string) => tx.named('specs.question_sets.questions')<QuestionRow>`
  select q.id, q.position, q.kind, q.body as text, q.help, to_jsonb(q.options) as options, q.unit, q.becomes, q.same_key as "sameKey", d.id as "documentId", d.title as "documentTitle", o.id as "openPointId", o.number as "openPoint"
  from question_set_questions q left join spec_documents d on d.org_id = q.org_id and d.id = q.document_id and d.deleted_at is null left join open_points o on o.org_id = q.org_id and o.id = q.open_point_id
  where q.org_id = ${tx.orgId} and q.set_id = ${setId} order by q.position`

export interface PersonRow {
  id: string
  userId: string | null
  name: string | null
  email: string | null
  outside: boolean
  /** They can answer now: see `mayAnswer`. */
  able: boolean
  endedAt: Date | null
  /** Outside the organisation, and an access waits for them to open a link. */
  invited: boolean
  asked: number
  answered: number
  passedBy: string | null
  passedByName: string | null
  lastAnswerAt: Date | null
  remindedAt: Date | null
  /** Which of the two reminders before the last day they got. */
  reminders: number
  /** When they were asked last. */
  askedAt: Date
}

export const peopleOfSet = (tx: OrgTx, setId: string, now: Date) => tx.named('specs.question_sets.people')<PersonRow>`
  select p.id, p.user_id as "userId", left(u.display_name, 200) as name, coalesce(p.email::text, case when p.outside then u.primary_email::text end) as email, p.outside, ${mayAnswer(tx, now)} as able, p.ended_at as "endedAt",
    (p.email is not null or (p.outside and exists (select 1 from org_guest_grants gr where gr.org_id = p.org_id and gr.question_person_id = p.id and gr.guest_id is null and gr.ended_at is null))) as invited,
    a.asked, a.answered, p.passed_by as "passedBy", (select left(b.display_name, 200) from users b where b.id = p.passed_by) as "passedByName", a.last as "lastAnswerAt", p.reminded_at as "remindedAt", p.reminders, coalesce(a.asked_at, p.created_at) as "askedAt"
  from question_set_people p left join users u on u.id = p.user_id
    join lateral (select count(*)::int as asked, count(*) filter (where a.state <> 'waiting')::int as answered, max(a.answered_at) as last, max(a.created_at) as asked_at from question_asks a where a.org_id = p.org_id and a.person_id = p.id) a on true
  where p.org_id = ${tx.orgId} and p.set_id = ${setId} order by p.created_at, p.id`

export function stateOf(set: Pick<SetRow, 'state'>, p: Pick<PersonRow, 'asked' | 'answered' | 'endedAt' | 'able' | 'invited'>): AskedState {
  if (set.state === 'proposed' || set.state === 'draft') return 'not_asked'
  if (p.asked > 0 && p.answered === p.asked) return 'done'
  if (p.endedAt !== null || (set.state === 'open' && !p.able)) return 'gone'
  if (p.answered > 0) return 'started'
  return p.invited && set.state === 'open' ? 'invited' : 'waiting'
}

const personOf = (set: SetRow, p: PersonRow, questions: number): AskedPerson => ({
  id: p.id,
  userId: p.userId,
  name: p.name,
  email: p.outside ? p.email : null,
  outside: p.outside,
  state: stateOf(set, p),
  questions: set.sentAt === null ? questions : p.asked,
  answered: p.answered,
  passedByName: p.passedByName,
  lastAnswerAt: p.lastAnswerAt?.toISOString() ?? null,
  remindedAt: p.remindedAt?.toISOString() ?? null,
})

/** A set as whoever sends it reads it. */
export async function setDetail(tx: OrgTx, projectId: string, setId: string, now: Date): Promise<QuestionSet | null> {
  const [set] = await tx.named('specs.question_sets.get')<SetRow>`select ${COLUMNS(tx)} from question_sets s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.id = ${setId}`
  if (!set) return null
  const counts = (await countsOf(tx, [setId])).get(setId)!
  const questions = await questionsOfSet(tx, setId)
  const people = await peopleOfSet(tx, setId, now)
  // a member somebody chose was asked at once: only what nobody was asked is left for the sender to do
  const passed = await tx.named('specs.question_sets.passed')<QuestionSet['passed'][number]>`
    select a.question_id as "questionId", a.person_id as "personId", a.passed_to as who, a.note from question_asks a join question_set_questions q on q.org_id = a.org_id and q.id = a.question_id
    where a.org_id = ${tx.orgId} and a.set_id = ${setId} and a.state = 'passed' and a.passed_to_user is null order by q.position, a.answered_at, a.id`
  return {
    ...summaryOf(set, counts, now),
    intro: set.intro,
    items: questions.map((q) => ({
      id: q.id,
      kind: q.kind,
      text: q.text,
      help: q.help,
      options: q.options,
      unit: q.unit,
      becomes: q.becomes,
      document: q.documentId ? { id: q.documentId, title: q.documentTitle ?? '' } : null,
      openPoint: q.openPoint,
    })),
    asks: people.map((p) => personOf(set, p, questions.length)),
    passed: [...passed],
  }
}
