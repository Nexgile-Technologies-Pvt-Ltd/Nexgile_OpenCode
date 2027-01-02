/**
 * Bring one branch of a project into another one (BLD-9, docs/agents/bring-into.md): what a look at it, bringing it, saying yes and bringing it back do.
 *
 * - What comes is worked out anew each time from the files of both branches and what they have in common (history.ts, trees.ts). A person sees it
 *   before, and what stands there afterwards is exactly that: when one of the two branches has a newer version than the one that was seen, nothing is done.
 * - A place that both branches changed waits for a person. Each decision holds for the words that they saw there, and for no others.
 * - The target gets one version (`saveVersion`), through the same door as every other change: locks, protection, limits and the record hold. Whoever wrote
 *   something that comes is named with it, so none of them approves its release alone.
 * - Whoever may not change a protected branch asks for it. The first person who may release the project and says yes brings it in, in the name of whoever asked.
 * - Bringing back is a new version too: what the branch had before, with everything that others changed since. What stands on it is brought back first.
 *
 * Every step holds the project of the main branch first, then the target and the source. Its audit row has ids and numbers alone.
 */
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_PROMOTION_LIMITS as L, STUDIO_PROJECT_LIMITS, type StudioComparison, type StudioPromotion, type StudioPromotionBring, type StudioPromotionConflict, type StudioPromotionDecision, type StudioPromotionDetails, type StudioPromotionFiles, type StudioPromotionFilesOf,
  type StudioPromotionList, type StudioPromotionLook, type StudioPromotionLookAt, type StudioPromotionRefusal, type StudioTestReport,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { allowsInProject, type ProjectStanding } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import { isMoment } from '../../http/moments.ts'
import { mayReleaseProject } from '../branches/check.ts'
import { holdBranch, holdMain, type BranchActor, type BranchEnv } from '../branches/service.ts'
import { findBranch, type BranchRow } from '../branches/store.ts'
import { withoutClosedQuotes } from '../comparison/service.ts'
import { conflictJson, knownVersion, openProject, saveVersion } from '../projects/service.ts'
import { askGit, findLink } from '../git/links.ts'
import { keepVersions } from '../projects/sittings.ts'
import { versionJson, findVersions, person } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { testsOfVersion, writersIn } from '../releases/service.ts'
import { conditionsOf, placeOf, testsJson, valuesToKeep, type Judged } from '../ways/conditions.ts'
import { approvedIn, giveApprovalsBack } from './along.ts'
import { record, settle, yesOf } from './arrive.ts'
import { Branches, countAgain } from './branches.ts'
import type { Point } from './history.ts'
import {
  countPromotions, findPromotion, holdPromotion, insertPromotion, isChangedThere, listPromotions, markUndone, NO_REQUEST, promotionJson, putAnswer, putRequest, renewPromotion, waitingBetween, type KnownEdge, type PromotionRow,
} from './store.ts'
import { tellThoseWhoCan, tellWhoeverAsked } from './notices.ts'
import { askRequest, takeBack } from './request.ts'
import { changesBetween, type FileChange, type Trees, type Joined, type SeenConflict, type SeenDecision, type ValueOfStep } from './trees.ts'

export type PromotionEnv = BranchEnv & ReleaseEnv
export type PromotionActor = BranchActor

export const refuse = (reason: StudioPromotionRefusal['reason'], message: string, more: Omit<StudioPromotionRefusal, 'reason'> = {}): ApiError => new ApiError('conflict', message, { details: { reason, ...more } satisfies StudioPromotionRefusal })
export const noPromotion = (): ApiError => new ApiError('not_found', 'Nothing with this number was brought from one branch of this project into another.')
const branchJson = ({ id, name }: BranchRow, version: number) => ({ id, name, version })
const mayEdit = (actor: ProjectStanding): boolean => allowsInProject(actor, 'studio.package.edit')

const conflictsJson = (conflicts: readonly SeenConflict[]): StudioPromotionConflict[] =>
  conflicts.slice(0, STUDIO_PROJECT_LIMITS.conflicts).map((conflict) => ({ ...conflictJson(conflict), ...(conflict.nth !== undefined && { nth: conflict.nth }), seen: conflict.seen }))

