/**
 * An agent gets better from what went wrong in its real work (QUA-5, docs/agents/improve.md): what a person does. `told.ts` is the other side, what a
 * Runtime tells.
 *
 * Studio has no model and no case. A look and a change are orders for a connected Runtime (`../runtimes/orders.ts`), and the settings of the area with the
 * real work say whether it does them. Nothing here changes the project but `takeChange`, which a person presses, and nothing reaches a Runtime from here:
 * the version needs a release, which somebody else approves (STU-8). What people refused stays, and goes with every later order.
 */
import { type ChangedFile, EditsSchema, filesOfEdits, type GroupsOrder, GroupsReportSchema, IMPROVE_LIMITS, LATER_WORDS, type ImproveReport, ImproveReportSchema, type ImproveOrder, type ImproveState, type ProposedEdit, type Way, WENT_WRONG } from '@nexgile/agent-spec/improve'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_IMPROVE_LIMITS as L, STUDIO_PROJECT_LIMITS, type StudioImproveChange, type StudioImproveChangeLook, type StudioImproveChangeNew, type StudioImprove, type StudioImproveDecision, type StudioImprovePlace, type StudioWrongLook, type StudioWrongLookNew,
} from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { DecryptForOrg } from '../../notifications/email-data.ts'
import { type BranchActor, type BranchEnv, holdBranch, holdMain, makeBranch } from '../branches/service.ts'
import { holdProject, knownVersion, openProject, saveVersion, type StudioActor } from '../projects/service.ts'
import { person, readFiles, type ProjectRow } from '../projects/store.ts'
import { runRelease } from '../releases/run.ts'
import { lastReport } from '../releases/store.ts'
import { LINK_OF_FINDINGS, makeOrder, readOrder, stopOrder, type OrderEnv, type OrderFailure } from '../runtimes/orders.ts'
import { runTests } from '../tests/run.ts'
import { changeArrived, changeDecided, knownTo, type OtherBranch } from './findings.ts'
import { findFinding, findingsOfGroups, NAME_LABEL } from './findings-store.ts'
import { open, seal } from './sealed.ts'
import * as db from './store.ts'
import { openState } from './told.ts'

export interface ImproveEnv extends OrderEnv, BranchEnv {
  decryptForOrg: DecryptForOrg
}
type Person = StudioActor & { userId: string }

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

/** Why there is no result, when the Runtime said nothing. */
const WHY: Partial<Record<OrderFailure, string>> = {
  not_taken: 'The Runtime did not take it within 15 minutes. Look whether its program runs and reaches Studio, and start again.',
  lost: 'The program of the Runtime stopped in the middle, again and again. Its log says more.',
  key_taken_back: 'The Runtime was disconnected in the middle.',
}

function record<A extends AuditAction>(env: Pick<ImproveEnv, 'audit'>, tx: OrgTx, by: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...by.meta, details }, tx)
}

/** What the Runtime answered to an order that is over, and why there is no result. */
async function answered(env: ImproveEnv, tx: OrgTx, { id, order, failed }: Pick<db.LookRow, 'id' | 'order' | 'failed'>): Promise<{ result: unknown; message: string | null }> {
  const answer = order === 'done' || order === 'failed' ? ((await readOrder(env.decryptForOrg, tx, id))?.answer ?? null) : null
  return { result: answer && 'result' in answer ? answer.result : null, message: answer && 'message' in answer ? answer.message : (WHY[failed ?? 'lost'] ?? 'The Runtime could not do it.') }
}

// ── the page ─────────────────────────────────────────────────────────────────

async function lookJson(env: ImproveEnv, tx: OrgTx, projectId: string, row: db.LookRow | null): Promise<StudioWrongLook | null> {
  if (!row) return null
  const { result, message } = await answered(env, tx, row)
  const report = GroupsReportSchema.safeParse(result)
  const groups = report.success ? report.data.groups : []
  const findings = groups.length === 0 ? new Map<string, string>() : await findingsOfGroups(tx, { projectId, runtimeId: row.runtimeId, area: row.area }, groups.map(({ id }) => id))
  return {
    ...db.orderJson(row, message), days: row.days, agent: row.agent, isByItself: row.isByItself,
    progress: row.cases === null ? null : { looked: row.looked ?? 0, of: row.cases },
    report: report.success
      ? (({ end, looked, moreGroups, alone, waiting, unreadable }) => ({ end, looked, groups: groups.map(({ more: _, ...group }) => ({ ...group, findingId: findings.get(group.id) ?? null })), ...(moreGroups && { moreGroups }), alone, waiting, unreadable }))(report.data)
      : null,
  }
}

