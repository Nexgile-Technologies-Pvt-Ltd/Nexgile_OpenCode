/**
 * Who hears that something waits for a second person, and what became of it (#2215), in the app and by email: a version of a skill, of a decision table
 * or of a judge that is a program, a project for the app store, and cases of real runs that would be tests of a project. Releases, branches and content
 * rules have their own (`releases/notices.ts`, `promotions/notices.ts`, `content-rules/notices.ts`).
 *
 * - **Only whoever can do something about it.** They may approve it, they see it, and they wrote nothing in it. Where nobody is left, nobody is told.
 * - **Once.** Whoever changes the same skill ten times in an afternoon asks once, and forty skills that came in together are one message.
 * - **Never a word of it.** Its title, its number and who wrote it. What is in it, and the reason of a no, stand on its page.
 *
 * Each notice is written in the transaction of its step, so a step that is refused or fails tells nobody.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_PROJECT_RIGHTS } from '@nexgile/platform-client'
import type { NotificationPayload } from '../notifications/catalogue.ts'
import type { Notifier } from '../notifications/notify.ts'
import { runsStudio } from './access/store.ts'
import { uuidList } from './lists.ts'
import { namesOf } from './releases/store.ts'
import { approves, type ApproverAction, approvesIn } from './rights.ts'

export interface TellEnv {
  notifier: Notifier
  now: () => number
}
type Kept = NotificationPayload<'studio.library.waits'>['what']
type Decision = NotificationPayload<'studio.library.decided'>['decision']

const APPROVES = { skill: 'studio.skill.approve', table: 'studio.entry.approve', judge: 'studio.entry.approve', app: 'studio.store.approve' } as const satisfies Record<Kept | 'judge', ApproverAction>
const MAY_RELEASE = STUDIO_PROJECT_RIGHTS.indexOf('release') + 1

/** Its newest version. `last`: the newest one that somebody has decided about. What is written after it and waits is one question, however many versions it takes. */
interface Thing {
  id: string
  name: string
  version: number
  unitId: string | null
  last: number
  /** Everybody who wrote something in it that nobody has approved yet. */
  writers: string[]
}

/** The tables in which the versions of each kind stand. They are alike, and only the names are different. */
function versionsOf(tx: OrgTx, what: 'skill' | 'table' | 'judge') {
  if (what === 'skill') return { things: tx.fragment`(select org_id, id, version, unit_id from studio_texts)`, versions: tx.fragment`(select org_id, text_id as thing, version, state, title, written_by from studio_text_versions)` }
  if (what === 'table') return { things: tx.fragment`(select org_id, id, version, null::uuid as unit_id from studio_decision_tables)`, versions: tx.fragment`(select org_id, table_id as thing, version, state, title, written_by from studio_decision_table_versions)` }
  return { things: tx.fragment`(select org_id, id, version, null::uuid as unit_id from studio_judges)`, versions: tx.fragment`(select org_id, judge_id as thing, version, state, title, written_by from studio_judge_versions)` }
}
/** In the order of `ids`. */
async function thingsOf(tx: OrgTx, what: 'skill' | 'table' | 'judge', ids: readonly string[]): Promise<Thing[]> {
  const { things, versions } = versionsOf(tx, what)
  const rows = await tx.named('studio.second_person.things')<Thing>`
    select t.id::text as id, n.title as name, n.version, t.unit_id::text as "unitId",
      coalesce((select max(d.version) from ${versions} d where d.org_id = t.org_id and d.thing = t.id and d.state <> 'waits'), 0) as last,
      coalesce((select jsonb_agg(distinct w.written_by) from ${versions} w where w.org_id = t.org_id and w.thing = t.id and w.version <= n.version and w.written_by is not null
        and w.version > coalesce((select o.version from ${versions} o where o.org_id = t.org_id and o.thing = t.id and o.version = t.version and o.state = 'open'), 0)), '[]'::jsonb) as writers
    from ${things} t cross join lateral (select v.title, v.version from ${versions} v where v.org_id = t.org_id and v.thing = t.id order by v.version desc limit 1) n
    where t.org_id = ${tx.orgId} and t.id = any(${uuidList(tx, ids)})`
  return ids.flatMap((id) => rows.find((row) => row.id === id) ?? [])
}

/** Everybody who may approve it where it stands, except these. In a unit (ORG-3) those who may approve there, with whoever looks after the whole Studio. */
async function approversOf(tx: OrgTx, what: Kept, unitId: string | null, without: readonly string[]): Promise<string[]> {
  const rows = await tx.named('studio.second_person.approvers')<{ id: string }>`
    select m.user_id::text as id from memberships m where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and ${approves(tx, APPROVES[what])} and m.user_id <> all(${uuidList(tx, without)})
      and (${unitId}::uuid is null or ${runsStudio(tx)} or m.user_id in (select org_unit_reached_by(${tx.orgId}::uuid, ${unitId}::uuid, ${MAY_RELEASE}::smallint)))
    order by m.user_id`
  return rows.map(({ id }) => id)
}