// ── what comes ───────────────────────────────────────────────────────────────

interface Coming extends Joined {
  all: Branches
  trees: Trees
  source: Point
  target: Point
  changes: FileChange[]
  /** Values of the step into which it goes that stay, although the source says something else. */
  kept: ValueOfStep[]
}
/** What the target would be with everything up to this version of the source, which is its newest one when it is left out. */
async function whatComes(tx: OrgTx, target: BranchRow, from: BranchRow, version: number, decisions: readonly StudioPromotionDecision[]): Promise<Coming> {
  const all = await Branches.of(tx, target.mainId)
  const trees = all.trees()
  const [to, source] = [{ branch: target.id, version: target.version }, { branch: from.id, version }]
  const { kept, ...sides } = await trees.keeping(await trees.sides(to, source), await valuesToKeep(tx, target.mainId, from, target))
  const joined = await trees.join(sides, decisions)
  return { ...joined, all, trees, source, target: to, kept, changes: changesBetween(await trees.of(to), joined.files) }
}

/** Two branches of the same project. 404 for one that is none of them. */
async function bothOf(tx: OrgTx, projectId: string, into: string): Promise<{ source: BranchRow; target: BranchRow }> {
  await openProject(tx, projectId)
  const [source, target] = [(await findBranch(tx, projectId))!, await findBranch(tx, into)]
  if (!target || target.deletedAt || target.mainId !== source.mainId) throw new ApiError('not_found', 'This project has no such branch.')
  if (target.id === source.id) throw new ApiError('validation_failed', 'A branch cannot be brought into itself.', { details: [{ path: 'into', message: 'must be another branch' }] })
  return { source, target }
}

/** What is still needed before it is in the target. `row`: one that waits already, which somebody may have said yes to; otherwise this person asks for it now. */
async function needsOf(env: PromotionEnv, tx: OrgTx, by: string | null, target: BranchRow, source: BranchRow, version: number, { row = null, deciders = row?.deciders ?? [], all, report }: { row?: PromotionRow | null; deciders?: ReadonlyArray<string | null>; all?: Branches; report?: StudioTestReport | null } = {}): Promise<Judged> {
  const askedBy = row ? row.askedBy : by
  return conditionsOf(env, tx, {
    mainId: target.mainId, source: { id: source.id, name: source.name, isMain: source.isMain, version, isThere: source.deletedAt === null }, target, askedBy,
    sayers: [askedBy, ...(row ? yesOf(row) : [])], isChanged: row?.request ? isChangedThere(row.request) : false,
    writers: async () => [...(await (all ?? (await Branches.of(tx, target.mainId))).writers({ branch: target.id, version: target.version }, { branch: source.id, version })), ...deciders],
  }, report)
}
const waitsFor = (needs: Judged): boolean => needs.needs.yes !== null
const idsIn = (people: ReadonlyArray<{ id: string }>): string[] => people.map(({ id }) => id)
/** 409 when the way of the organisation does not let it go there now, whoever says yes. */
function refuseStep({ passage, missing }: Judged, target: BranchRow): void {
  if (passage?.kind === 'skips') throw refuse('skips_step', `"${target.name}" is "${passage.to.name}" in the way of the organisation, and something comes there only from "${passage.before!.name}". Bring it there first.`, { step: { id: passage.before!.id, name: passage.before!.name } })
  if (missing.length === 0) return
  const why = missing.includes('tests') ? 'the tests of this version have to pass first' : 'its judges have to give more first'
  throw refuse('step_not_ready', `Before something comes into "${passage!.to.name}", ${why}.`, { missing })
}

/** Whether the branch can have a pull request: it is in a repository that is still connected. */
async function hasPlace(tx: OrgTx, branchId: string): Promise<boolean> {
  const link = await findLink(tx, branchId)
  return link !== null && !link.removed && link.start !== 'delete'
}

