/**
 * The judges of a project (QUA-1, docs/agents/judges.md): which ones it has, which of them come from the library, and what they are going to
 * cost. A project holds a copy of a judge, `judges/<name>.yaml`, with the number of its version. So a release judges as it was signed, and a
 * newer version of the library changes nothing before a person takes it.
 */
import { idFrom } from '@nexgile/agent-spec/edit'
import { costAtPrice, costLike, judgeNeedsKnown, judgeOf, READY, severityScale } from '@nexgile/agent-spec/judges'
import { type JudgeSeverity, PACKAGE_LIMITS, type PackageJudge, type ReadyJudgeId } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import type { StudioJudgeInfo, StudioJudgeProposal, StudioJudgeSeveritiesSet, StudioJudgesTake, StudioJudgeTake, StudioProjectJudge, StudioProjectJudges, StudioSaved } from '@nexgile/platform-client'
import { piModelPricing } from '@nexgile/shared/config/models-pi'
import type { z } from 'zod'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { allowsInProject, type ProjectStanding } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseChange } from '../branches/check.ts'
import { holdProject, knownVersion, openProject, saveVersion, type StudioEnv } from '../projects/service.ts'
import { readAgentFiles, readFiles, versionJson, type ProjectRow } from '../projects/store.ts'
import { lastReport, lastPublished, type Published } from '../releases/store.ts'
import { listRuntimes } from '../runtimes/store.ts'
import { runTests } from '../tests/run.ts'
import { casesOfRelease } from '../tests/service.ts'
import type { Judging, Texts } from '../tests/tasks.ts'
import { countsOf, OF_PROJECT, pathOf, readJudge, readyOf, scriptOf, writeJudge, type Fields } from './file.ts'
import { type Caller, conflict, fromLibrary, type FromLibrary, record } from './library.ts'
import { isUsedElsewhere, programHere, replacedBy } from './program-files.ts'
import { isLooser, isLowered, judgeFiles, olderRuntimes, organizationSays, requireSeverity } from './severity.ts'
import * as db from './store.ts'

export const tooLarge = () => new ApiError('validation_failed', 'Reading this package takes too long. Make its largest files smaller.', { details: { reason: 'too_long' } })

export async function filesOf(tx: OrgTx, project: ProjectRow): Promise<Texts> {
  return (await readFiles(tx, project.id, project.version)).map(({ path, content }) => [path, content])
}

/** What the judges of this project say about themselves, and how much they are going to judge. Null when the package is too large for it. */
async function judgingOf(tx: OrgTx, project: ProjectRow, files: Texts, released: Published | undefined): Promise<Judging | null> {
  const last = await lastReport(tx, project)
  const { locked } = await casesOfRelease(tx, project)
  const before = released && (await readAgentFiles(tx, released.projectId, released.projectVersion)).map(({ path, content }): Texts[number] => [path, content])
  return runTests({ task: 'judging', files, locked, report: last?.report.report ?? null, hasActive: released !== undefined, before: before ?? null })
}

/** Whoever may write the rules of the organisation may also say that a finding is less bad for an agent that sees people. */
const writesRules = (actor: ProjectStanding): boolean => allowsInProject(actor, 'studio.runtime.manage')

export async function judgesOfProject(tx: OrgTx, actor: ProjectStanding, projectId: string): Promise<StudioProjectJudges> {
  const project = await openProject(tx, projectId)
  const released = (await lastPublished(tx, projectId)) ?? undefined
  const files = await filesOf(tx, project)
  const texts = new Map(files)
  const found = await judgingOf(tx, project, files, released)
  if (!found) throw tooLarge()
  const [looks, older, prices] = [await db.costsOfLooks(tx), await olderRuntimes(tx), await pricesOfRoles(tx)]
  const says = await organizationSays(tx, new Map(found.judges.flatMap(({ name, file }) => (file ? [[name, file] as const] : []))))
  const judges: StudioProjectJudge[] = []
  for (const { name, file, tests } of found.judges) {
    const judge = file && judgeOf(file)
    const from = await fromLibrary(tx, name, file, (path) => texts.get(path))
    judges.push({
      name, title: file?.title ?? null, counts: judge && countsOf(judge), language: file?.code?.language ?? null,
      of: from && { id: from.id as StudioJudgeInfo['id'], version: from.version, newest: from.newest, changed: from.changed, state: from.state },
      isOn: file !== null && (file.for === 'every_test' || judgeNeedsKnown(file)), tests,
      severity: { own: file?.severity ?? null, organization: says.get(name)?.severity ?? null, isLooser: file !== null && isLooser(file, says.get(name), { hasOlder: older.length > 0, had: found.said.includes(name) }) },
    })
  }
  return {
    version: project.version, judges, judging: costOf(looks, found, judges), since: released?.version ?? null,
    proposal: found.proposal.map(({ agents, ...one }) => ({ ...one, agents: agents.map((id) => found.titles[id] ?? id), isNew: found.isNew.includes(one.ready), cost: costOfHundred(looks, found, prices, one.ready) })),
    severity: { seesPeople: found.seesPeople, mayLower: found.seesPeople === null || writesRules(actor), olderRuntimes: older },
  }
}

