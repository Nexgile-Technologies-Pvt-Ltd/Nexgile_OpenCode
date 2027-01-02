/**
 * Writing, sending and closing sets of questions (SCP-6), for people who may edit the project's documents.
 *
 * - A draft, or what an agent proposed, is written anew as a whole; what was sent stays as it was asked, for people
 *   answer it: only its people and its last day change.
 * - Several sets go out in one step, all of them or none. Everybody hears of their own.
 * - Somebody outside the organisation is a guest by the organisation's own rules (`../guests/service.ts`), who may see
 *   their questions until the last day and nothing else. Asking them needs the right to invite guests.
 * - A set is closed by a person, or with the end of its last day (daily.ts); another last day opens it again.
 */
import type { OrgTx } from '@nexgile/db'
import { QUESTION_SET_LIMITS, type AskedInput, type AskPersonBody, type QuestionSet, type QuestionSetBody, type SentQuestionSets, type SendQuestionSetsBody } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { allowedSpecsActions, findLiveProject, type SpecsProjectRef } from '../authz.ts'
import { sendInvitation } from '../guests/notices.ts'
import { endQuestionAccess, inviteGuest, resendInvitation } from '../guests/service.ts'
import { dayOf, endsAtOf } from '../guests/store.ts'
import { limitReached, touchProject, type SpecsChangeActor } from '../store.ts'
import { recordSet, type QuestionSetsEnv } from './env.ts'
import { tellAsked, tellDone, type Waiting } from './notify.ts'
import { sameQuestionKey } from './same.ts'
import { gapsBefore, lockSet, nextUpdate, peopleOfSet, setDetail, type PersonRow, type SetRow } from './store.ts'

const L = QUESTION_SET_LIMITS
const DAY_MS = 86_400_000
type SetInput = z.output<typeof QuestionSetBody>

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })
type Reason = 'already_sent' | 'not_sent' | 'closed' | 'reminded_today' | 'nothing_waits'
const WORDS: Record<Reason, string> = {
  already_sent: 'These questions were sent already: what was asked stays as it is.',
  not_sent: 'These questions were not sent yet.',
  closed: 'These questions are closed.',
  reminded_today: 'This person was reminded today.',
  nothing_waits: 'No question waits for this person.',
}
export const conflict = (reason: Reason) => new ApiError('conflict', WORDS[reason], { details: { reason } })

export async function projectOf(tx: OrgTx, projectId: string): Promise<SpecsProjectRef> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  return project
}

/** 400 for a last day that is over, or more than a year away. */
export function requireDueDay(dueOn: string, now: Date, path = 'dueOn'): void {
  if (dueOn < dayOf(now.getTime())) throw invalid(path, 'is over')
  if (dueOn > dayOf(now.getTime() + L.daysMax * DAY_MS)) throw invalid(path, `must be at most ${L.daysMax} days away`)
}

/** Whether this person may ask people outside the organisation: they are guests, whom the project's Admins invite. */
export async function mayAskOutside(tx: OrgTx, project: SpecsProjectRef, actor: SpecsChangeActor): Promise<boolean> {
  return (await allowedSpecsActions(tx, actor, project)).allowed.includes('members.manage')
}