/** Two branches of the project, the version that comes and what is decided about it. The decisions of one that waits between them hold too, as long as nobody says something else now. */
async function askedAbout(tx: OrgTx, projectId: string, input: z.output<typeof StudioPromotionLookAt>): Promise<{ source: BranchRow; target: BranchRow; version: number; waiting: PromotionRow | null; decisions: readonly StudioPromotionDecision[] }> {
  const { source, target } = await bothOf(tx, projectId, input.into)
  const waiting = input.waiting === undefined ? null : await findPromotion(tx, target.mainId, input.waiting)
  if (input.waiting !== undefined && (waiting?.sourceId !== source.id || waiting.targetId !== target.id)) throw noPromotion()
  const version = input.version ?? source.version
  await knownVersion(tx, source.id, version)
  return { source, target, version, waiting, decisions: [...(waiting?.decisions ?? []), ...input.decisions] }
}

export async function lookAtPromotion(env: PromotionEnv, tx: OrgTx, actor: PromotionActor, projectId: string, input: z.output<typeof StudioPromotionLookAt>): Promise<StudioPromotionLook> {
  const { source, target, version, waiting, decisions } = await askedAbout(tx, projectId, input)
  const { all, conflicts, decided, changes, kept, source: from, target: to } = await whatComes(tx, target, source, version, decisions)
  const apart = (await all.apart([{ key: '', a: from, b: to }])).get('')!
  const report = await testsOfVersion(env, tx, source.id, version)
  const row = waiting?.state === 'asked' || waiting?.state === 'open' ? waiting : null
  const { needs } = await needsOf(env, tx, actor.userId, target, source, version, { row, deciders: row && input.decisions.length === 0 ? row.deciders : decided.length > 0 ? [...(row?.deciders ?? []), actor.userId] : [], all, report })
  const rights = mayEdit(actor) ? null : ('rights' as const)
  return {
    source: branchJson(source, version), target: { ...branchJson(target, target.version), protected: target.isProtected },
    files: { total: changes.length, first: changes.slice(0, L.files) }, comes: apart.a, more: apart.b,
    conflicts: conflictsJson(conflicts), open: conflicts.length, decided: decided.length, chosen: decided.slice(0, L.chosen),
    kept: { total: kept.length, first: kept.slice(0, L.kept).map(({ file, path }) => ({ file, path: [...path] })) }, tests: testsJson(report), needs, waits: await waitingBetween(tx, source.id, target.id),
    ways: { direct: rights, pull_request: rights ?? ((await hasPlace(tx, target.id)) ? null : 'no_repository') },
  }
}

/** The same as words and as a picture: the target as it is now beside what it will be. */
export async function comparePromotion(tx: OrgTx, actor: PromotionActor, projectId: string, input: z.output<typeof StudioPromotionLookAt>): Promise<StudioComparison> {
  const { source, target, version, decisions } = await askedAbout(tx, projectId, input)
  const { trees, files } = await whatComes(tx, target, source, version, decisions)
  const now = await trees.of({ branch: target.id, version: target.version })
  const compared = await packageReading().compare({ before: [...(await trees.texts(now, now.keys()))], after: [...(await trees.texts(files, files.keys()))], histories: [], backwards: false })
  if (!compared) throw new ApiError('limit_reached', 'These branches are too large to compare in words. Look at their files.', { details: { limit: 'comparison', reason: 'too_large' } })
  const [there, here] = [(await findVersions(tx, target.id, [target.version])).map(versionJson), (await findVersions(tx, source.id, [version])).map(versionJson)]
  return { from: target.version, to: version, of: { id: target.id, name: target.name, version: there[0]! }, versions: here, ...compared, changes: await withoutClosedQuotes(tx, actor.userId, compared.changes) }
}

export async function filesOfPromotion(tx: OrgTx, projectId: string, input: z.output<typeof StudioPromotionFilesOf>): Promise<StudioPromotionFiles> {
  const { source, target, version, decisions } = await askedAbout(tx, projectId, input)
  const { trees, files } = await whatComes(tx, target, source, version, decisions)
  const now = await trees.of({ branch: target.id, version: target.version })
  const read = async (tree: typeof files, since: number) => [...(await trees.texts(tree, input.paths))].map(([path, content]) => ({ path, ...tree.get(path)!, since, content }))
  return { before: await read(now, target.version), after: await read(files, version) }
}