async function changeJson(env: ImproveEnv, tx: OrgTx, row: db.ChangeRow, message: string | null = null): Promise<{ change: StudioImproveChange; about: db.AboutChange }> {
  const about = await open<db.AboutChange>(env, tx, db.ABOUT_LABEL, row.id, row.about)
  const { version, ways, isOwn, isByItself, ended, verdict, decision } = row
  return { change: { ...db.orderJson(row, message), version, group: about.group, ways, isOwn, isByItself, ended, verdict, decision }, about }
}

async function decisionJson(env: ImproveEnv, tx: OrgTx, { id, changeId, decision, version, branchId, isBranchThere, arrivedIn, body, by, byName, at }: db.DecisionRow): Promise<StudioImproveDecision> {
  const { group, edits, missing, reason, branch } = await open<db.DecisionBody>(env, tx, db.DECISION_LABEL, id, body)
  return {
    id, changeId, group, decision, edits, missing, reason, version, branch: branchId === null ? null : { id: isBranchThere ? branchId : null, name: branch ?? '', arrivedIn }, by: person(by, byName), at: at.toISOString(),
  }
}

export async function improvePage(env: ImproveEnv, tx: OrgTx, projectId: string): Promise<StudioImprove> {
  const project = await openProject(tx, projectId)
  const name = await db.packageNameOf(tx, projectId)
  const [now, done] = [await db.newestLook(tx, projectId, { isDone: false }), await db.newestLook(tx, projectId, { isDone: true })]
  const changes = await db.newestChanges(tx, projectId)
  return {
    package: name, places: await db.placesOf(env, tx, name),
    now: now?.order === 'done' ? null : await lookJson(env, tx, projectId, now), look: await lookJson(env, tx, projectId, done),
    changes: (await Promise.all(changes.map((row) => changeJson(env, tx, row, row.order === 'failed' ? (WHY[row.failed ?? 'lost'] ?? null) : null)))).map(({ change }) => change),
    decisions: await Promise.all((await db.listDecisions(tx, projectId)).map((row) => decisionJson(env, tx, row))),
    newestVersion: project.version,
  }
}

// ── a look at what goes wrong ────────────────────────────────────────────────

/** What this Runtime lets be used, as it said itself. It looks into its settings again when it has the order. */
export async function placeOf(env: Pick<ImproveEnv, 'now'>, tx: OrgTx, name: string, runtimeId: string, area: string): Promise<StudioImprovePlace> {
  const place = (await db.placesOf(env, tx, name)).find((one) => one.runtimeId === runtimeId && one.area === area)
  if (!place) throw conflict('not_allowed', `This Runtime does not let the work of the area "${area}" be used to improve an agent. An administrator of the area allows it with the setting "improvesIn".`)
  return place
}

export async function namedPackage(tx: OrgTx, projectId: string): Promise<string> {
  const name = await db.packageNameOf(tx, projectId)
  if (name === null) throw conflict('no_package', 'This project does not say the name of its package, so nobody knows which work is its own. Write "name" into "agent-package.yaml".')
  return name
}

/** The tests of the package that failed in the newest report, each with the first thing that was wrong. */
async function failedTests(tx: OrgTx, project: ProjectRow): Promise<Array<{ id: string; title: string; why: string }>> {
  const last = await lastReport(tx, project)
  if (!last) return []
  const files = (await readFiles(tx, project.id, project.version)).map(({ path, content }): [string, string] => [path, content])
  const paths = new Set(files.map(([path]) => path))
  const failures = await runRelease({ task: 'failures', files, report: last.report.report })
  // what could not run says nothing about the agent
  return (failures?.notPassed ?? []).flatMap(({ id, title, failed }) => {
    const first = failed.find(({ couldNotRun }) => couldNotRun === null)
    return first && paths.has(`tests/${id}.yaml`) ? [{ id, title: title.slice(0, 200), why: (first.failures.map(({ check, message }) => message ?? check).join(' ') || 'It did not pass.').slice(0, IMPROVE_LIMITS.whyChars) }] : []
  }).slice(0, IMPROVE_LIMITS.tests)
}

