/**
 * What becomes of the mistakes that a look has found (EVA-7, docs/agents/improve.md). What a look changes is decided by `takeReport` of
 * `@nexgile/agent-spec/improve` alone, out of numbers. Here are the steps that people and changes add: somebody has seen it, a change for it waits, it is
 * repaired, it does not matter. Each step stands in the history, and what a person wrote there is encrypted.
 */
import { filePath } from '@nexgile/agent-spec/schema'
import { casesOf, type Finding, type GroupsReport, type LookStep, takeReport, type Taken } from '@nexgile/agent-spec/improve'
import { lookedFor } from '@nexgile/agent-spec/signs'
import { forNobody, type OrgTx } from '@nexgile/db'
import {
  STUDIO_OPEN_FINDINGS, type StudioAgentFinding, type StudioFindingEvent, type StudioFindingGive, type StudioFindingKind, type StudioFindingList, type StudioFindingLook, type StudioFindingQuery, type StudioFindingSay,
  type StudioFindingState, type StudioSeverity,
} from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { DecryptForOrg, EncryptForOrg } from '../../notifications/email-data.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { reaches } from '../access/store.ts'
import { knownVersion, openProject, type StudioActor, tokenIdOf } from '../projects/service.ts'
import { person, readFiles } from '../projects/store.ts'
import { namesOf } from '../releases/store.ts'
import { todayOf } from './days.ts'
import * as db from './findings-store.ts'
import { open, seal } from './sealed.ts'
import { STATE_OF_ORDER, takeTurns } from './store.ts'
import { watchOf } from './watches.ts'

export interface FindingsEnv {
  now(): number
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}
/** What of a look somebody should hear of at once (EVA-8): `critical`: one that is critical is new, came back, or became it. `back`: any other one came back. */
export interface FindingNews {
  id: string
  what: 'critical' | 'back'
  isBack: boolean
  agent: string | null
  kind: StudioFindingKind
  severity: StudioSeverity
  cases: number
}
/** `../improve/all/news.ts`, after each look that changed something. It runs in the transaction of the look, so what a look has not changed nobody is told. */
export type TellNews = (tx: OrgTx, place: db.FindingPlace, news: readonly FindingNews[], at: Date) => Promise<void>
/** For whoever takes the answers of Runtimes. */
export interface LookedEnv extends FindingsEnv {
  tellNews: TellNews
}

const missing = () => new ApiError('not_found', 'This project has no such finding.')

// ── a line of the history ────────────────────────────────────────────────────

interface NewEvent extends db.EventDetails {
  what: StudioFindingEvent['what']
  why?: string | undefined
  name?: string | undefined
  branch?: string | undefined
  /** `given`: null for nobody any more. */
  to?: string | null
}
async function tell(env: FindingsEnv, tx: OrgTx, { id: findingId, projectId }: Pick<db.FindingRow, 'id' | 'projectId'>, { what, why, name, branch, to, ...details }: NewEvent, actor: StudioActor | null = null, at = new Date(env.now())): Promise<void> {
  const id = Bun.randomUUIDv7()
  const body: db.EventBody | null = why === undefined && name === undefined && branch === undefined ? null : { ...(why !== undefined && { why }), ...(name !== undefined && { name }), ...(branch !== undefined && { branch }) }
  await db.insertEvent(tx, {
    id, findingId, projectId, at, what, details: { ...details, ...(to === null && { isNobody: true }) }, body: body && (await seal(env, tx, db.EVENT_LABEL, id, body)), by: actor?.userId ?? null, to: to ?? null, tokenId: actor && tokenIdOf(actor),
  })
}

function lineOf(step: LookStep): NewEvent {
  switch (step.what) {
    case 'back':
      return { what: 'back', back: step.because, cases: step.cases, ...(step.version !== null && { release: step.version }) }
    default:
      return step
  }
}

// ── a look changes the findings ──────────────────────────────────────────────