// ── bringing it ──────────────────────────────────────────────────────────────

const newer = (branch: BranchRow): ApiError => refuse('newer_version', `Somebody changed the branch "${branch.name}" since you looked at it. Look at it again.`, { branch: branchJson(branch, branch.version) })
const bothChanged = (conflicts: readonly SeenConflict[]): ApiError =>
  refuse('both_changed', conflicts.length === 1 ? 'Both branches changed the same place. Say first whose words stand there.' : `Both branches changed the same ${conflicts.length} places. Say first whose words stand there.`, { conflicts: conflictsJson(conflicts), open: conflicts.length })
const nothingNew = (target: BranchRow): ApiError => refuse('nothing_new', `The branch "${target.name}" has all of this already.`)

/** Holds the target and the source, in the same order for everybody. */
async function holdBoth(tx: OrgTx, actor: PromotionActor, projectId: string, into: string) {
  const main = await holdMain(tx, actor, projectId)
  if (projectId === into) throw new ApiError('validation_failed', 'A branch cannot be brought into itself.', { details: [{ path: 'into', message: 'must be another branch' }] })
  const target = await holdBranch(tx, main, into)
  return { main, target, source: await holdBranch(tx, main, projectId) }
}

type Asked = Pick<PromotionRow, 'id' | 'message' | 'askedBy' | 'deciders'>

/** Saves the version of the target that has both, and everything that comes along with the files. The caller holds both branches, and nothing is left to decide. */
async function carryOut(env: PromotionEnv, tx: OrgTx, actor: PromotionActor, mainId: string, asked: Asked, target: BranchRow, coming: Coming): Promise<void> {
  const { all, trees, source, changes, files } = coming
  const paths = changes.map(({ path }) => path)
  const approvedBefore = await approvedIn(tx, target.id, paths)
  // whoever said whose words stand in a place wrote it too
  const writers = new Set([...(await all.writers(coming.target, source)), ...asked.deciders])
  const texts = await trees.texts(files, changes.flatMap(({ path, change }) => (change === 'deleted' ? [] : [path])))
  const by = asked.askedBy === actor.userId ? actor : { ...actor, userId: asked.askedBy, decidedBy: actor.userId }
  const saved = await saveVersion(env, tx, by, target.id, {
    base: target.version, message: asked.message, named: asked.message !== '', files: [...texts].map(([path, content]) => ({ path, content })), deleted: changes.flatMap(({ path, change }) => (change === 'deleted' ? [path] : [])), areRead: true,
  }, 'person', [...writers])
  if (!saved.saved) throw nothingNew(target)
  await settle(env, tx, actor, mainId, { id: asked.id, source, target: target.id, before: target.version, version: saved.version.version, paths, approvedBefore })
}

const read = async (tx: OrgTx, mainId: string, id: string): Promise<StudioPromotion> => promotionJson((await findPromotion(tx, mainId, id))!)