interface NewOrderOf {
  projectId: string
  runtimeId: string
  /** With the real work. */
  area: string
  testArea: string
  version: number
  /** Studio begins it by itself. */
  watchId: string | null
}
export async function orderLook(env: ImproveEnv, tx: OrgTx, actor: StudioActor, { area, testArea, watchId, groups, ...order }: NewOrderOf & { groups: GroupsOrder }): Promise<string> {
  const { orderId } = await makeOrder(env, tx, actor, { do: 'groups', area: testArea, from: area, ...order, groups })
  await db.insertLook(tx, order.projectId, { id: orderId, area, days: groups.days, usd: groups.usd, agent: groups.agent ?? null, watchId })
  return orderId
}

export async function startLook(env: ImproveEnv, tx: OrgTx, actor: StudioActor, projectId: string, { runtimeId, area, days, usd }: StudioWrongLookNew): Promise<StudioWrongLook> {
  const project = await openProject(tx, projectId)
  const name = await namedPackage(tx, projectId)
  const { testArea } = await placeOf(env, tx, name, runtimeId, area)
  const tests = await failedTests(tx, project)
  await db.takeTurns(tx, projectId)
  if (await db.isUnderWay(tx, projectId, null)) throw conflict('under_way', 'Somebody is looking at what goes wrong already. Wait for it, or stop it.')
  // a Runtime from before EVA-7 tells the names of the groups, and nothing of which a finding can be made
  const later = (await db.linkOf(tx, runtimeId)) >= LINK_OF_FINDINGS && { signs: [...WENT_WRONG], known: await knownTo(env, tx, { projectId, runtimeId, area }, IMPROVE_LIMITS.known) }
  const orderId = await orderLook(env, tx, actor, { projectId, runtimeId, area, testArea, version: project.version, watchId: null, groups: { package: name, days, usd, tests, ...later } })
  return (await lookJson(env, tx, projectId, await db.findLook(tx, projectId, orderId)))!
}

// ── a change ─────────────────────────────────────────────────────────────────

/** What people said before: what they refused, that of this group first, and the groups that an earlier change has repaired. */
async function saidBefore(env: ImproveEnv, tx: OrgTx, projectId: string, area: string, groupId: string): Promise<Pick<ImproveOrder, 'refused' | 'others'>> {
  const rows = await db.listDecisions(tx, projectId, area)
  const ofGroup = (one: db.DecisionRow) => (one.groupId === groupId ? 0 : 1)
  const no = rows.filter(({ decision }) => decision === 'refused').sort((a, b) => ofGroup(a) - ofGroup(b))
  const bodies = await Promise.all(no.map(async (row) => ({ row, body: await open<db.DecisionBody>(env, tx, db.DECISION_LABEL, row.id, row.body) })))
  return {
    // that no document is wanted for one group says nothing about another one
    refused: bodies.filter(({ row, body }) => body.edits !== null || row.groupId === groupId).slice(0, IMPROVE_LIMITS.refused)
      .map(({ body: { edits, missing, reason } }) => ({ edits, ...(edits === null && missing && { missing }), why: reason ?? '' })),
    others: [...new Set(rows.flatMap((row) => (db.isHere(row) && row.groupId !== groupId ? [row.groupId] : [])))].slice(0, IMPROVE_LIMITS.others),
  }
}

/** A change for one group is written and tried, or the one that a person has written. */
export async function orderChange(env: ImproveEnv, tx: OrgTx, actor: StudioActor, { projectId, runtimeId, area, testArea, version, watchId, package: name, group, ways, usd, own }: NewOrderOf & { package: string; group: db.GroupOfChange; ways: number; usd: string; own: ProposedEdit[] | null }): Promise<string> {
  const before = await saidBefore(env, tx, projectId, area, group.id)
  // a Runtime from before EVA-7 refuses an order with a word that it does not know
  const knowsMore = (await db.linkOf(tx, runtimeId)) >= LINK_OF_FINDINGS
  const { orderId } = await makeOrder(env, tx, actor, {
    do: 'improve', runtimeId, area: testArea, from: area, projectId, version, improve: { package: name, group: group.id, ways, usd, ...before, ...(knowsMore && { knows: [...LATER_WORDS] }), ...(own && { own }) },
  })
  const about: db.AboutChange = { group, own }
  await db.insertChange(tx, projectId, { id: orderId, area, groupId: group.id, ways, isOwn: own !== null, usd, about: await seal(env, tx, db.ABOUT_LABEL, orderId, about), watchId })
  return orderId
}

