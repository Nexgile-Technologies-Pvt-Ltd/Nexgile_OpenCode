/**
 * Answering (SCP-6): whoever is asked reads the introduction and their own questions, and answers one after the other.
 * Nothing else of the project is in what they get, neither its name nor who else is asked.
 *
 * A member of the organisation needs no role on the project for it; being asked is enough. Somebody outside needs an
 * access to these questions that is good at the moment. Each answer is kept at once, so a person can stop and go on
 * later, and can be changed until the set is closed. While the project can only be read (RPL-9) nobody answers: the
 * questions are read as before, and wait again once its system is switched on.
 *
 * "Somebody else knows this" gives the question to a member at once, who is then asked it in the same set; somebody
 * outside the organisation says it in words, for they are shown no names of it.
 */
import type { OrgTx } from '@nexgile/db'
import { QUESTION_SET_LIMITS, type AnswerQuestionBody, type AskState, type GuestQuestionSetList, type MyQuestion, type MyQuestionSet, type QuestionKind, type QuestionSetState } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { readOnlyRow, refuseReadOnly } from '../authz.ts'
import { dayOf } from '../guests/store.ts'
import type { SpecsChangeActor } from '../store.ts'
import { recordSet, type QuestionSetsEnv } from './env.ts'
import { answerKey, saidOf, type Said } from './same.ts'
import { addToSet, conflict, noteWhenDone } from './sets.ts'
import { lockSet, WHO_KNOWS } from './store.ts'

const L = QUESTION_SET_LIMITS

/** Who asks for their questions. */
export interface Asked {
  userId: string
  /** They are a guest of the organisation, not a member. */
  guest: boolean
}

/** The person `p` of a set `s` that was sent is this one, and may read their questions now. */
const isMine = (tx: OrgTx, who: Asked, now: Date) => tx.fragment`p.user_id = ${who.userId} and p.ended_at is null and s.sent_at is not null and (${!who.guest}::boolean or (s.state = 'open' and exists (
  select 1 from org_guest_grants gr join org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id and g.user_id = p.user_id and g.ended_at is null
  where gr.org_id = p.org_id and gr.question_person_id = p.id and gr.ended_at is null and gr.ends_at > ${now})))`

interface AskRow extends Said {
  askId: string
  kind: QuestionKind
  text: string
  help: string | null
  options: string[]
  unit: string | null
  state: AskState
  note: string | null
  /** Who would know: in their words, or the name of the member they chose (`toUser`). */
  who: string | null
  toUser: string | null
}

const ASK = (tx: OrgTx) => tx.fragment`a.id as "askId", q.kind, q.body as text, q.help, to_jsonb(q.options) as options, q.unit, a.state, to_jsonb(a.chosen) as chosen, a.other, a.number::float8 as number, a.words, a.note, ${WHO_KNOWS(tx)} as who, a.passed_to_user as "toUser"`

export const givenOf = (a: Said & { state: AskState }) => (a.state === 'answered' ? { chosen: a.chosen, other: a.other, number: a.number, words: a.words } : null)
const questionJson = (a: AskRow): MyQuestion => ({ askId: a.askId, kind: a.kind, text: a.text, help: a.help, options: a.options, unit: a.unit, state: a.state, given: givenOf(a), note: a.note, who: a.who })

/** A set as the person who is asked reads it. 404 for somebody who is not. */
export async function mySet(tx: OrgTx, who: Asked, setId: string, now: Date): Promise<MyQuestionSet> {
  const [set] = await tx.named('specs.question_answers.mine')<{ personId: string; title: string; intro: string | null; dueOn: string; state: QuestionSetState; askedByName: string | null; readOnly: boolean }>`
    select p.id as "personId", s.title, s.intro, s.due_on::text as "dueOn", s.state, (select left(u.display_name, 200) from users u where u.id = s.sent_by) as "askedByName",
      ${readOnlyRow(tx, tx.fragment`pr`)} as "readOnly"
    from question_sets s join question_set_people p on p.org_id = s.org_id and p.set_id = s.id join spec_projects pr on pr.org_id = s.org_id and pr.id = s.project_id and pr.archived_at is null
    where s.org_id = ${tx.orgId} and s.id = ${setId} and ${isMine(tx, who, now)}`
  if (!set) throw new ApiError('not_found')
  const items = await tx.named('specs.question_answers.my_questions')<AskRow>`
    select ${ASK(tx)} from question_asks a join question_set_questions q on q.org_id = a.org_id and q.id = a.question_id where a.org_id = ${tx.orgId} and a.person_id = ${set.personId} order by q.position`
  return { id: setId, title: set.title, intro: set.intro, dueOn: set.dueOn, open: isOpen(set, now) && !set.readOnly, ...(set.readOnly ? { readOnly: true as const } : {}), askedByName: set.askedByName, items: items.map(questionJson) }
}