export async function bringInto(env: PromotionEnv, tx: OrgTx, actor: PromotionActor, projectId: string, input: z.output<typeof StudioPromotionBring>): Promise<StudioPromotion> {
  const { main, target, source } = await holdBoth(tx, actor, projectId, input.into)
  if (target.version !== input.target) throw newer(target)
  if (source.version !== input.version) throw newer(source)
  const waits = await waitingBetween(tx, source.id, target.id)
  if (waits !== null) throw refuse('waits_already', `Something from "${source.name}" waits already for "${target.name}".`, { promotion: waits })
  const coming = await whatComes(tx, target, source, source.version, input.decisions)
  if (coming.conflicts.length > 0) throw bothChanged(coming.conflicts)
  if (coming.changes.length === 0) throw nothingNew(target)
  const isRequest = input.way === 'pull_request'
  if (isRequest && !(await hasPlace(tx, target.id))) throw refuse('no_repository', `The branch "${target.name}" has no place in a repository, so there is no pull request. Bring it in directly.`)
  const deciders = coming.decided.length > 0 ? [actor.userId] : []
  const judged = await needsOf(env, tx, actor.userId, target, source, source.version, { deciders, all: coming.all })
  refuseStep(judged, target)
  const asked: Asked & Parameters<typeof insertPromotion>[1] = {
    id: Bun.randomUUIDv7(), projectId: main.id, sourceId: source.id, sourceName: source.name, sourceVersion: source.version, targetId: target.id, targetName: target.name, way: input.way, state: isRequest ? 'open' : 'asked', message: input.message, request: isRequest ? NO_REQUEST : null,
    decisions: coming.decided, deciders, askedBy: actor.userId, askedAt: new Date(env.now()),
  }
  await insertPromotion(tx, asked)
  if (isRequest || waitsFor(judged)) {
    // what it is about stays, also when somebody goes on with the branch
    await keepVersions(tx, source.id, [source.version], 'branch')
    if (isRequest) await askRequest(env.queue, tx, asked.id)
    await record(env, tx, actor, 'studio.promotion.asked', main.id, { promotionId: asked.id, from: source.id, version: source.version, into: target.id, decided: coming.decided.length })
    await tellThoseWhoCan(env, tx, actor.userId, asked, idsIn(await judged.who()))
  } else await carryOut(env, tx, actor, main.id, asked, target, coming)
  return read(tx, main.id, asked.id)
}

// ── one that waits ───────────────────────────────────────────────────────────

/** One that waits, held with both of its branches. */
async function holdWaiting(tx: OrgTx, actor: PromotionActor, projectId: string, id: string) {
  const main = await holdMain(tx, actor, projectId)
  const row = await findPromotion(tx, main.id, id)
  if (!row) throw noPromotion()
  if (row.state !== 'asked' && row.state !== 'open') throw refuse('ended', 'This does not wait any more.', { promotion: id })
  const [target, source] = [await holdBranch(tx, main, row.targetId), await holdBranch(tx, main, row.sourceId)]
  // the branches first, as the job does that takes in a merge
  const held = (await holdPromotion(tx, main.id, id))!
  if (held.state !== row.state) throw refuse('ended', 'This does not wait any more.', { promotion: id })
  return { main, row: held, target, source }
}

export async function answerPromotion(env: PromotionEnv, tx: OrgTx, actor: PromotionActor, projectId: string, id: string, answer: { said: 'yes'; note: string; target: number } | { said: 'no'; note: string }): Promise<StudioPromotion> {
  const { main, row, target, source } = await holdWaiting(tx, actor, projectId, id)
  if (!(await mayReleaseProject(tx, target.id, actor.userId))) throw refuse('not_yours', 'This waits for somebody who may release the project.')
  const at = new Date(env.now())
  let before: string[] = []
  if (answer.said === 'yes') {
    if (answer.target !== target.version) throw newer(target)
    const judged = await needsOf(env, tx, null, target, source, row.sourceVersion, { row })
    before = idsIn(await judged.who())
    refuseStep(judged, target)
    if (!judged.helps(actor.userId)) throw refuse('not_yours', judged.needs.yes!.because.includes('people') ? 'This waits for one of the people whom the step names.' : 'This waits for somebody who has written nothing of it.')
  }
  await putAnswer(tx, row, { userId: actor.userId, said: answer.said, note: answer.note, at })
  await record(env, tx, actor, 'studio.promotion.answered', main.id, { promotionId: id, said: answer.said })
  // somebody merged it at the host before this yes: the target takes it in now, if nothing else is missing
  if (answer.said === 'yes' && row.request?.isMerged) await askGit(env.queue, tx, target.id)
  const answered = (await findPromotion(tx, main.id, id))!
  const left = answer.said === 'yes' ? await needsOf(env, tx, null, target, source, row.sourceVersion, { row: answered }) : null
  if (left && row.state === 'asked' && !waitsFor(left)) {
    const coming = await whatComes(tx, target, source, row.sourceVersion, row.decisions)
    if (coming.conflicts.length > 0) throw bothChanged(coming.conflicts)
    if (coming.changes.length === 0) throw nothingNew(target)
    await carryOut(env, tx, actor, main.id, row, target, coming)
  } else {
    await tellWhoeverAsked(env, tx, actor.userId, answered, answer.said)
    // this yes was not all: others may be able to say the rest
    if (left) await tellThoseWhoCan(env, tx, actor.userId, row, idsIn(await left.who()).filter((one) => !before.includes(one)))
  }
  return read(tx, main.id, id)
}