/** What a change is for, and where its cases are. */
interface ForChange {
  runtimeId: string
  area: string
  about: db.GroupOfChange
}
async function groupOfLook(env: ImproveEnv, tx: OrgTx, projectId: string, lookId: string, groupId: string): Promise<ForChange> {
  const look = await db.findLook(tx, projectId, lookId)
  const group = (await lookJson(env, tx, projectId, look))?.report?.groups.find(({ id }) => id === groupId)
  if (!look || !group) throw new ApiError('not_found', `There is no such group any more. What somebody saw is deleted after ${L.keptDays} days. Look again at what goes wrong.`)
  const { name, cause, cases } = group
  return { runtimeId: look.runtimeId, area: look.area, about: { id: groupId, name, cause, cases } }
}
async function groupOfFinding(env: ImproveEnv, tx: OrgTx, projectId: string, findingId: string): Promise<ForChange> {
  const row = await findFinding(tx, projectId, findingId)
  if (!row) throw new ApiError('not_found', 'This project has no such finding.')
  return { runtimeId: row.runtimeId, area: row.area, about: { id: row.groupId, name: await open<string>(env, tx, NAME_LABEL, row.id, row.name), cause: row.cause, cases: row.cases } }
}

export async function startChange(env: ImproveEnv, tx: OrgTx, actor: StudioActor, projectId: string, { lookId, group, findingId, version, usd, ways, own: sent }: StudioImproveChangeNew): Promise<StudioImproveChange> {
  await openProject(tx, projectId)
  await knownVersion(tx, projectId, version)
  const own = sent ? EditsSchema.safeParse(sent) : null
  if (own?.success === false) throw new ApiError('validation_failed', undefined, { details: own.error.issues.map(({ path, message }) => ({ path: ['body', 'own', ...path].join('.'), message })) })
  const { runtimeId, area, about } = findingId === undefined ? await groupOfLook(env, tx, projectId, lookId!, group!) : await groupOfFinding(env, tx, projectId, findingId)
  const name = await namedPackage(tx, projectId)
  const { testArea } = await placeOf(env, tx, name, runtimeId, area)
  await db.takeTurns(tx, projectId)
  if (await db.isUnderWay(tx, projectId, about.id)) throw conflict('under_way', 'A change for this group is being tried already. Wait for it, or stop it.')
  const orderId = await orderChange(env, tx, actor, { projectId, runtimeId, area, testArea, version, watchId: null, package: name, group: about, ways: own ? 1 : ways, usd, own: own?.data ?? null })
  return (await changeJson(env, tx, (await db.findChange(tx, projectId, orderId))!)).change
}

type OneChange = NonNullable<Awaited<ReturnType<typeof db.findChange>>>
async function knownChange(tx: OrgTx, projectId: string, id: string): Promise<OneChange> {
  const row = await db.findChange(tx, projectId, id)
  if (!row) throw new ApiError('not_found', `There is no such change. What was tried is deleted after ${L.keptDays} days.`)
  return row
}

async function triedOf(env: ImproveEnv, tx: OrgTx, row: OneChange): Promise<{ state: ImproveState | null; models: ImproveReport['models']; message: string | null }> {
  const { result, message } = await answered(env, tx, row)
  const report = ImproveReportSchema.safeParse(result)
  if (report.success) return { state: report.data.state, models: report.data.models, message }
  return { state: row.state && (await openState(env.decryptForOrg, tx, row.id, row.state)), models: {}, message }
}

/** What is proposed, as soon as every way was tried with the cases. */
const proposalOf = (state: ImproveState | null): Way | null => (state === null || state.best === null ? null : (state.ways?.[state.best] ?? null))

/** The files of a version that these edits need, with the change in them. Null: they do not fit there. */
async function changedIn(tx: OrgTx, projectId: string, version: number, edits: ProposedEdit[]): Promise<ChangedFile[] | null> {
  const files = (await readFiles(tx, projectId, version, filesOfEdits(edits))).map(({ path, content }): [string, string] => [path, content])
  return runTests({ task: 'change', files, edits })
}