const isOpen = (set: { state: QuestionSetState; dueOn: string | null }, now: Date) => set.state === 'open' && set.dueOn !== null && set.dueOn >= dayOf(now.getTime())

/** The sets that wait for a guest, or that they have answered and can still change. */
export async function setsOfGuest(tx: OrgTx, userId: string, now: Date): Promise<GuestQuestionSetList> {
  const items = await tx.named('specs.question_answers.of_guest')<Omit<GuestQuestionSetList['items'][number], 'readOnly'> & { readOnly: boolean }>`
    select s.id, s.title, s.due_on::text as "dueOn", count(a.id)::int as questions, count(a.id) filter (where a.state <> 'waiting')::int as answered,
      ${readOnlyRow(tx, tx.fragment`pr`)} as "readOnly"
    from question_sets s join question_set_people p on p.org_id = s.org_id and p.set_id = s.id join question_asks a on a.org_id = p.org_id and a.person_id = p.id
      join spec_projects pr on pr.org_id = s.org_id and pr.id = s.project_id and pr.archived_at is null
    where s.org_id = ${tx.orgId} and ${isMine(tx, { userId, guest: true }, now)} group by s.id, s.title, s.due_on, pr.org_id, pr.id order by s.due_on, s.id limit 200`
  return { items: items.map(({ readOnly, ...set }) => ({ ...set, ...(readOnly ? { readOnly } : {}) })) }
}

/** The question in whose answers a contradiction can lie now. */
export interface Answered {
  question: MyQuestion
  projectId: string
  sameKey: string
}

const isSame = (a: AskRow, next: Answer) =>
  a.state === next.state && a.other === next.other && a.number === next.number && a.words === next.words && a.note === next.note && a.toUser === next.toUser && (a.toUser !== null || a.who === next.who) && a.chosen.join() === next.chosen.join()

interface Answer extends Said {
  state: Exclude<AskState, 'waiting'>
  note: string | null
  who: string | null
  toUser: string | null
}

const NOTHING: Said = { chosen: [], other: null, number: null, words: null }

async function readAnswer(tx: OrgTx, ask: AskRow, body: AnswerQuestionBody, guest: boolean): Promise<Answer> {
  const note = body.note ? await enforceText(tx, body.note, L.noteChars) : null
  if (body.answer === 'unknown') return { ...NOTHING, state: 'unknown', note, who: null, toUser: null }
  if (body.answer === 'passed') {
    if (body.to && guest) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.to', message: 'is for members of the organisation' }] })
    return { ...NOTHING, state: 'passed', note, who: body.who ? await enforceText(tx, body.who, L.whoChars) : null, toUser: body.to ?? null }
  }
  const said = saidOf(ask, body)
  return {
    ...said,
    other: said.other === null ? null : await enforceText(tx, said.other, L.otherChars),
    words: said.words === null ? null : await enforceText(tx, said.words, L.wordsChars),
    state: 'answered',
    note,
    who: null,
    toUser: null,
  }
}