const nameOf = async (tx: OrgTx, userId: string): Promise<string | null> => (await namesOf(tx, [userId])).get(userId) ?? null
const dayOf = (env: TellEnv): string => new Date(env.now()).toISOString().slice(0, 10)
/** One thing by its name, and several by what they are together: another number of them is another message. */
const keyOf = (parts: readonly string[]): string => (parts.length === 1 ? parts[0]! : `${parts.length}:${new Bun.CryptoHasher('sha256').update(parts.join(' ')).digest('hex').slice(0, 32)}`)

export interface ForPeople {
  thing: Pick<Thing, 'id' | 'name' | 'version' | 'last'>
  people: readonly string[]
}
/** One message for each person, about everything of it that is for them. */
function perPerson(all: readonly ForPeople[]): Array<{ people: string[]; things: Array<ForPeople['thing']> }> {
  const mine = new Map<string, Array<ForPeople['thing']>>()
  for (const { thing, people } of all) for (const id of new Set(people)) mine.set(id, [...(mine.get(id) ?? []), thing])
  const same = Map.groupBy(mine, ([, things]) => things.map(({ id }) => id).join(' '))
  return [...same.values()].map((group) => ({ people: group.map(([id]) => id), things: group[0]![1] }))
}

async function tellWaits(env: TellEnv, tx: OrgTx, userId: string, what: Kept, all: readonly ForPeople[]): Promise<void> {
  for (const { people, things } of perPerson(all)) {
    const [first] = things
    await env.notifier.notify(tx, {
      type: 'studio.library.waits', orgId: tx.orgId, recipients: people, actorId: userId,
      dedupeKey: `studio:library:waits:${what}:${keyOf(things.map(({ id, last }) => `${id}:${last}`))}:${dayOf(env)}`,
      payload: { what, id: first!.id, name: first!.name, version: first!.version, more: things.length - 1, actorName: await nameOf(tx, userId) },
    })
  }
}
async function tellDecided(env: TellEnv, tx: OrgTx, userId: string, what: Kept, decision: Decision, all: readonly ForPeople[]): Promise<void> {
  for (const { people, things } of perPerson(all)) {
    const [first] = things
    await env.notifier.notify(tx, {
      type: 'studio.library.decided', orgId: tx.orgId, recipients: people, actorId: userId, dedupeKey: `studio:library:decided:${what}:${keyOf(things.map(({ id, version }) => `${id}:${version}`))}`,
      payload: { what, id: first!.id, name: first!.name, version: first!.version, more: things.length - 1, actorName: await nameOf(tx, userId), decision },
    })
  }
}

// ── skills and decision tables of the library ────────────────────────────────

/** A new version of these waits. All of them came in with one step of this person. */
export async function tellKeptWaits(env: TellEnv, tx: OrgTx, userId: string, what: 'skill' | 'table', ids: readonly string[]): Promise<void> {
  const all: ForPeople[] = []
  for (const thing of await thingsOf(tx, what, ids)) all.push({ thing, people: await approversOf(tx, what, thing.unitId, thing.writers) })
  await tellWaits(env, tx, userId, what, all)
}

/** Whom it concerns when somebody decides. Read before the decision is written: an approved version has nobody any more who wrote in it since the last one. */
export async function writersOf(tx: OrgTx, what: 'skill' | 'table' | 'judge', id: string): Promise<ForPeople> {
  const [thing] = await thingsOf(tx, what, [id])
  return { thing: thing!, people: thing!.writers }
}
export const tellKeptDecided = (env: TellEnv, tx: OrgTx, userId: string, what: 'skill' | 'table', decision: 'approve' | 'refuse', all: readonly ForPeople[]): Promise<void> =>
  tellDecided(env, tx, userId, what, decision === 'approve' ? 'approved' : 'refused', all)

// ── the app store ────────────────────────────────────────────────────────────

interface InStore {
  id: string
  name: string
  number: number
}
/** Of an app whoever put it in may be the one who approves it, so they are not among those who are asked. */
export const tellAppWaits = async (env: TellEnv, tx: OrgTx, userId: string, { id, unitId, name, number }: InStore & { unitId: string | null }): Promise<void> =>
  tellWaits(env, tx, userId, 'app', [{ thing: { id, name, version: number, last: number }, people: await approversOf(tx, 'app', unitId, [userId]) }])