export async function lookAtChange(env: ImproveEnv, tx: OrgTx, projectId: string, changeId: string): Promise<StudioImproveChangeLook> {
  const project = await openProject(tx, projectId)
  const row = await knownChange(tx, projectId, changeId)
  const { state, models, message } = await triedOf(env, tx, row)
  const { change } = await changeJson(env, tx, row, message)
  const decided = await db.decisionOf(tx, projectId, changeId)
  const edits = proposalOf(state)?.edits ?? null
  // the version that it became has it, so it is shown beside the one before. While only another branch has it, the newest version of this one is without it
  const inNewest = edits && !(decided && db.isHere(decided)) ? await changedIn(tx, projectId, project.version, edits) : null
  return {
    change, tried: state as unknown as Record<string, unknown> | null, models,
    decision: decided && (await decisionJson(env, tx, decided)),
    files: inNewest ?? (edits && (await changedIn(tx, projectId, row.version, edits))),
    isOutdated: edits !== null && (!decided?.version || db.isLost(decided)) && inNewest === null,
    newestVersion: project.version,
  }
}

export async function stopImproving(env: ImproveEnv, tx: OrgTx, actor: StudioActor, projectId: string, orderId: string): Promise<void> {
  await openProject(tx, projectId)
  if (!(await db.isOfProject(tx, projectId, orderId))) throw new ApiError('not_found', 'This project has no such look and no such change.')
  await stopOrder(env, tx, actor, orderId)
}

// ── what a person says to it ─────────────────────────────────────────────────

/** The proposal of a change that is over, held so that one person alone decides about it. */
async function toDecide(env: ImproveEnv, tx: OrgTx, projectId: string, changeId: string): Promise<{ project: ProjectRow; row: OneChange; way: Way; group: db.GroupOfChange }> {
  const project = await holdProject(tx, projectId)
  const row = await knownChange(tx, projectId, changeId)
  if (row.order === 'waiting' || row.order === 'taken') throw conflict('under_way', 'This change is still being tried. Wait for it, or stop it.')
  const way = proposalOf((await triedOf(env, tx, row)).state)
  if (!way) throw conflict('nothing_proposed', 'There is no proposal here: nothing that was tried helped, or it came to no end.')
  return { project, row, way, group: (await changeJson(env, tx, row)).about.group }
}

async function decide(env: ImproveEnv, tx: OrgTx, by: Person, projectId: string, { row, way, group }: { row: OneChange; way: Way; group: db.GroupOfChange }, said: { decision: 'taken'; version: number; branch: OtherBranch | null } | { decision: 'refused'; reason: string }): Promise<StudioImproveDecision> {
  const id = Bun.randomUUIDv7()
  const body: db.DecisionBody = { group, edits: way.edits, missing: way.missing, reason: said.decision === 'refused' ? said.reason : null, ...(said.decision === 'taken' && said.branch && { branch: said.branch.name }) }
  await db.insertDecision(tx, projectId, {
    id, changeId: row.id, area: row.area, groupId: row.groupId, decision: said.decision, version: said.decision === 'taken' ? said.version : null, branchId: said.decision === 'taken' ? (said.branch?.id ?? null) : null, body: await seal(env, tx, db.DECISION_LABEL, id, body), by: by.userId, at: new Date(env.now()),
  })
  // what only says what is missing cannot be taken over
  const verdict = row.verdict === 'missing' ? null : row.verdict
  if (said.decision === 'taken') await record(env, tx, by, 'studio.improvement.taken', projectId, { changeId: row.id, version: said.version, verdict: verdict ?? 'unknown', ...(said.branch && { branchId: said.branch.id }) })
  else await record(env, tx, by, 'studio.improvement.refused', projectId, { changeId: row.id })
  await changeDecided(env, tx, by, { projectId, runtimeId: row.runtimeId, area: row.area }, row.groupId, row.id, said.decision === 'taken' ? { version: said.version, branch: said.branch } : { why: said.reason })
  return decisionJson(env, tx, (await db.decisionOf(tx, projectId, row.id))!)
}

/** What somebody has said already. One that went into a branch that is gone by now counts for nothing, so that somebody can decide again. */
async function decidedBefore(tx: OrgTx, projectId: string, changeId: string): Promise<db.DecisionRow | null> {
  const before = await db.decisionOf(tx, projectId, changeId)
  if (!before || !db.isLost(before)) return before
  await db.forgetDecision(tx, before.id)
  return null
}

/** Into which branch a change goes in place of the project itself: a new one that begins with the version that the person sees, or one that is there. */
export type TakeInto = { name: string } | { branchId: string; version: number }
async function branchFor(env: ImproveEnv, tx: OrgTx, by: Person & BranchActor, project: ProjectRow, into: TakeInto): Promise<OtherBranch & { version: number }> {
  if ('name' in into) return makeBranch(env, tx, by, project.id, { name: into.name, version: project.version })
  const branch = await holdBranch(tx, await holdMain(tx, by, project.id), into.branchId)
  if (branch.version !== into.version) throw conflict('changed', `Somebody has saved another version of the branch "${branch.name}" since. Look at it again.`)
  return branch
}