/** The findings of this place, after a look at it. It holds what it changes until the end of the transaction. */
export async function takeLook(env: LookedEnv, tx: OrgTx, place: db.FindingPlace & { timeZone: string }, { groups, joined = [], runs }: GroupsReport): Promise<void> {
  // a Runtime from before this tells groups without a kind and without days, of which nothing can be made
  if (!runs) return
  await takeTurns(tx, place.projectId)
  await db.putRuns(tx, place, runs)
  const there = await Promise.all((await db.holdFindings(tx, place, [...groups.map(({ id }) => id), ...joined.map(({ from }) => from)])).map(async ({ row, days }): Promise<Finding> => ({
    ...row, group: row.groupId, name: await open<string>(env, tx, db.NAME_LABEL, row.id, row.name), first: row.first.toISOString(), last: row.last.toISOString(), days,
  })))
  const all = await db.runsOf(tx, place)
  const releases = await tx.named('studio.findings.releases')<{ release: string; version: number; back: Date | null }>`
    select version as release, max(project_version) as version, case when bool_and(state = 'taken_back') then max(taken_back_at) end as back from studio_releases where org_id = ${tx.orgId} and project_id = ${place.projectId} and state in ('published', 'taken_back') and not for_tests group by version`
  const madeOf = new Map(releases.map(({ release, version }) => [release, version]))
  const takenBack = (version: number): string | null => {
    const those = releases.filter((one) => one.version >= version)
    return those.length === 0 || those.some(({ back }) => back === null) ? null : new Date(Math.max(...those.map(({ back }) => back!.getTime()))).toISOString()
  }
  const at = new Date(env.now())
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: place.timeZone, dateStyle: 'short' }).format(at)
  const taken = takeReport(there, { groups, joined }, {
    today: [day, ...groups.flatMap(({ more }) => more?.days.at(-1)?.day ?? [])].reduce((a, b) => (a > b ? a : b)),
    newId: () => Bun.randomUUIDv7(),
    hasVersion: (release, version) => (madeOf.has(release) ? madeOf.get(release)! >= version : null),
    takenBack,
    runsSince: (agent, from) => all.reduce((sum, one) => (one.agent === agent && one.day >= from ? sum + one.runs : sum), 0),
  })
  for (const { finding, steps, joined: gone } of taken) {
    await db.joinFindings(tx, finding.id, gone)
    await db.putFinding(tx, {
      ...finding, ...place, name: await seal(env, tx, db.NAME_LABEL, finding.id, finding.name), cases: casesOf(finding), at, isBack: steps.some(({ what }) => what === 'back'),
    })
    for (const step of steps) await tell(env, tx, { id: finding.id, projectId: place.projectId }, lineOf(step), null, at)
  }
  if (taken.some(({ isNew }) => isNew)) await db.dropOldest(tx, place.projectId)
  const news = taken.flatMap((one) => newsOf(one) ?? [])
  if (taken.length > 0) await env.tellNews(tx, place, news, at)
}

function newsOf({ finding, steps }: Taken): FindingNews | null {
  const isBack = steps.some(({ what }) => what === 'back')
  const { id, agent, kind, severity } = finding
  const isCritical = severity === 'critical' && steps.some((step) => step.what === 'opened' || step.what === 'back' || (step.what === 'severity' && step.severity === 'critical'))
  return isCritical || isBack ? { id, what: isCritical ? 'critical' : 'back', isBack, agent, kind, severity, cases: casesOf(finding) } : null
}

/** The ones that the Runtime should know, before it looks. */
export async function knownTo(env: FindingsEnv, tx: OrgTx, place: db.FindingPlace, limit: number) {
  return Promise.all((await db.knownFindings(tx, place, limit)).map(async ({ id, groupId, name, cause, kind }) => ({ id: groupId, name: await open<string>(env, tx, db.NAME_LABEL, id, name), cause, kind })))
}

// ── a change for one ─────────────────────────────────────────────────────────

const OPEN: ReadonlySet<StudioFindingState> = new Set(['new', 'back', 'seen'])

/** A change that was tried for this group is over. `proposed`: it has a proposal, and now a person has to say something. */
export async function changeEnded(env: FindingsEnv, tx: OrgTx, place: db.FindingPlace, groupId: string, changeId: string, proposed: { needs: db.Needs | null } | null): Promise<void> {
  const row = await db.holdOfGroup(tx, place, groupId)
  if (!row) return
  if (!proposed) return tell(env, tx, row, { what: 'nothing_helped', changeId })
  if (proposed.needs) {
    await db.putNeeds(tx, row.id, await seal(env, tx, db.NEEDS_LABEL, row.id, proposed.needs))
    return tell(env, tx, row, { what: 'needs', changeId })
  }
  await db.putNeeds(tx, row.id, null)
  if (OPEN.has(row.state)) await db.putState(tx, row.id, { state: 'working' }, new Date(env.now()))
  await tell(env, tx, row, { what: 'proposal', changeId })
}

/** Another branch of the project, with its name. */
export interface OtherBranch {
  id: string
  name: string
}
/**
 * What a person has said to the proposal of a change. With a version, the finding is repaired and watched from now on. With a version of another `branch`, somebody works on it: it is
 * repaired when that branch comes in (`changeArrived`).
 */