async function requireOutside(tx: OrgTx, env: QuestionSetsEnv, project: SpecsProjectRef, actor: SpecsChangeActor): Promise<void> {
  if (!env.guestsOn(tx.orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.guests' } })
  if (await mayAskOutside(tx, project, actor)) return
  throw new ApiError('forbidden', 'Asking somebody outside the organisation needs the right to invite guests.', { details: { reason: 'outside' } })
}

// ---- what a set says ----

type Person = { userId: string; email: null } | { userId: null; email: string }

/** Who is asked: an address of a member is that member; 400 for a person who is none. */
async function readPeople(tx: OrgTx, people: readonly AskedInput[]): Promise<Person[]> {
  if (people.length === 0) return []
  const asked = people.map((p, i) => ({ i, id: 'userId' in p ? p.userId : null, email: 'email' in p ? p.email.trim().toLowerCase() : null }))
  const members = await tx.named('specs.question_sets.members')<{ i: number; userId: string }>`
    select x.i, m.user_id as "userId" from jsonb_to_recordset((${{ v: asked }}::jsonb) -> 'v') as x(i int, id uuid, email text)
    join users u on u.id = x.id or (u.deleted_at is null and u.email_verified and lower(u.primary_email::text) = x.email) join memberships m on m.org_id = ${tx.orgId} and m.user_id = u.id`
  const by = new Map(members.map((m) => [m.i, m.userId]))
  const out: Person[] = []
  for (const { i, email } of asked) {
    const userId = by.get(i)
    if (!userId && email === null) throw invalid(`people.${i}`, 'must be a member of the organisation')
    if (userId && out.some((p) => p.userId === userId)) continue
    out.push(userId ? { userId, email: null } : { userId: null, email: email! })
  }
  return out
}

async function writeContent(tx: OrgTx, projectId: string, setId: string, body: SetInput, actor: SpecsChangeActor, now: Date): Promise<{ questions: number; people: number }> {
  const documents = [...new Set(body.questions.flatMap((q) => q.documentId ?? []))]
  const points = [...new Set(body.questions.flatMap((q) => q.openPoint ?? []))]
  const live = new Set(
    (
      await tx.named('specs.question_sets.targets')<{ id: string }>`
        select d.id from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'requirements' and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
          and d.id = any(array(select value::uuid from jsonb_array_elements_text((${{ v: documents }}::jsonb) -> 'v')))`
    ).map((d) => d.id),
  )
  const pointIds = new Map(
    (
      await tx.named('specs.question_sets.points')<{ id: string; number: number }>`
        select id, number from open_points where org_id = ${tx.orgId} and project_id = ${projectId} and number = any(array(select value::int from jsonb_array_elements_text((${{ v: points }}::jsonb) -> 'v')))`
    ).map((p) => [p.number, p.id]),
  )
  for (const [i, q] of body.questions.entries()) {
    if (q.documentId && !live.has(q.documentId)) throw invalid(`questions.${i}.documentId`, 'must be a requirements document of this project')
    if (q.openPoint && !pointIds.has(q.openPoint)) throw invalid(`questions.${i}.openPoint`, 'must be an open point of this project')
    const text = await enforceText(tx, q.text, L.questionChars)
    await tx.named('specs.question_sets.question')`
      insert into question_set_questions (id, org_id, set_id, position, kind, body, help, options, unit, becomes, same_key, document_id, open_point_id)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${setId}, ${i + 1}, ${q.kind}, ${text}, ${q.help ? await enforceText(tx, q.help, L.helpChars) : null},
        (select coalesce(array_agg(x.v order by x.n), '{}') from jsonb_array_elements_text((${{ v: q.options ?? [] }}::jsonb) -> 'v') with ordinality x(v, n)),
        ${q.unit ?? null}, ${q.becomes ?? null}, ${sameQuestionKey({ ...q, text })}, ${q.documentId ?? null}::uuid, ${q.openPoint ? pointIds.get(q.openPoint)! : null}::uuid)`
  }
  const people = await readPeople(tx, body.people)
  for (const p of people) await insertPerson(tx, setId, p, { askedBy: actor.userId, passedBy: null }, now)
  return { questions: body.questions.length, people: people.length }
}

async function insertPerson(tx: OrgTx, setId: string, p: Person, by: { askedBy: string | null; passedBy: string | null }, now: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.question_sets.person')`
    insert into question_set_people (id, org_id, set_id, user_id, email, outside, asked_by, passed_by, created_at)
    values (${id}, ${tx.orgId}, ${setId}, ${p.userId}, ${p.email}, ${p.email !== null}, ${by.askedBy}, ${by.passedBy}, ${now})`
  return id
}

const detail = async (tx: OrgTx, set: Pick<SetRow, 'id' | 'projectId'>, now: Date): Promise<QuestionSet> => (await setDetail(tx, set.projectId, set.id, now))!

async function lockedSet(tx: OrgTx, projectId: string, setId: string): Promise<SetRow> {
  const set = await lockSet(tx, setId, projectId, { guests: true })
  if (!set) throw new ApiError('not_found')
  return set
}

/** 409 `version_conflict` when somebody changed the set since it was read. */
function requireSeen(set: SetRow, updatedAt: string): void {
  if (set.updatedAt.getTime() !== new Date(updatedAt).getTime()) throw new ApiError('version_conflict', 'Somebody else changed these questions since you opened them; nothing was changed.', { details: { setId: set.id, updatedAt: set.updatedAt.toISOString() } })
}

const textsOf = async (tx: OrgTx, body: SetInput) => ({ title: await enforceText(tx, body.title, L.titleChars), intro: body.intro ? await enforceText(tx, body.intro, L.introChars) : null })

/** A new set. What an agent wrote is `proposed`: nobody is asked before a person sends it. */
export async function createSet(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, projectId: string, body: SetInput, state: 'draft' | 'proposed' = 'draft'): Promise<QuestionSet> {
  const now = new Date(env.now())
  const project = await projectOf(tx, projectId)
  if (body.dueOn) requireDueDay(body.dueOn, now)
  await tx.named('specs.question_sets.count_lock')`select pg_advisory_xact_lock(hashtextextended(${`question_sets:${project.id}`}, 0))`
  const [count] = await tx.named('specs.question_sets.count')<{ all: number; proposed: number }>`
    select count(*)::int as "all", count(*) filter (where state = 'proposed')::int as proposed from question_sets where org_id = ${tx.orgId} and project_id = ${projectId}`
  if (count!.all >= L.perProject) throw limitReached(env.specs, 'question_sets', L.perProject)
  if (state === 'proposed' && count!.proposed >= L.proposed) throw limitReached(env.specs, 'question_sets_proposed', L.proposed)
  const id = Bun.randomUUIDv7()
  const texts = await textsOf(tx, body)
  await tx.named('specs.question_sets.insert')`
    insert into question_sets (id, org_id, project_id, state, title, intro, for_role, due_on, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${state}, ${texts.title}, ${texts.intro}, ${body.forRole}, ${body.dueOn}::date, ${actor.userId}, ${now}, ${now})`
  const written = await writeContent(tx, projectId, id, body, actor, now)
  await recordSet(tx, env, actor, { id, projectId }, 'created', written)
  await touchProject(tx, projectId, now)
  return detail(tx, { id, projectId }, now)
}

/** Writes a set anew until it is sent. What an agent proposed is a person's draft from then on. */
export async function saveSet(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, projectId: string, setId: string, body: SetInput & { updatedAt: string }): Promise<QuestionSet> {
  const now = new Date(env.now())
  const set = await lockedSet(tx, projectId, setId)
  if (set.sentAt !== null) throw conflict('already_sent')
  requireSeen(set, body.updatedAt)
  if (body.dueOn && body.dueOn !== set.dueOn) requireDueDay(body.dueOn, now)
  const texts = await textsOf(tx, body)
  await tx.named('specs.question_sets.save')`
    update question_sets set state = 'draft', title = ${texts.title}, intro = ${texts.intro}, for_role = ${body.forRole}, due_on = ${body.dueOn}::date, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${setId}`
  await tx.named('specs.question_sets.clear_questions')`delete from question_set_questions where org_id = ${tx.orgId} and set_id = ${setId}`
  await tx.named('specs.question_sets.clear_people')`delete from question_set_people where org_id = ${tx.orgId} and set_id = ${setId}`
  await writeContent(tx, projectId, setId, body, actor, now)
  return detail(tx, set, now)
}

export async function deleteSet(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, projectId: string, setId: string): Promise<void> {
  const set = await lockedSet(tx, projectId, setId)
  if (set.sentAt !== null) throw conflict('already_sent')
  await tx.named('specs.question_sets.delete')`delete from question_sets where org_id = ${tx.orgId} and id = ${setId}`
  await recordSet(tx, env, actor, set, 'deleted', {})
}

// ---- sending ----

/** Every question of the set, or the named ones, for these people, where they are not asked yet. */
async function ask(tx: OrgTx, setId: string, personIds: readonly string[], now: Date, questionIds?: readonly string[]): Promise<number> {
  const rows = await tx.named('specs.question_sets.ask')`
    insert into question_asks (id, org_id, set_id, question_id, person_id, created_at)
    select gen_random_uuid(), q.org_id, q.set_id, q.id, p.value::uuid, ${now} from question_set_questions q cross join jsonb_array_elements_text((${{ v: personIds }}::jsonb) -> 'v') p
    where q.org_id = ${tx.orgId} and q.set_id = ${setId} and (${questionIds === undefined}::boolean or q.id = any(array(select value::uuid from jsonb_array_elements_text((${{ v: questionIds ?? [] }}::jsonb) -> 'v'))))
    on conflict (org_id, question_id, person_id) do nothing returning id`
  return rows.length
}

/** Lets people outside the organisation answer until the set's last day, and tells everybody that questions wait. */
async function letIn(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, set: SetRow & { dueOn: string }, people: readonly PersonRow[], kind: 'sent' | 'reminder', now: Date): Promise<void> {
  const waiting: Waiting[] = []
  for (const p of people) {
    const count = p.asked - p.answered
    if (!p.outside) {
      if (p.userId) waiting.push({ personId: p.id, userId: p.userId, email: null, count })
      continue
    }
    if (!p.email) continue
    await env.countInvitation(tx)
    const made = await inviteGuest(env.guests, tx, actor, set.projectId, { email: p.email, questionPersonId: p.id, role: 'viewer', endsOn: set.dueOn })
    if (made.result === 'invited') await sendInvitation(env.guests.notices, tx, made)
    else waiting.push({ personId: p.id, userId: made.userId, email: p.email, count })
  }
  await tellAsked(tx, env, set, waiting, kind, actor.userId, now)
}

/** The members among those who were given by an address while the set was a draft. */
async function membersByNow(tx: OrgTx, setId: string): Promise<void> {
  const rows = await tx.named('specs.question_sets.member_by_now')<{ id: string; userId: string }>`
    select p.id, u.id as "userId" from question_set_people p join users u on u.deleted_at is null and u.email_verified and lower(u.primary_email::text) = lower(p.email::text)
    join memberships m on m.org_id = p.org_id and m.user_id = u.id where p.org_id = ${tx.orgId} and p.set_id = ${setId} and p.email is not null`
  for (const r of rows) {
    const [there] = await tx.named('specs.question_sets.there')`select 1 from question_set_people where org_id = ${tx.orgId} and set_id = ${setId} and user_id = ${r.userId}`
    if (there) await tx.named('specs.question_sets.person_twice')`delete from question_set_people where org_id = ${tx.orgId} and id = ${r.id}`
    else await tx.named('specs.question_sets.person_member')`update question_set_people set user_id = ${r.userId}, email = null, outside = false where org_id = ${tx.orgId} and id = ${r.id}`
  }
}

/** Sends sets, all of them or none. 409 `not_ready` names what is missing in which. */
export async function sendSets(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, projectId: string, body: SendQuestionSetsBody): Promise<SentQuestionSets> {
  const now = new Date(env.now())
  const project = await projectOf(tx, projectId)
  if (body.dueOn) requireDueDay(body.dueOn, now)
  const sets: SetRow[] = []
  // one order for everybody who sends
  for (const { id, updatedAt } of [...body.sets].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const set = await lockedSet(tx, projectId, id)
    if (set.sentAt !== null) throw conflict('already_sent')
    requireSeen(set, updatedAt)
    await membersByNow(tx, id)
    sets.push({ ...set, dueOn: set.dueOn ?? body.dueOn ?? null })
  }
  const gaps = await gapsBefore(tx, sets, now)
  const notReady = sets.filter((s) => gaps.get(s.id)!.length > 0).map((s) => ({ id: s.id, gaps: gaps.get(s.id)! }))
  if (notReady.length > 0) throw new ApiError('conflict', 'Something is missing before these questions can be sent.', { details: { reason: 'not_ready', sets: notReady } })
  const out: SentQuestionSets = { sets: sets.length, people: 0, outside: 0 }
  for (const set of sets) {
    const sent = { ...set, state: 'open' as const, dueOn: set.dueOn!, sentAt: now, sentBy: actor.userId }
    await tx.named('specs.question_sets.send')`
      update question_sets set state = 'open', due_on = ${sent.dueOn}::date, sent_by = ${actor.userId}, sent_at = ${now}, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${set.id}`
    const ids = await tx.named('specs.question_sets.person_ids')<{ id: string; outside: boolean }>`select id, outside from question_set_people where org_id = ${tx.orgId} and set_id = ${set.id}`
    if (ids.some((p) => p.outside)) await requireOutside(tx, env, project, actor)
    await ask(tx, set.id, ids.map((p) => p.id), now)
    const people = await peopleOfSet(tx, set.id, now)
    await letIn(tx, env, actor, sent, people, 'sent', now)
    const outside = people.filter((p) => p.outside).length
    await recordSet(tx, env, actor, set, 'sent', { questions: people[0]?.asked ?? 0, people: people.length, outside, due_on: sent.dueOn })
    out.people += people.length
    out.outside += outside
  }
  await touchProject(tx, projectId, now)
  return out
}

// ---- while it is answered ----

/** How many answers are missing from these people. */
const missingOf = (people: readonly PersonRow[]) => people.reduce((sum, p) => sum + p.asked - p.answered, 0)

/** Everybody who can has answered: who sent it hears of it once. */
export async function noteWhenDone(tx: OrgTx, env: QuestionSetsEnv, set: SetRow, actorId: string | null, now: Date): Promise<void> {
  if (set.state !== 'open' || set.toldDoneAt !== null || missingOf((await peopleOfSet(tx, set.id, now)).filter((p) => p.able)) > 0) return
  const [some] = await tx.named('specs.question_sets.any_answer')`select 1 from question_asks where org_id = ${tx.orgId} and set_id = ${set.id} and state <> 'waiting' limit 1`
  if (!some) return
  await tx.named('specs.question_sets.told_done')`update question_sets set told_done_at = ${now} where org_id = ${tx.orgId} and id = ${set.id}`
  await tellDone(tx, env, set, 'answered', 0, actorId, now)
}

/** Closes a set: nobody answers any more, and people outside the organisation no longer see it. */
export async function closeLocked(tx: OrgTx, env: QuestionSetsEnv, set: SetRow, actor: SpecsChangeActor | null, now: Date): Promise<void> {
  // the access of somebody outside may have ended with the last day already
  const missing = missingOf((await peopleOfSet(tx, set.id, now)).filter((p) => p.able || (p.outside && p.endedAt === null)))
  await tx.named('specs.question_sets.close')`
    update question_sets set state = 'closed', closed_by = ${actor?.userId ?? null}, closed_at = ${now}, told_done_at = coalesce(told_done_at, ${now}), ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${set.id}`
  await endQuestionAccess(env, tx, actor, { setId: set.id }, now)
  await recordSet(tx, env, actor, set, 'closed', { early: actor !== null, missing })
  if (set.toldDoneAt === null) await tellDone(tx, env, set, 'closed', missing, actor?.userId ?? null, now)
}

export async function closeSet(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, projectId: string, setId: string): Promise<QuestionSet> {
  const now = new Date(env.now())
  const set = await lockedSet(tx, projectId, setId)
  if (set.sentAt === null) throw conflict('not_sent')
  if (set.state === 'open') {
    await closeLocked(tx, env, set, actor, now)
    await touchProject(tx, projectId, now)
  }
  return detail(tx, set, now)
}

/** Another last day. A closed set is answered again: who was outside gets a link again, unless somebody took their access back. */
export async function changeUntil(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, projectId: string, setId: string, dueOn: string): Promise<QuestionSet> {
  const now = new Date(env.now())
  const project = await projectOf(tx, projectId)
  const set = await lockedSet(tx, projectId, setId)
  if (set.sentAt === null) throw conflict('not_sent')
  requireDueDay(dueOn, now)
  const reopened = set.state === 'closed'
  if (!reopened && set.dueOn === dueOn) return detail(tx, set, now)
  const people = (await peopleOfSet(tx, setId, now)).filter((p) => p.endedAt === null)
  const outside = people.filter((p) => p.outside)
  if (outside.length > 0) await requireOutside(tx, env, project, actor)
  await tx.named('specs.question_sets.until')`
    update question_sets set state = 'open', due_on = ${dueOn}::date, closed_by = null, closed_at = null, told_done_at = case when state = 'closed' then null else told_done_at end, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${setId}`
  // the reminders belong to the last day
  await tx.named('specs.question_sets.remind_anew')`update question_set_people set reminders = 0 where org_id = ${tx.orgId} and set_id = ${setId}`
  await recordSet(tx, env, actor, set, 'until_changed', { due_on: dueOn, reopened })
  if (reopened) await letIn(tx, env, actor, { ...set, dueOn }, people.filter((p) => p.answered < p.asked), 'sent', now)
  else await tx.named('specs.question_sets.access_until')`
    update org_guest_grants gr set ends_at = ${endsAtOf(dueOn)} from question_set_people p where gr.org_id = ${tx.orgId} and gr.ended_at is null and p.org_id = gr.org_id and p.id = gr.question_person_id and p.set_id = ${setId}`
  await touchProject(tx, projectId, now)
  return detail(tx, set, now)
}

/** Asks one more person, or somebody of the set more of its questions. */
export async function askPerson(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, projectId: string, setId: string, body: AskPersonBody): Promise<QuestionSet> {
  const now = new Date(env.now())
  const project = await projectOf(tx, projectId)
  const set = await lockedSet(tx, projectId, setId)
  if (set.sentAt === null) throw conflict('not_sent')
  if (set.state === 'closed') throw conflict('closed')
  const [person] = await readPeople(tx, ['userId' in body ? { userId: body.userId } : { email: body.email }])
  if (person!.email !== null) await requireOutside(tx, env, project, actor)
  if (body.questionIds) {
    // a question of another set would add the person with nothing to answer, and the set would wait for them for good
    const own = new Set((await tx.named('specs.question_sets.question_ids')<{ id: string }>`select id::text as id from question_set_questions where org_id = ${tx.orgId} and set_id = ${setId}`).map((q) => q.id))
    const strange = body.questionIds.findIndex((id) => !own.has(id))
    if (strange >= 0) throw invalid(`questionIds.${strange}`, 'must be a question of this set')
  }
  await addToSet(tx, env, actor, set, person!, { askedBy: actor.userId, passedBy: null }, body.questionIds, now)
  await touchProject(tx, projectId, now)
  return detail(tx, set, now)
}

/** Puts a person into an open set, or back into it, and asks them these questions, or all of it. */
export async function addToSet(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, set: SetRow, person: Person, by: { askedBy: string | null; passedBy: string | null }, questionIds: readonly string[] | undefined, now: Date): Promise<void> {
  const people = await peopleOfSet(tx, set.id, now)
  const there = people.find((p) => (person.userId ? p.userId === person.userId : p.email?.toLowerCase() === person.email))
  if (!there && people.filter((p) => p.endedAt === null).length >= L.people) throw limitReached(env.specs, 'question_set_people', L.people)
  if (there?.endedAt) await tx.named('specs.question_sets.person_again')`update question_set_people set ended_at = null, reminders = 0 where org_id = ${tx.orgId} and id = ${there.id}`
  const id = there?.id ?? (await insertPerson(tx, set.id, person, by, now))
  const added = await ask(tx, set.id, [id], now, questionIds)
  // nothing new to ask of somebody who is asked already
  if (there && there.endedAt === null && added === 0) return
  await tx.named('specs.question_sets.wait_again')`update question_sets set told_done_at = null, ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${set.id}`
  const now2 = (await peopleOfSet(tx, set.id, now)).filter((p) => p.id === id)
  await letIn(tx, env, actor, { ...set, dueOn: set.dueOn! }, now2, 'sent', now)
  if (!there || there.endedAt) await recordSet(tx, env, actor, set, 'people_changed', { added: 1, removed: 0, outside: person.email !== null, passed_on: by.passedBy !== null })
}

/** Asks a person no more. What they answered stays. */
export async function removePerson(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, projectId: string, setId: string, personId: string): Promise<QuestionSet> {
  const now = new Date(env.now())
  const set = await lockedSet(tx, projectId, setId)
  if (set.sentAt === null) throw conflict('not_sent')
  if (set.state === 'closed') throw conflict('closed')
  const person = (await peopleOfSet(tx, setId, now)).find((p) => p.id === personId)
  if (!person) throw new ApiError('not_found')
  if (person.endedAt === null) {
    await endQuestionAccess(env, tx, actor, { setId, personId }, now)
    // nothing they said is lost, and the address of somebody who never came is not kept
    if (person.answered === 0) await tx.named('specs.question_sets.person_delete')`delete from question_set_people where org_id = ${tx.orgId} and id = ${personId}`
    else await tx.named('specs.question_sets.person_end')`update question_set_people set ended_at = ${now} where org_id = ${tx.orgId} and id = ${personId}`
    await tx.named('specs.question_sets.touch')`update question_sets set ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${setId}`
    await recordSet(tx, env, actor, set, 'people_changed', { added: 0, removed: 1, outside: person.outside, passed_on: false })
    await noteWhenDone(tx, env, set, actor.userId, now)
    await touchProject(tx, projectId, now)
  }
  return detail(tx, set, now)
}

/** The open invitation of somebody outside the organisation who has not opened their link. */
async function openInvitation(tx: OrgTx, personId: string): Promise<string | null> {
  const [row] = await tx.named('specs.question_sets.invitation')<{ id: string }>`
    select i.id from org_guest_grants gr join guest_invitations i on i.org_id = gr.org_id and i.id = gr.invitation_id
    where gr.org_id = ${tx.orgId} and gr.question_person_id = ${personId} and gr.guest_id is null and gr.ended_at is null and i.accepted_at is null and i.revoked_at is null order by i.created_at desc limit 1`
  return row?.id ?? null
}

/** Reminds one person of a locked, open set: with a new link while they have not come. */
export async function remindOne(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, set: SetRow, person: PersonRow, now: Date): Promise<void> {
  const invitation = person.invited ? await openInvitation(tx, person.id) : null
  if (invitation !== null) {
    await env.countInvitation(tx)
    await sendInvitation(env.guests.notices, tx, await resendInvitation(env.guests, tx, actor, set.projectId, invitation))
  }
  // the link of an invitation that is gone by now is made anew
  else if (person.invited) await letIn(tx, env, actor, { ...set, dueOn: set.dueOn! }, [person], 'reminder', now)
  else await tellAsked(tx, env, set, person.userId ? [{ personId: person.id, userId: person.userId, email: person.outside ? person.email : null, count: person.asked - person.answered }] : [], 'reminder', actor.userId, now)
  await tx.named('specs.question_sets.reminded')`update question_set_people set reminded_at = ${now} where org_id = ${tx.orgId} and id = ${person.id}`
}

/** Reminds a person of what still waits, once a day at most. */
export async function remindPerson(tx: OrgTx, env: QuestionSetsEnv, actor: SpecsChangeActor, projectId: string, setId: string, personId: string): Promise<QuestionSet> {
  const now = new Date(env.now())
  const project = await projectOf(tx, projectId)
  const set = await lockedSet(tx, projectId, setId)
  if (set.sentAt === null) throw conflict('not_sent')
  if (set.state === 'closed') throw conflict('closed')
  const person = (await peopleOfSet(tx, setId, now)).find((p) => p.id === personId)
  if (!person) throw new ApiError('not_found')
  if (!person.able || person.answered === person.asked) throw conflict('nothing_waits')
  if (person.remindedAt && dayOf(person.remindedAt.getTime()) === dayOf(now.getTime())) throw conflict('reminded_today')
  if (person.outside) await requireOutside(tx, env, project, actor)
  await remindOne(tx, env, actor, set, person, now)
  await recordSet(tx, env, actor, set, 'reminded', { outside: person.outside })
  return detail(tx, set, now)
}