type Prices = Map<string, NonNullable<ReturnType<typeof piModelPricing>>>

/** The list prices of the models that connected Runtimes have for each role, those of their areas for tests first. A name of the customer's own has none. */
async function pricesOfRoles(tx: OrgTx): Promise<Prices> {
  const areas = (await listRuntimes(tx)).flatMap(({ said }) => ('areas' in said ? said.areas : [])).toSorted((a, b) => Number(b.isTest) - Number(a.isTest))
  const prices: Prices = new Map()
  for (const { role, model, writes } of areas.flatMap(({ models = [] }) => models)) {
    const price = writes === false || prices.has(role) ? undefined : piModelPricing(model)
    if (price) prices.set(role, price)
  }
  return prices
}

/** What a judge costs when it looks at the answers of 100 runs: as it was measured, or about, by what the others cost, or by the price of the model that a Runtime has for it. */
function costOfHundred(looks: ReadonlyMap<string, number>, { judges, last }: Judging, prices: Prices, id: ReadyJudgeId): StudioJudgeProposal['cost'] {
  const { version, judge } = readyOf(id)!
  // a program costs nothing
  if (judge.kind !== 'model') return { usd: '0.000000', isAbout: false }
  const measured = looks.get(`${id}:${version}`)
  if (measured !== undefined) return { usd: (measured * 100).toFixed(6), isAbout: false }
  const known = [
    ...READY.flatMap((one) => {
      const [each, other] = [looks.get(`${one.id}:${one.version}`), readyOf(one.id)!.judge]
      return each === undefined || other.kind !== 'model' ? [] : [{ judge: other, each }]
    }),
    ...judges.flatMap(({ name, file }) => {
      const other = file && judgeOf(file)
      return other?.kind === 'model' && Object.hasOwn(last, name) ? [{ judge: other, each: last[name]! }] : []
    }),
  ]
  const price = prices.get(judge.role)
  const each = costLike(judge, known) ?? (price ? costAtPrice(judge, price) : null)
  return each === null ? null : { usd: (each * 100).toFixed(6), isAbout: true }
}

/** What judging costs before anybody starts it: with the costs of the last report, and for a judge that is not in it with those of its last measurement. */
function costOf(looks: ReadonlyMap<string, number>, { judges: files, planned, tests, runs }: Judging, judges: readonly StudioProjectJudge[]): StudioProjectJudges['judging'] {
  const each = planned.map((one) => {
    if (one.each !== null) return { ...one, from: 'report' as const }
    const of = judges.find(({ name }) => name === one.judge)?.of
    const look = of && !of.changed ? looks.get(`${of.id}:${of.version}`) : undefined
    const judge = files.find(({ name }) => name === one.judge)?.file
    return look === undefined ? { ...one, from: null } : { ...one, each: look * (judge?.judges ?? 1), from: 'measurements' as const }
  })
  const unknown = each.filter((one) => one.each === null).map(({ judge }) => judge)
  const sources = new Set(each.map(({ from }) => from).filter((from) => from !== null))
  return {
    tests, runs, answers: planned.reduce((sum, { answers }) => sum + answers, 0) * runs, unknown,
    costUsd: unknown.length > 0 ? null : each.reduce((sum, { answers, each: cost }) => sum + answers * runs * cost!, 0).toFixed(6),
    from: sources.size === 2 ? 'both' : ([...sources][0] ?? null),
  }
}