export const tellAppDecided = (env: TellEnv, tx: OrgTx, userId: string, { id, name, number, putInBy }: InStore & { putInBy: string | null }, decision: 'approve' | 'refuse'): Promise<void> =>
  tellDecided(env, tx, userId, 'app', decision === 'approve' ? 'approved' : 'refused', [{ thing: { id, name, version: number, last: number }, people: putInBy === null ? [] : [putInBy] }])

// ── inside a project ─────────────────────────────────────────────────────────

interface InProject {
  projectId: string
  /** Of the project. */
  name: string
}
type Proposed = Pick<NotificationPayload<'studio.proposal.waits'>, 'what' | 'at' | 'title'>

const proposed = async (tx: OrgTx, userId: string, { projectId, name }: InProject, about: Proposed): Promise<NotificationPayload<'studio.proposal.waits'>> =>
  ({ projectId, name, ...about, title: about.title.slice(0, 200).toWellFormed(), actorName: await nameOf(tx, userId) })

/** Those who may decide in the project, except these. */
async function decidersIn(tx: OrgTx, projectId: string, without: readonly string[]): Promise<string[]> {
  const rows = await tx.named('studio.second_person.deciders')<{ id: string }>`
    select m.user_id::text as id from memberships m where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and ${approvesIn(tx, projectId, 'studio.entry.approve')} and m.user_id <> all(${uuidList(tx, without)})
    order by m.user_id`
  return rows.map(({ id }) => id)
}

/** `last`: when somebody decided about the set before, so that the next question after a no is a new one. */
export async function tellSetWaits(env: TellEnv, tx: OrgTx, userId: string, project: InProject, { id, title, last }: { id: string; title: string; last: string | null }): Promise<void> {
  await env.notifier.notify(tx, {
    type: 'studio.proposal.waits', orgId: tx.orgId, recipients: await decidersIn(tx, project.projectId, [userId]), actorId: userId, dedupeKey: `studio:proposal:waits:set:${id}:${last ?? ''}:${dayOf(env)}`,
    payload: await proposed(tx, userId, project, { what: 'set', at: id, title }),
  })
}
/** `at`: the moment in which they proposed it. */
export async function tellSetDecided(env: TellEnv, tx: OrgTx, userId: string, project: InProject, { id, title, by, at }: { id: string; title: string; by: string | null; at: string }, decision: Decision): Promise<void> {
  if (by === null) return
  await env.notifier.notify(tx, {
    type: 'studio.proposal.decided', orgId: tx.orgId, recipients: [by], actorId: userId, dedupeKey: `studio:proposal:decided:set:${id}:${at}`,
    payload: { ...(await proposed(tx, userId, project, { what: 'set', at: id, title })), decision },
  })
}

/** A judge belongs to the library, and is read in a project: in the one out of which it came. Whoever does not see that one cannot try it, and is not told. */
export async function tellJudgeWaits(env: TellEnv, tx: OrgTx, userId: string, project: InProject, { id, name }: { id: string; name: string }): Promise<void> {
  const [judge] = await thingsOf(tx, 'judge', [id])
  await env.notifier.notify(tx, {
    type: 'studio.proposal.waits', orgId: tx.orgId, recipients: await decidersIn(tx, project.projectId, judge!.writers), actorId: userId, dedupeKey: `studio:proposal:waits:judge:${id}:${judge!.last}:${dayOf(env)}`,
    payload: await proposed(tx, userId, project, { what: 'judge', at: name, title: judge!.name }),
  })
}
/** To each writer with the link into a project that they see and that has the judge: the one with this version before the others. */
export async function tellJudgeDecided(env: TellEnv, tx: OrgTx, userId: string, name: string, { thing, people }: ForPeople, decision: 'approve' | 'refuse'): Promise<void> {
  const file = `judges/${name}.yaml`
  for (const writer of people) {
    const [project] = await forNobody(tx, () => tx.named('studio.second_person.judge_in')<InProject>`
      select p.id::text as "projectId", p.title as name from studio_projects p join studio_files f on f.org_id = p.org_id and f.project_id = p.id and f.to_version is null and f.path = ${file}
      where p.org_id = ${tx.orgId} and p.branch_of is null and p.deleted_at is null and not studio_project_shut_to(p.org_id, p.id::text, ${writer}::uuid)
      order by substring(f.content from '(?n)^version:[ \t]*([0-9]{1,5})[ \t]*$') = ${String(thing.version)} desc nulls last, lower(p.title), p.id limit 1`)
    if (!project) continue
    await env.notifier.notify(tx, {
      type: 'studio.proposal.decided', orgId: tx.orgId, recipients: [writer], actorId: userId, dedupeKey: `studio:proposal:decided:judge:${thing.id}:${thing.version}`,
      payload: { ...(await proposed(tx, userId, project, { what: 'judge', at: name, title: thing.name })), decision: decision === 'approve' ? 'approved' : 'refused' },
    })
  }
}