export async function takeChange(env: ImproveEnv, tx: OrgTx, by: Person & BranchActor, projectId: string, changeId: string, { newestVersion, into }: { newestVersion: number; into?: TakeInto | undefined }): Promise<StudioImproveDecision> {
  // whoever changes branches holds the main one first
  if (into) await holdMain(tx, by, projectId)
  const found = await toDecide(env, tx, projectId, changeId)
  const { project, row, way, group } = found
  const before = await decidedBefore(tx, projectId, changeId)
  if (before?.decision === 'taken') return decisionJson(env, tx, before)
  if (before) throw conflict('refused', 'Somebody has said no to this change. It can be allowed again first.')
  if (!way.edits) throw conflict('missing', 'This proposal changes nothing by itself: a person has to add what is missing.')
  if (project.version !== newestVersion) throw conflict('changed', 'Somebody has saved another version since. Look at the change again.')
  const place = into && !('branchId' in into && into.branchId === projectId) ? await branchFor(env, tx, by, project, into) : null
  const [target, base] = place ? [place.id, place.version] : [projectId, project.version]
  const files = await changedIn(tx, target, base, way.edits)
  if (!files && place && into && 'branchId' in into) throw conflict('outdated', `This change does not fit into the branch "${place.name}": it says something else in this place. Make a new branch, or let one be tried there.`)
  if (!files) throw conflict('outdated', `The project was changed since version ${row.version}, and this change does not fit any more. Let one be tried with the newest version.`)
  const message = `Better after real work: ${group.name.replace(/\p{Cc}+/gu, ' ')}`.slice(0, STUDIO_PROJECT_LIMITS.message)
  const { version } = await saveVersion(env, tx, by, target, { base, message, files: files.map(({ path, after }) => ({ path, content: after })), deleted: [] }, row.isOwn ? 'person' : 'assistant')
  return decide(env, tx, by, projectId, found, { decision: 'taken', version: version.version, branch: place && { id: place.id, name: place.name } })
}

/**
 * Something came into this branch with this version (`settle` in ../promotions/arrive.ts): what was taken over into another branch, and is here now, repairs its finding. `has`: up to which
 * version of a branch this one has its changes now.
 */
export async function changesArrived(env: Pick<ImproveEnv, 'now' | 'encryptForOrg' | 'decryptForOrg'>, tx: OrgTx, by: StudioActor, projectId: string, version: number, has: (branchId: string) => Promise<number>): Promise<void> {
  for (const { id, changeId, runtimeId, area, groupId, ...went } of await db.waitingInBranches(tx, projectId)) {
    if ((await has(went.branchId)) < went.version) continue
    await db.putArrived(tx, id, version, new Date(env.now()))
    const { branch } = await open<db.DecisionBody>(env, tx, db.DECISION_LABEL, id, (await db.decisionOf(tx, projectId, changeId))!.body)
    if (runtimeId !== null) await changeArrived(env, tx, by, { projectId, runtimeId, area }, groupId, changeId, { version, branch: branch ?? '' })
  }
}

export async function refuseChange(env: ImproveEnv, tx: OrgTx, by: Person, projectId: string, changeId: string, reason: string): Promise<StudioImproveDecision> {
  const found = await toDecide(env, tx, projectId, changeId)
  const before = await decidedBefore(tx, projectId, changeId)
  if (before?.decision === 'taken') throw conflict('taken', 'Somebody has taken this change over already.')
  if (before) {
    // a request that was sent a second time. What another person says, or the same one in other words, would be lost
    const said = await decisionJson(env, tx, before)
    if (before.by === by.userId && said.reason === reason) return said
    throw conflict('refused', 'Somebody has said no to this change in the meantime.')
  }
  return decide(env, tx, by, projectId, found, { decision: 'refused', reason })
}

export async function allowAgain(env: ImproveEnv, tx: OrgTx, by: Person, projectId: string, decisionId: string): Promise<void> {
  await holdProject(tx, projectId)
  const was = await db.takeBack(tx, projectId, decisionId)
  if (was === null) throw new ApiError('not_found', 'This project has no such decision.')
  if (was === 'taken') throw conflict('taken', 'This change is a version of the project. Go back to an earlier version instead.')
  await record(env, tx, by, 'studio.improvement.allowed', projectId, { decisionId })
}