/** What waits is about the newest version of the source, and about what was decided before with these decisions: one holds only for the words that the person saw. Whoever said yes or no to it says so again. */
export async function renewWaiting(env: PromotionEnv, tx: OrgTx, actor: PromotionActor, projectId: string, id: string, input: { version: number; target: number; decisions: readonly StudioPromotionDecision[] }): Promise<StudioPromotion> {
  const { main, row, target, source } = await holdWaiting(tx, actor, projectId, id)
  if (target.version !== input.target) throw newer(target)
  if (source.version !== input.version) throw newer(source)
  const coming = await whatComes(tx, target, source, source.version, [...row.decisions, ...input.decisions])
  if (coming.conflicts.length > 0) throw bothChanged(coming.conflicts)
  if (coming.changes.length === 0) throw nothingNew(target)
  if (row.request && isChangedThere(row.request)) throw refuse('changed_there', 'Somebody else changed the pull request at the host. Merge it there, or withdraw it and bring the branch in again.', { promotion: id })
  if (row.request?.isMerged) throw refuse('ended', 'Somebody merged it at the host, and Studio takes it in now.', { promotion: id })
  const known = new Set(row.decisions.map(sideOf))
  // whoever decided about a place that stays decided the same way has still decided it
  const deciders = coming.decided.length === 0 ? [] : [...new Set([...(coming.decided.some((one) => known.has(sideOf(one))) ? row.deciders : []), ...(coming.decided.some((one) => !known.has(sideOf(one))) ? [actor.userId] : [])])]
  // every yes that it had is gone, so only whoever asked for it can have said one
  const judged = await needsOf(env, tx, null, target, source, source.version, { row: { ...row, answers: [], request: null }, deciders, all: coming.all })
  refuseStep(judged, target)
  await renewPromotion(tx, id, { sourceVersion: source.version, decisions: coming.decided, deciders })
  if (row.request) {
    await putRequest(tx, id, { ...row.request, isBehind: true, problem: null })
    await askRequest(env.queue, tx, id)
  }
  await keepVersions(tx, source.id, [source.version], 'branch')
  await record(env, tx, actor, 'studio.promotion.renewed', main.id, { promotionId: id, version: source.version, decided: coming.decided.length })
  if (row.state === 'asked' && !waitsFor(judged)) await carryOut(env, tx, actor, main.id, { ...row, deciders }, target, coming)
  else await tellThoseWhoCan(env, tx, actor.userId, row, idsIn(await judged.who()))
  return read(tx, main.id, id)
}
const sideOf = ({ file, path, what, nth, seen, take }: SeenDecision): string => JSON.stringify([file, path, what, nth ?? 0, seen, take])

export async function withdrawPromotion(env: PromotionEnv, tx: OrgTx, actor: PromotionActor, projectId: string, id: string): Promise<StudioPromotion> {
  const main = await holdMain(tx, actor, projectId)
  const row = await holdPromotion(tx, main.id, id)
  if (!row) throw noPromotion()
  // the same press twice
  if (row.state === 'withdrawn') return promotionJson(row)
  if (row.state !== 'asked' && row.state !== 'open') throw refuse('ended', 'This does not wait any more.', { promotion: id })
  if (row.request?.isMerged) throw refuse('ended', 'Somebody merged it at the host, and Studio takes it in now.', { promotion: id })
  await takeBack(env, tx, actor, row)
  return read(tx, main.id, id)
}

// ── bringing it back ─────────────────────────────────────────────────────────