export async function changeDecided(env: FindingsEnv, tx: OrgTx, by: StudioActor, place: db.FindingPlace, groupId: string, changeId: string, said: { version: number; branch: OtherBranch | null } | { why: string }): Promise<void> {
  const row = await db.holdOfGroup(tx, place, groupId)
  if (!row) return
  const at = new Date(env.now())
  if ('version' in said && said.branch) {
    if (OPEN.has(row.state)) await db.putState(tx, row.id, { state: 'working' }, at)
    return tell(env, tx, row, { what: 'taken', changeId, version: said.version, branchId: said.branch.id, branch: said.branch.name }, by, at)
  }
  if ('version' in said) {
    await db.putState(tx, row.id, { state: 'repaired', repaired: { at: at.toISOString(), version: said.version, seen: row.versions.map(({ version }) => version) } }, at)
    return tell(env, tx, row, { what: 'taken', changeId, version: said.version }, by, at)
  }
  await db.putNeeds(tx, row.id, null)
  if (row.state === 'working') await db.putState(tx, row.id, { state: 'seen' }, at)
  await tell(env, tx, row, { what: 'refused', changeId, why: said.why }, by, at)
}

/** The branch into which a change was taken over is in the project now, with this version of it. What a person has said of the finding since then stays. */
export async function changeArrived(env: FindingsEnv, tx: OrgTx, by: StudioActor, place: db.FindingPlace, groupId: string, changeId: string, { version, branch }: { version: number; branch: string }): Promise<void> {
  const row = await db.holdOfGroup(tx, place, groupId)
  if (!row) return
  const at = new Date(env.now())
  if (row.state !== 'repaired' && row.state !== 'dismissed') await db.putState(tx, row.id, { state: 'repaired', repaired: { at: at.toISOString(), version, seen: row.versions.map((one) => one.version) } }, at)
  await tell(env, tx, row, { what: 'arrived', changeId, version, branch }, by, at)
}

// ── what a person says ───────────────────────────────────────────────────────

export async function sayOfFinding(env: FindingsEnv & { audit: AuditSink }, tx: OrgTx, actor: StudioActor, projectId: string, findingId: string, { state, why, repairedIn, version }: StudioFindingSay): Promise<StudioAgentFinding> {
  await openProject(tx, projectId)
  if (repairedIn !== undefined) await knownVersion(tx, projectId, repairedIn)
  const row = await db.holdFinding(tx, projectId, findingId)
  if (!row) throw missing()
  const isSame = row.state === state && why === undefined && (row.repaired?.version ?? undefined) === repairedIn
  // two people open it at the same moment, or somebody presses twice
  if (isSame) return findingJson(env, tx, row)
  if (row.version !== version) throw new ApiError('conflict', 'Somebody else has said something to this finding, or a look has changed it. Look at it again.', { details: { reason: 'changed', version: row.version } })
  const at = new Date(env.now())
  await db.putState(tx, row.id, {
    state, ...(state === 'dismissed' && { dismissed: { cases: row.cases, severity: row.severity } }),
    ...(state === 'repaired' && { repaired: { at: at.toISOString(), version: repairedIn ?? null, seen: row.versions.map((one) => one.version) } }),
  }, at)
  await tell(env, tx, row, { what: 'state', state, why, ...(repairedIn !== undefined && { version: repairedIn }) }, actor, at)
  await env.audit.record({ orgId: tx.orgId, actor: actor.audit, action: 'studio.finding.state_set', target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details: { findingId, state, was: row.state } }, tx)
  return findingJson(env, tx, (await db.findFinding(tx, projectId, findingId))!)
}

