/**
 * The judges of a project (QUA-1, docs/agents/judges.md): which ones it has, which of them come from the library, and what they are going to
 * cost. A project holds a copy of a judge, `judges/<name>.yaml`, with the number of its version. So a release judges as it was signed, and a
 * newer version of the library changes nothing before a person takes it.
 */
import { judgeNeedsKnown, judgeOf } from '@nexgile/agent-spec/judges'
import { PACKAGE_LIMITS, type PackageJudge } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import type { StudioJudgeTake, StudioProjectJudge, StudioProjectJudges, StudioSaved } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { refuseLocked } from '../locks/check.ts'
import { holdProject, knownVersion, openProject, saveVersion, type StudioEnv } from '../projects/service.ts'
import { readFiles, versionJson, type ProjectRow } from '../projects/store.ts'
import { lastReport, publishedOf } from '../releases/store.ts'
import { runTests } from '../tests/run.ts'
import { casesAsTests } from '../tests/service.ts'
import type { Judging, Texts } from '../tests/tasks.ts'
import { asksTheSame, countsOf, OF_PROJECT, pathOf, readJudge, readyOf, writeJudge, type Fields } from './file.ts'
import { conflict, record, type Writer } from './library.ts'
import * as db from './store.ts'

const tooLarge = () => new ApiError('validation_failed', 'Reading this package takes too long. Make its largest files smaller.', { details: { reason: 'too_long' } })

async function filesOf(tx: OrgTx, project: ProjectRow): Promise<Texts> {
  return (await readFiles(tx, project.id, project.version)).map(({ path, content }) => [path, content])
}

/** The judge of the library that a file of a project is, by its name and its version. */
interface FromLibrary {
  id: string
  version: number
  newest: number
  changed: boolean
}
async function fromLibrary(tx: OrgTx, name: string, file: PackageJudge | null): Promise<FromLibrary | null> {
  if (!file?.version) return null
  if (file.ready !== undefined) {
    const ready = readyOf(file.ready)
    return ready && file.version <= ready.version ? { id: file.ready, version: file.version, newest: ready.version, changed: false } : null
  }
  const row = await db.findByName(tx, name)
  if (!row || file.version > row.version) return null
  const at = await db.findVersion(tx, row.id, file.version)
  const theirs = at && readJudge(name, at.file)
  return { id: row.id, version: file.version, newest: row.version, changed: theirs === null || !asksTheSame(theirs, file) }
}

/** What the judges of this project say about themselves, and how much they are going to judge. Null when the package is too large for it. */
async function judgingOf(tx: OrgTx, project: ProjectRow, files: Texts): Promise<Judging | null> {
  const last = await lastReport(tx, project)
  const { locked } = await casesAsTests(tx, project)
  return runTests({ task: 'judging', files, locked, report: last?.report.report ?? null, hasActive: (await publishedOf(tx, project.id)).length > 0 })
}

export async function judgesOfProject(tx: OrgTx, projectId: string): Promise<StudioProjectJudges> {
  const project = await openProject(tx, projectId)
  const found = await judgingOf(tx, project, await filesOf(tx, project))
  if (!found) throw tooLarge()
  const judges: StudioProjectJudge[] = []
  for (const { name, file, tests } of found.judges) {
    const judge = file && judgeOf(file)
    judges.push({ name, title: file?.title ?? null, counts: judge && countsOf(judge), of: (await fromLibrary(tx, name, file)) as StudioProjectJudge['of'], isOn: file !== null && (file.for === 'every_test' || judgeNeedsKnown(file)), tests })
  }
  return { version: project.version, judges, judging: await costOf(tx, found, judges) }
}