/** Keeps the answer of a person to one of their questions. 409 `closed` once nobody answers any more; 403 while the project is read only. */
export async function answerQuestion(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, guest: boolean, askId: string, body: AnswerQuestionBody): Promise<Answered> {
  const now = new Date(env.now())
  const who: Asked = { userId: actor.userId, guest }
  const [found] = await tx.named('specs.question_answers.find')<{ setId: string }>`
    select s.id as "setId" from question_asks a join question_set_people p on p.org_id = a.org_id and p.id = a.person_id join question_sets s on s.org_id = a.org_id and s.id = a.set_id
      join spec_projects pr on pr.org_id = s.org_id and pr.id = s.project_id and pr.archived_at is null
    where a.org_id = ${tx.orgId} and a.id = ${askId} and ${isMine(tx, who, now)}`
  const set = found ? await lockSet(tx, found.setId) : null
  if (!set) throw new ApiError('not_found')
  await refuseReadOnly(tx, set.projectId)
  if (!isOpen(set, now)) throw conflict('closed')
  // read again under the lock: another tab, or whoever took them out of the set
  const [ask] = await tx.named('specs.question_answers.ask')<AskRow & { questionId: string; personId: string; sameKey: string; waiting: number; finished: boolean }>`
    select ${ASK(tx)}, a.question_id as "questionId", a.person_id as "personId", q.same_key as "sameKey", (select count(*)::int from question_asks o where o.org_id = a.org_id and o.person_id = a.person_id and o.state = 'waiting') as waiting,
      p.finished_at is not null as finished
    from question_asks a join question_set_questions q on q.org_id = a.org_id and q.id = a.question_id join question_set_people p on p.org_id = a.org_id and p.id = a.person_id join question_sets s on s.org_id = a.org_id and s.id = a.set_id
    where a.org_id = ${tx.orgId} and a.id = ${askId} and ${isMine(tx, who, now)} for no key update of a, p`
  if (!ask) throw new ApiError('not_found')
  const answer = await readAnswer(tx, ask, body, guest)
  const name = answer.toUser ? await passTo(tx, env, actor, set, ask.questionId, answer.toUser, now) : null
  const done = { question: questionJson({ ...ask, ...answer, who: answer.who ?? name }), projectId: set.projectId, sameKey: ask.sameKey }
  if (isSame(ask, answer)) return done
  await tx.named('specs.question_answers.keep')`
    update question_asks set state = ${answer.state}, chosen = (select coalesce(array_agg(x.v::smallint order by x.n), '{}') from jsonb_array_elements_text((${{ v: answer.chosen }}::jsonb) -> 'v') with ordinality x(v, n)),
      other = ${answer.other}, number = ${answer.number}, words = ${answer.words}, note = ${answer.note}, passed_to = ${answer.who}, passed_to_user = ${answer.toUser}, value_key = ${answer.state === 'answered' ? answerKey(ask.kind, answer) : null}, answered_at = ${now}
    where org_id = ${tx.orgId} and id = ${askId}`
  if (ask.waiting === 1 && ask.state === 'waiting') {
    await tx.named('specs.question_answers.finished')`update question_set_people set finished_at = ${now} where org_id = ${tx.orgId} and id = ${ask.personId}`
    await recordSet(tx, env, actor, set, 'answered', { again: ask.finished })
  } else if (ask.finished && ask.state !== 'waiting') {
    // they were done and change an answer: whoever decides about it has the old one on the screen
    await recordSet(tx, env, actor, set, 'answered', { again: true })
  }
  await noteWhenDone(tx, env, (await lockSet(tx, set.id))!, actor.userId, now)
  return done
}

/** The question goes to a member of the organisation, who is asked it in the same set. Answers their name. */
async function passTo(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, set: Parameters<typeof addToSet>[3], questionId: string, to: string, now: Date): Promise<string | null> {
  const bad = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: 'body.to', message }] })
  if (to === actor.userId) throw bad('must be somebody else')
  const [member] = await tx.named('specs.question_answers.pass_to')<{ name: string | null }>`select left(u.display_name, 200) as name from memberships m join users u on u.id = m.user_id and u.deleted_at is null where m.org_id = ${tx.orgId} and m.user_id = ${to}`
  if (!member) throw bad('must be a member of the organisation')
  await addToSet(tx, env, actor, set, { userId: to, email: null }, { askedBy: set.sentBy, passedBy: actor.userId }, [questionId], now)
  return member.name
}