const edgeOf = (all: Branches, id: string): KnownEdge => all.edges.find((edge) => edge.id === id)!
const idsOf = (edges: readonly { id?: string | null }[]): string[] => edges.flatMap(({ id }) => id ?? [])

export async function bringBackPromotion(env: PromotionEnv, tx: OrgTx, actor: PromotionActor, projectId: string, id: string, input: { target: number; message: string; decisions: readonly StudioPromotionDecision[] }): Promise<StudioPromotion> {
  const main = await holdMain(tx, actor, projectId)
  const row = await findPromotion(tx, main.id, id)
  if (!row) throw noPromotion()
  if (row.state !== 'done' || row.targetVersion === null || row.targetBefore === null || row.endedAt === null) throw refuse('ended', 'Only what came in can be brought back.', { promotion: id })
  if (row.undoneAt) throw refuse('is_undone', 'Somebody brought this back already.', { promotion: id })
  const target = await holdBranch(tx, main, row.targetId)
  if (target.version !== input.target) throw newer(target)
  const all = await Branches.of(tx, main.id)
  const later = idsOf(all.history.laterWith(edgeOf(all, id)) as KnownEdge[])
  if (later.length > 0) throw refuse('later_first', 'Something that came in later stands on this. Bring that back first.', { promotions: later })
  const trees = all.trees()
  const at = (version: number) => trees.of({ branch: target.id, version })
  const values = await valuesToKeep(tx, main.id, await placeOf(tx, main.id, row.sourceId, row.sourceName), target)
  // from what came in to what was there before: that, on the newest version
  const joined = await trees.join(await trees.keeping(await trees.sidesOfUndo(edgeOf(all, id), { branch: target.id, version: target.version }), values), input.decisions)
  const { conflicts, decided } = joined
  if (conflicts.length > 0) throw bothChanged(conflicts)
  const files = await trees.afterUndo(joined.files, edgeOf(all, id), { branch: target.id, version: target.version })
  const changes = changesBetween(await at(target.version), files)
  if (changes.length === 0) throw refuse('nothing_new', 'Nothing of it is left in this branch.')
  const texts = await trees.texts(files, changes.flatMap(({ path, change }) => (change === 'deleted' ? [] : [path])))
  const now = new Date(env.now())
  const saved = await saveVersion(env, tx, actor, target.id, {
    base: target.version, message: input.message, named: input.message !== '', files: [...texts].map(([path, content]) => ({ path, content })), deleted: changes.flatMap(({ path, change }) => (change === 'deleted' ? [path] : [])), areRead: true,
  }, 'person', (await writersIn(tx, target.id, { after: 0, upTo: row.targetBefore }, new Map())))
  const { version } = saved.version
  await markUndone(tx, id, { version, userId: actor.userId, at: now })
  await keepVersions(tx, target.id, [version], 'branch')
  const approvals = await giveApprovalsBack(tx, { id: target.id, version }, row.approvedBefore, row.endedAt, now)
  await countAgain(tx, main.id, target.id)
  await tellWhoeverAsked(env, tx, actor.userId, row, 'undone')
  await record(env, tx, actor, 'studio.promotion.undone', main.id, { promotionId: id, into: target.id, newVersion: version, changedFiles: changes.length, decided: decided.length, approvals })
  return read(tx, main.id, id)
}

// ── what went where ──────────────────────────────────────────────────────────

const mainIdOf = async (tx: OrgTx, projectId: string): Promise<string> => {
  const project = await openProject(tx, projectId)
  return project.branchOf ?? project.id
}

export async function promotionsOf(tx: OrgTx, projectId: string, { search, state, limit, before }: { search?: string | undefined; state?: 'waits' | 'done' | 'undone' | undefined; limit: number; before?: string | undefined }): Promise<StudioPromotionList> {
  const mainId = await mainIdOf(tx, projectId)
  const filter = { search: search || null, state: state ?? null }
  const rows = await listPromotions(tx, mainId, filter, before === undefined ? null : cursorOf(before), limit + 1)
  const last = rows.length > limit ? rows[limit - 1]! : null
  return { promotions: rows.slice(0, limit).map(promotionJson), total: await countPromotions(tx, mainId, filter), next: last && `${last.askedAt.toISOString()}_${last.id}` }
}
function cursorOf(before: string): { at: string; id: string } {
  const found = /^(\S{20,30})_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(before)
  if (!found || !isMoment(found[1])) throw new ApiError('validation_failed', 'This is no place in the list.', { details: [{ path: 'before', message: 'must be the `next` of the page before' }] })
  return { at: found[1]!, id: found[2]! }
}