/** Who looks after it from now on, by when, and what they should know. The one to whom it is given hears of it. */
export async function giveFinding(env: FindingsEnv & { audit: AuditSink; notifier: Pick<Notifier, 'notify'> }, tx: OrgTx, actor: StudioActor, projectId: string, findingId: string, { to, until, note, version, timeZone }: StudioFindingGive): Promise<StudioAgentFinding> {
  const project = await openProject(tx, projectId)
  if (until && until < todayOf(env, timeZone, 'body.timeZone')) throw new ApiError('validation_failed', 'This day is over. Take today, or a later one.', { details: [{ path: 'body.until', message: 'is a day that is over' }] })
  const row = await db.holdFinding(tx, projectId, findingId)
  if (!row) throw missing()
  const [now, day] = [to === undefined ? row.givenTo : to, until === undefined ? row.until : until]
  const [isMoved, isSameDay] = [now !== row.givenTo, day === row.until]
  // pressed twice, or two people had the same idea
  if (!isMoved && isSameDay && note === undefined) return findingJson(env, tx, row)
  if (row.version !== version) throw new ApiError('conflict', 'Somebody else has said something to this finding, or a look has changed it. Look at it again.', { details: { reason: 'changed', version: row.version } })
  if (isMoved && now !== null && !(await seesProject(tx, projectId, now))) {
    throw new ApiError('validation_failed', 'This person does not see the project, so they cannot look after a finding of it.', { details: [{ path: 'body.to', message: 'is nobody who sees this project' }] })
  }
  const at = new Date(env.now())
  await db.putGiven(tx, row.id, { to: now, until: day }, at)
  if (isMoved || !isSameDay) await tell(env, tx, row, { what: 'given', to: now, until: day, why: note }, actor, at)
  else await tell(env, tx, row, { what: 'note', why: note }, actor, at)
  await env.audit.record({
    orgId: tx.orgId, actor: actor.audit, action: 'studio.finding.given', target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details: { findingId, to: now, until: day, hasNote: note !== undefined },
  }, tx)
  if (isMoved && now !== null) {
    await env.notifier.notify(tx, {
      type: 'studio.finding.given', orgId: tx.orgId, recipients: [now], actorId: actor.userId, dedupeKey: `studio:finding:given:${row.id}:${row.version + 1}`,
      payload: {
        projectId, name: project.title.slice(0, 200), findingId: row.id, agent: (db.titleIn(row.agentTitle) ?? row.agent)?.slice(0, 200) ?? null, severity: row.severity, kind: row.kind, until: day,
        actorName: actor.userId === null ? null : ((await namesOf(tx, [actor.userId])).get(actor.userId)?.slice(0, 200) ?? null),
      },
    })
  }
  return findingJson(env, tx, (await db.findFinding(tx, projectId, findingId))!)
}
/** Whether this member of the organisation sees the project. */
async function seesProject(tx: OrgTx, projectId: string, userId: string): Promise<boolean> {
  return (await forNobody(tx, () => tx.named('studio.findings.sees')`
    select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} and (m.ends_at is null or m.ends_at > now()) and ${reaches(tx, projectId, 'look')}`)).length > 0
}

// ── one, and the list ────────────────────────────────────────────────────────

const PARTS = { read: 'reads', action: 'actions', rule: 'rules', object: 'objects' } as const