// ── taking one ───────────────────────────────────────────────────────────────

/**
 * `judge` with the fields that the project decides taken from `project`, and with `for` as asked. One that compares with a known answer never
 * judges every test: only a test that names it can give that answer. So on means for it that the project has it.
 */
function withProject(judge: Fields, project: Fields, isWanted: boolean): Fields {
  const on = isWanted && !judgeNeedsKnown(judge as PackageJudge)
  const { for: _, ...kept } = { ...judge, ...Object.fromEntries(OF_PROJECT.flatMap((field) => (project[field] === undefined ? [] : [[field, project[field]]]))) } as Fields
  return on ? { ...kept, for: 'every_test' } : kept
}

/** Who changes a project, with their role in the organisation and their right on the project. */
export type JudgeActor = Caller & ProjectStanding

/**
 * How bad the findings of a judge are in the project that takes it (EVA-2): as the organisation says, or as the project said when that is stricter. A project whose judge is as the version of
 * the library was gets what the new version says, and one that says nothing gets nothing new with another version of the program. As long as a Runtime of before is connected, nothing is
 * written: it would refuse the package.
 */
async function severityToTake(tx: OrgTx, name: string, theirs: PackageJudge, here: PackageJudge | null, from: FromLibrary | null): Promise<JudgeSeverity | undefined> {
  if ((await olderRuntimes(tx)).length > 0 || (here && !here.severity && theirs.ready !== undefined)) return here?.severity
  const says = theirs.ready === undefined ? { severity: theirs.severity, goodFrom: 0, isOwn: true } : (await organizationSays(tx, new Map([[name, theirs]]))).get(name)
  const hasOwn = here?.severity !== undefined && !Bun.deepEquals(here.severity, from?.theirs?.severity)
  return hasOwn && !isLooser({ ...theirs, severity: here.severity }, says && { ...says, goodFrom: severityScale(judgeOf(theirs)!).goodFrom }) ? here.severity : says?.severity
}

/** 403, unless this person may say that a finding of these judges is less bad than before. A package that is too large to look into could have agents that see people. */
async function requireLowering(actor: ProjectStanding, projectId: string, files: Texts, lowered: readonly string[]): Promise<boolean> {
  if (lowered.length === 0) return false
  const found = await runTests({ task: 'judging', files, locked: [], report: null, hasActive: false })
  const seesPeople = found === null || found.seesPeople !== null
  if (!seesPeople || writesRules(actor)) return seesPeople
  throw new AuthzRefusal('studio.runtime.manage', 'needs_rules_role', 'forbidden', {
    message: `An agent of this project sees people${found?.seesPeople ? ` ("${found.seesPeople}")` : ''}. Only an Owner or Admin can say that a finding of a judge is less bad than before.`,
    details: { reason: 'needs_rules_role', judges: lowered }, target: { studio_project_id: projectId },
  })
}