/** Whether a person may merge the pull request now, as far as Studio's own rules say. Throws why not. */
export async function mayMerge(env: PromotionEnv, tx: OrgTx, row: PromotionRow): Promise<void> {
  const target = row.targetThere ? await findBranch(tx, row.targetId) : null
  const source = await findBranch(tx, row.sourceId)
  if (!target || !source || !row.request) throw refuse('ended', 'This does not wait any more.', { promotion: row.id })
  if (isChangedThere(row.request)) throw refuse('changed_there', 'Somebody else changed the pull request at the host. Look at it there, and merge it there.', { promotion: row.id })
  if (row.request.isBehind) throw refuse('head_moved', 'Studio puts something newer into the pull request now. Look at it again in a moment.', { head: null })
  const judged = await needsOf(env, tx, null, target, source, row.sourceVersion, { row })
  refuseStep(judged, target)
  if (waitsFor(judged)) throw refuse('needs_yes', 'Somebody who may release the project has to say yes first.', { promotion: row.id })
}

export async function detailsOfPromotion(env: PromotionEnv, tx: OrgTx, actor: PromotionActor, projectId: string, id: string): Promise<StudioPromotionDetails> {
  const mainId = await mainIdOf(tx, projectId)
  const row = await findPromotion(tx, mainId, id)
  if (!row) throw noPromotion()
  const promotion = promotionJson(row)
  const nothing = { answer: false, yes: false, renew: false, withdraw: false, undo: false, merge: false }
  const target = row.targetThere ? await findBranch(tx, row.targetId) : null
  const mayRelease = target !== null && (await mayReleaseProject(tx, target.id, actor.userId))
  const mayWrite = target !== null && mayEdit(actor) && (!target.isProtected || mayRelease)
  if (row.state === 'done') {
    const all = await Branches.of(tx, mainId)
    const first = row.undoneAt || !target ? [] : idsOf(all.history.laterWith(edgeOf(all, id)) as KnownEdge[])
    return { promotion, needs: null, stale: null, may: { ...nothing, undo: mayWrite && !row.undoneAt }, first }
  }
  if (row.state !== 'asked' && row.state !== 'open') return { promotion, needs: null, stale: null, may: nothing, first: [] }
  const source = await findBranch(tx, row.sourceId)
  const isOpen = target !== null && row.sourceThere && source !== null
  const conflicts = isOpen ? (await whatComes(tx, target, source, row.sourceVersion, row.decisions)).conflicts.length : 0
  const request = row.state === 'open' ? row.request : null
  const judged = target && source && (await needsOf(env, tx, null, target, source, row.sourceVersion, { row }))
  const holds = judged !== null && judged.missing.length === 0 && judged.passage?.kind !== 'skips'
  return {
    promotion, needs: judged && judged.needs, stale: conflicts > 0 ? 'conflicts' : isOpen && source.version > row.sourceVersion ? 'source' : null,
    may: {
      answer: isOpen && mayRelease,
      // a pull request that needs no yes comes in when somebody merges it
      yes: isOpen && mayRelease && holds && judged.helps(actor.userId) && !(request && judged.needs.yes === null),
      renew: isOpen && mayEdit(actor) && !request?.isMerged && !(request && isChangedThere(request)), withdraw: mayEdit(actor) && !request?.isMerged, undo: false,
      merge: isOpen && mayEdit(actor) && !!request && request.number !== null && !isChangedThere(request) && !request.isBehind && !request.isMerged && holds && !waitsFor(judged),
    },
    first: [],
  }
}