/** Whoever answers for the entry where something is missing, else for the agent, else whoever made the project. */
async function goesTo(tx: OrgTx, { projectId, agent }: Pick<db.FindingRow, 'projectId' | 'agent'>, at: string | undefined): Promise<NonNullable<StudioAgentFinding['needs']>['goesTo']> {
  const project = await openProject(tx, projectId)
  const [part, id] = (at ?? '').split(':') as [keyof typeof PARTS, string]
  if (id !== undefined && Object.hasOwn(PARTS, part)) {
    const [file] = await readFiles(tx, projectId, project.version, [filePath(PARTS[part], id)])
    // `owner: role:finance-head`, as every entry of the map has it
    const owner = /^owner:[ \t]*["']?(?:role|person):([^\s"'#]{1,100})/m.exec(file?.content ?? '')?.[1]
    if (owner !== undefined) return { role: owner, person: null }
  }
  const [note] = agent === null ? [] : await tx.named('studio.findings.owner')<{ id: string | null; name: string | null; role: string | null }>`
    select n.owner_id as id, u.display_name as name, n.owner_role as role from studio_registry_notes n left join users u on u.id = n.owner_id where n.org_id = ${tx.orgId} and n.project_id = ${project.branchOf ?? projectId} and n.agent = ${agent}`
  if (note?.role || note?.id) return { role: note.role, person: person(note.id, note.name) }
  return { role: null, person: person(project.createdBy, project.createdByName) }
}

async function findingJson(env: Pick<FindingsEnv, 'decryptForOrg'>, tx: OrgTx, row: db.FindingRow): Promise<StudioAgentFinding> {
  const needs = row.needs && (await open<db.Needs>(env, tx, db.NEEDS_LABEL, row.id, row.needs))
  return {
    id: row.id, project: { id: row.projectId, title: row.projectTitle }, runtime: { id: row.runtimeId, name: row.runtimeName }, area: row.area, agent: row.agent, agentTitle: db.titleIn(row.agentTitle),
    name: await open<string>(env, tx, db.NAME_LABEL, row.id, row.name), kind: row.kind, cause: row.cause, severity: row.severity, because: row.because, state: row.state, cases: row.cases,
    // the numbers of the runs can be kept back, or come later than those of the cases
    runs: row.runs >= row.cases ? row.runs : 0, firstAt: row.first.toISOString(), lastAt: row.last.toISOString(),
    needs: needs && { kind: needs.kind, what: needs.what, at: needs.at ?? null, goesTo: await goesTo(tx, row, needs.at) },
    repairedIn: row.repaired?.version ?? null, givenTo: person(row.givenTo, row.givenToName), until: row.until, version: row.version,
    change: row.changeId === null ? null : { id: row.changeId, state: STATE_OF_ORDER[row.changeOrder!], verdict: row.verdict, decision: row.decision, branch: row.branch },
  }
}

const AT_ONCE = 200
/** Whether each of them has this word in its sentence. */
async function withWord(env: Pick<FindingsEnv, 'decryptForOrg'>, tx: OrgTx, rows: readonly db.ListedFinding[], word: string): Promise<db.ListedFinding[]> {
  const wanted = lookedFor(word)
  const found: db.ListedFinding[] = []
  for (let from = 0; from < rows.length; from += AT_ONCE) {
    const some = rows.slice(from, from + AT_ONCE)
    const names = await Promise.all(some.map(({ id, name }) => open<string>(env, tx, db.NAME_LABEL, id, name)))
    found.push(...some.filter((_, at) => lookedFor(names[at]!).includes(wanted)))
  }
  return found
}

export async function findingsPage(env: Pick<FindingsEnv, 'decryptForOrg' | 'now'>, tx: OrgTx, reader: string, { state, limit, timeZone, q, ...query }: StudioFindingQuery): Promise<StudioFindingList> {
  if (query.projectId !== undefined) await openProject(tx, query.projectId)
  const asked = { ...query, reader, today: todayOf(env, timeZone) }
  const wanted: readonly StudioFindingState[] = state ?? STUDIO_OPEN_FINDINGS
  const states = { new: 0, back: 0, seen: 0, working: 0, repaired: 0, dismissed: 0 }
  let next: string[]
  if (q) {
    const all = await withWord(env, tx, await db.namedFindings(tx, asked), q)
    for (const one of all) states[one.state]++
    next = all.filter((one) => one.isBehind && wanted.includes(one.state)).slice(0, limit + 1).map(({ id }) => id)
  } else {
    const listed = await db.listFindings(tx, asked, wanted, limit + 1)
    Object.assign(states, listed.counts)
    next = listed.next
  }
  const page = await db.findFindings(tx, next.slice(0, limit))
  return { findings: await Promise.all(page.map((row) => findingJson(env, tx, row))), total: [...new Set(wanted)].reduce((sum, one) => sum + states[one], 0), states, isMore: next.length > limit }
}

async function eventJson(env: Pick<FindingsEnv, 'decryptForOrg'>, tx: OrgTx, { id, at, what, details, body, by, byName, tokenName, to, toName }: db.EventRow): Promise<StudioFindingEvent> {
  const { isNobody, branchId: _, ...says } = details
  // somebody whose account is gone has no name here any more
  const given = what !== 'given' ? {} : isNobody ? { to: null } : to === null ? {} : { to: person(to, toName) }
  return { id, at: at.toISOString(), what, by: person(by, byName, tokenName), ...says, ...given, ...(body && (await open<db.EventBody>(env, tx, db.EVENT_LABEL, id, body))) }
}

export async function findingLook(env: FindingsEnv, tx: OrgTx, projectId: string, findingId: string): Promise<StudioFindingLook> {
  await openProject(tx, projectId)
  const row = await db.findFinding(tx, projectId, findingId)
  if (!row) throw missing()
  const [runtime] = await tx.named('studio.findings.console')<{ at: string | null }>`select console_address as at from studio_runtimes where org_id = ${tx.orgId} and id = ${row.runtimeId}`
  return {
    finding: await findingJson(env, tx, row), days: (await db.daysOf(tx, [row.id])).get(row.id)!,
    releases: row.versions.map(({ version, cases, last }) => ({ release: version, cases, lastAt: last })),
    examples: row.examples.map(({ run, at, from, version }) => ({ run, at, from, release: version })),
    runsAt: runtime?.at ? `${runtime.at.replace(/\/+$/, '')}/areas/${encodeURIComponent(row.area)}/runs` : null,
    events: await Promise.all((await db.listEvents(tx, row.id)).map((one) => eventJson(env, tx, one))),
    watch: row.agent === null ? null : await watchOf(env, tx, { projectId, runtimeId: row.runtimeId, area: row.area, agent: row.agent }),
  }
}