/** What judging costs before anybody starts it: with the costs of the last report, and for a judge that is not in it with those of its last measurement. */
async function costOf(tx: OrgTx, { judges: files, planned, tests, runs }: Judging, judges: readonly StudioProjectJudge[]): Promise<StudioProjectJudges['judging']> {
  const looks = planned.some(({ each }) => each === null) ? await db.costsOfLooks(tx) : new Map<string, number>()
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

/** Turns a judge of a project on or off, takes one out of the library, or its newer version. */
export async function useJudge(env: StudioEnv, tx: OrgTx, by: Writer, projectId: string, input: z.output<typeof StudioJudgeTake>): Promise<StudioSaved> {
  const project = await holdProject(tx, projectId)
  await refuseLocked(env, tx, projectId, 'project')
  const { name, on, version, base, replace, message } = input
  if (base !== project.version) throw conflict('newer_version', 'Somebody saved a newer version.', { base, currentVersion: project.version, conflicts: [], total: 0 })
  const path = pathOf(name)
  const files = await filesOf(tx, project)
  const mine = files.find(([at]) => at === path)?.[1]
  const here = mine === undefined ? null : readJudge(name, mine)
  if (mine !== undefined && !here && version === undefined) throw conflict('broken_judge', 'Nobody can read what is written in the file of this judge. Repair it first.', { file: path })

  const save = async (content: string | null, writers: string[] = []) =>
    content === mine || (content === null && mine === undefined)
      ? { saved: false as const, version: versionJson(await knownVersion(tx, projectId, project.version)), joined: null }
      : saveVersion(env, tx, by, projectId, { base, message, files: content === null ? [] : [{ path, content }], deleted: content === null ? [path] : [] }, 'person', writers.filter((id) => id !== by.userId))

  if (here && version === undefined) {
    if (on) return save(writeJudge(name, withProject(here, here, true), mine))
    const found = await runTests({ task: 'judging', files, locked: [], report: null, hasActive: false })
    if (!found) throw tooLarge()
    // a test that names it would ask for a judge that is not there
    return save(found.judges.find((one) => one.name === name)!.tests > 0 ? writeJudge(name, withProject(here, here, false), mine) : null)
  }

  const row = await db.findByName(tx, name)
  if (row) await db.lockJudge(tx, row.id, 'use')
  const ready = readyOf(name)
  const newest = ready ?? (row && { version: row.version })
  if (!newest) throw new ApiError('not_found', 'The library has no such judge.')
  if (version !== undefined && version !== newest.version) throw conflict('newer_judge', 'Somebody wrote a newer version of this judge.', { version: newest.version })
  if (mine === undefined && !on && version === undefined) return save(null)
  const from = await fromLibrary(tx, name, here)
  if (mine !== undefined && !replace) {
    if (!from || (ready ? here!.ready !== name : here!.ready !== undefined)) throw conflict('name_taken', `This project has a judge "${name}" of its own.`, { name })
    if (from.changed) throw conflict('changed_here', 'This project has changed the judge. The version of the library would take the place of the change.', { name })
  }
  if (mine === undefined && files.filter(([at]) => at.startsWith('judges/')).length >= PACKAGE_LIMITS.judges) {
    throw new ApiError('limit_reached', `A package can have at most ${PACKAGE_LIMITS.judges} judges.`, { details: { limit: 'studio_package_judges', max: PACKAGE_LIMITS.judges } })
  }
  // of a ready judge a project may say from which result on an answer is good, and which model judges
  const theirs = ready ? ({ ...(here?.ready === name && !replace ? here : ready.file), version: ready.version } as Fields) : (readJudge(name, (await db.findVersion(tx, row!.id, newest.version))!.file) as Fields)
  // of a ready judge only the version is another one, so the comments of the project stay too
  const before = ready && here?.ready === name && !replace ? mine : undefined
  const saved = await save(writeJudge(name, withProject(theirs, here ?? {}, on), before), row ? await db.writersOf(tx, row.id, newest.version, from?.version ?? 0) : [])
  await record(env, tx, by, 'studio.judge.taken', ready ? name : row!.id, { projectId, from: from?.version ?? null, number: newest.version, version: saved.version.version, on })
  return saved
}