/** Turns a judge of a project on or off, takes one out of the library, or its newer version. */
export async function useJudge(env: StudioEnv, tx: OrgTx, by: JudgeActor, projectId: string, input: z.output<typeof StudioJudgeTake>): Promise<StudioSaved> {
  const project = await holdProject(tx, projectId)
  await refuseChange(env, tx, by, projectId, 'project')
  const { name, on, version, base, replace, message } = input
  if (base !== project.version) throw stale(base, project)
  const path = pathOf(name)
  const files = await filesOf(tx, project)
  const texts = new Map(files)
  const mine = texts.get(path)
  const here = mine === undefined ? null : readJudge(name, mine)
  if (mine !== undefined && !here && version === undefined) throw conflict('broken_judge', 'Nobody can read what is written in the file of this judge. Repair it first.', { file: path })

  /** `beside`: the program of the judge, and null for the file of one that nobody needs any more. */
  const save = async (content: string | null, writers: string[] = [], beside: ReadonlyArray<readonly [path: string, content: string | null]> = []) => {
    const changed = [[path, content] as const, ...beside].filter(([at, next]) => next !== (texts.get(at) ?? null))
    if (changed.length === 0) return { saved: false as const, version: versionJson(await knownVersion(tx, projectId, project.version)), joined: null }
    const [kept, gone] = [changed.flatMap(([at, next]) => (next === null ? [] : [{ path: at, content: next }])), changed.flatMap(([at, next]) => (next === null ? [at] : []))]
    return saveVersion(env, tx, by, projectId, { base, message, files: kept, deleted: gone }, 'person', writers.filter((id) => id !== by.userId))
  }

  if (here && version === undefined) {
    if (on) return save(writeJudge(name, withProject(here, here, true), mine))
    const found = await runTests({ task: 'judging', files, locked: [], report: null, hasActive: false })
    if (!found) throw tooLarge()
    // a test that names it would ask for a judge that is not there, and a program that stands nowhere else is not thrown away
    const isOnlyHere = here.code !== undefined && !(await fromLibrary(tx, name, here))
    if (isOnlyHere || found.judges.find((one) => one.name === name)!.tests > 0) return save(writeJudge(name, withProject(here, here, false), mine))
    return save(null, [], here.code && !isUsedElsewhere(files, path, here.code) ? [[scriptOf(here.code), null]] : [])
  }

  const row = await db.findByName(tx, name)
  if (row) await db.lockJudge(tx, row.id, 'use')
  const ready = readyOf(name)
  const newest = ready ?? (row && { version: row.version })
  if (!newest) throw new ApiError('not_found', 'The library has no such judge.')
  if (row && row.state !== 'open') throw conflict('not_open', 'Nobody has approved the program of this judge yet. Until somebody has read it, no other project can take it.', { version: row.version, state: row.state })
  if (version !== undefined && version !== newest.version) throw conflict('newer_judge', 'Somebody wrote a newer version of this judge.', { version: newest.version })
  if (mine === undefined && !on && version === undefined) return save(null)
  const from = await fromLibrary(tx, name, here, (at) => texts.get(at))
  if (mine !== undefined && !replace) {
    if (!from || (ready ? here!.ready !== name : here!.ready !== undefined)) throw conflict('name_taken', `This project has a judge "${name}" of its own.`, { name })
    if (from.changed) throw conflict('changed_here', 'This project has changed the judge. The version of the library would take the place of the change.', { name })
  }
  if (mine === undefined && files.filter(([at]) => at.startsWith('judges/')).length >= PACKAGE_LIMITS.judges) {
    throw new ApiError('limit_reached', `A package can have at most ${PACKAGE_LIMITS.judges} judges.`, { details: { limit: 'studio_package_judges', max: PACKAGE_LIMITS.judges } })
  }
  // of a ready judge a project may say from which result on an answer is good, and which model judges
  const at = row ? (await db.findVersion(tx, row.id, newest.version))! : null
  const written = at && readJudge(name, at.file)!
  const program = written?.code && at?.code ? programHere(name, written.code, at.code.text, files, here, from) : null
  const theirs = ready ? ({ ...(here?.ready === name && !replace ? here : ready.file), version: ready.version } as Fields) : ({ ...written, ...(program && { code: program.code }) } as Fields)
  // of a ready judge only the version is another one, so the comments of the project stay too
  const before = ready && here?.ready === name && !replace ? mine : undefined
  const { severity: _, ...asks } = theirs
  const severity = await severityToTake(tx, name, theirs as unknown as PackageJudge, here, from)
  const next = withProject({ ...asks, ...(severity && { severity }) }, here ?? {}, on)
  if (here) await requireLowering(by, projectId, files, isLowered(next as unknown as PackageJudge, here) ? [here.title] : [])
  const saved = await save(writeJudge(name, next, before), row ? await db.writersOf(tx, row.id, newest.version, from?.version ?? 0) : [], program?.files ?? replacedBy(files, path, here))
  await record(env, tx, by, 'studio.judge.taken', ready ? name : row!.id, { projectId, from: from?.version ?? null, number: newest.version, version: saved.version.version, on })
  return saved
}

export const stale = (base: number, project: ProjectRow) => conflict('newer_version', 'Somebody saved a newer version.', { base, currentVersion: project.version, conflicts: [], total: 0 })

/** Takes several judges of the program into the project, in one version (EVA-2). Each of them judges every test in which an agent works. Those that the project has stay as they are. */
export async function takeJudges(env: StudioEnv, tx: OrgTx, by: JudgeActor, projectId: string, { judges, base, message }: z.output<typeof StudioJudgesTake>): Promise<StudioSaved> {
  const project = await holdProject(tx, projectId)
  await refuseChange(env, tx, by, projectId, 'project')
  if (base !== project.version) throw stale(base, project)
  const files = await filesOf(tx, project)
  const here = judgeFiles(files)
  const has = new Set([...here.values()].flatMap(({ ready }) => ready ?? []))
  const taken = new Set(files.flatMap(([path]) => (path.startsWith('judges/') && path.endsWith('.yaml') ? [path.slice('judges/'.length, -'.yaml'.length)] : [])))
  const wanted = [...new Set(judges)].filter((id) => !has.has(id))
  if (taken.size + wanted.length > PACKAGE_LIMITS.judges) {
    throw new ApiError('limit_reached', `A package can have at most ${PACKAGE_LIMITS.judges} judges.`, { details: { limit: 'studio_package_judges', max: PACKAGE_LIMITS.judges } })
  }
  const made: Array<{ id: ReadyJudgeId; path: string; content: string; version: number }> = []
  for (const id of wanted) {
    const { file, version } = readyOf(id)!
    // a judge of the project can have the name of a ready one, and it stays what it is
    const name = idFrom(id, id, taken)
    taken.add(name)
    const severity = await severityToTake(tx, name, file, null, null)
    made.push({ id, path: pathOf(name), version, content: writeJudge(name, withProject({ ...file, id: name, ...(severity && { severity }) }, {}, true)) })
  }
  const saved = made.length === 0
    ? { saved: false as const, version: versionJson(await knownVersion(tx, projectId, project.version)), joined: null }
    : await saveVersion(env, tx, by, projectId, { base, message, files: made.map(({ path, content }) => ({ path, content })), deleted: [] }, 'person')
  for (const { id, version } of made) await record(env, tx, by, 'studio.judge.taken', id, { projectId, from: null, number: version, version: saved.version.version, on: true })
  return saved
}

/** How bad the findings of these judges are in this project (EVA-2): as strict as the organisation, or stricter. */
export async function setSeverities(env: StudioEnv, tx: OrgTx, by: JudgeActor, projectId: string, { judges, base, message }: z.output<typeof StudioJudgeSeveritiesSet>): Promise<StudioSaved> {
  const project = await holdProject(tx, projectId)
  await refuseChange(env, tx, by, projectId, 'project')
  if (base !== project.version) throw stale(base, project)
  const files = await filesOf(tx, project)
  const here = judgeFiles(files)
  const says = await organizationSays(tx, here)
  const changed: Array<{ name: string; before: PackageJudge; next: PackageJudge; content: string }> = []
  for (const [index, { name, severity }] of judges.entries()) {
    const before = here.get(name)
    if (!before) throw new ApiError('not_found', `This project has no judge "${name}" that somebody can read.`)
    requireSeverity(severity, before, `judges.${index}.severity`)
    const next = { ...before, severity }
    const mine = files.find(([path]) => path === pathOf(name))![1]
    if (!Bun.deepEquals(severity, before.severity)) changed.push({ name, before, next, content: writeJudge(name, next as Fields, mine) })
  }
  const looser = changed.filter(({ name, next }) => isLooser(next, says.get(name))).map(({ next }) => next.title)
  if (looser.length > 0) throw conflict('looser_than_organisation', `The organisation says that a finding is worse than this: ${looser.join(', ')}. A project may be stricter, never looser.`, { judges: looser })
  const lowered = changed.filter(({ before, next }) => isLowered(next, before)).map(({ next }) => next.title)
  const seesPeople = await requireLowering(by, projectId, files, lowered)
  const saved = changed.length === 0
    ? { saved: false as const, version: versionJson(await knownVersion(tx, projectId, project.version)), joined: null }
    : await saveVersion(env, tx, by, projectId, { base, message, files: changed.map(({ name, content }) => ({ path: pathOf(name), content })), deleted: [] }, 'person')
  if (changed.length > 0) await record(env, tx, by, 'studio.judge.severity_set', changed[0]!.name, { projectId, version: saved.version.version, judges: changed.length, lowered: lowered.length, seesPeople })
  return saved
}
