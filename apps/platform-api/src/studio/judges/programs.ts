/**
 * A judge that is a program, out of a project into the library (EVA-5, docs/agents/judges.md#a-program-of-your-own).
 *
 * - **Its program is written and tried in a project.** From there somebody proposes it, and then the copy of the project is that version of the library.
 * - **Somebody else reads the program first.** A version waits until a second person has approved it, and only then another project can take it. Whoever wrote in it does not decide.
 * - **The program is a file of the package.** Taking the judge writes both files into the project, and the release shows its program to whoever approves it, as any other script.
 */
import type { PackageJudge } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_JUDGE_LIMITS as L, type StudioJudge, type StudioJudgeDecide, type StudioJudgePropose } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { refuseChange } from '../branches/check.ts'
import { holdProject, saveVersion, type StudioEnv } from '../projects/service.ts'
import { type TellEnv, tellJudgeDecided, tellJudgeWaits, writersOf } from '../second-person.ts'
import { runTests } from '../tests/run.ts'
import type { Texts } from '../tests/tasks.ts'
import { isOwnWork } from './decide.ts'
import { type Fields, newVersionOf, pathOf, readJudge, scriptOf, writeJudge } from './file.ts'
import { type Caller, conflict, fromLibrary, getJudge, isReady, noJudge, record } from './library.ts'
import { filesOf, type JudgeActor, stale, tooLarge } from './project.ts'
import * as db from './store.ts'

/** The judge of the project and the text of its program, as nothing in them is wrong. */
async function programOf(files: Texts, name: string): Promise<{ file: string; judge: PackageJudge & { code: NonNullable<PackageJudge['code']> }; text: string }> {
  const path = pathOf(name)
  const texts = new Map(files)
  const file = texts.get(path)
  if (file === undefined) throw new ApiError('not_found', `This project has no judge "${name}".`)
  const judge = readJudge(name, file)
  if (!judge) throw conflict('broken_judge', 'Nobody can read what is written in the file of this judge. Repair it first.', { file: path })
  const { code } = judge
  if (!code) throw new ApiError('validation_failed', 'This judge is no program. Write it in the library itself.', { details: [{ path: 'name', message: 'is a judge that is a program' }] })
  const script = scriptOf(code)
  const text = texts.get(script)
  if (text === undefined || text === '') throw conflict('broken_judge', `The program of this judge is not there: ${script}.`, { file: script })
  const problems = await runTests({ task: 'judge_problems', files, inFiles: [path, script] })
  if (!problems) throw tooLarge()
  const [first] = problems
  if (first) throw conflict('broken_judge', `${first.message}${first.line === null ? '' : ` (${first.file}, line ${first.line})`}`, { file: first.file, line: first.line })
  return { file, judge: { ...judge, code }, text }
}

export async function proposeJudge(env: StudioEnv & TellEnv, tx: OrgTx, by: JudgeActor, projectId: string, { name, base, was, note }: z.output<typeof StudioJudgePropose>): Promise<StudioJudge> {
  const project = await holdProject(tx, projectId)
  await refuseChange(env, tx, by, projectId, 'project')
  if (base !== project.version) throw stale(base, project)
  if (isReady(name)) throw conflict('name_taken', `A judge "${name}" comes with the program. Give yours another name.`, { name })
  const files = await filesOf(tx, project)
  const { file, judge, text } = await programOf(files, name)
  const code = { language: judge.code.language, text }
  // one new judge at a time, so that two people who propose the same name do not both make it
  const taken = await db.namesInUse(tx)
  const found = await db.findByName(tx, name)
  if (found) await db.lockJudge(tx, found.id, 'change')
  const row = found && (await db.findJudge(tx, found.id))
  const id = row?.id ?? Bun.randomUUIDv7()
  const version = row ? row.newest + 1 : await db.firstVersion(tx, name)
  const { counts, file: content, title, about, looksAt } = newVersionOf(name, Math.min(version, L.versionNumber), judge as Fields, code)
  if (row) {
    const newest = (await db.findVersion(tx, id, row.newest))!
    // also a second click, or what somebody else proposed meanwhile in the same words
    if (Bun.deepEquals(newest.code, code) && Bun.deepEquals({ ...readJudge(name, content)!, version: row.newest }, readJudge(name, newest.file), true)) return getJudge(tx, by, id)
    if (row.language === null || was === null) throw conflict('name_taken', `The library has a judge "${name}" already.`, { name, id, version: row.newest, isProgram: row.language !== null })
    if (was !== row.newest) throw conflict('newer_judge', 'Somebody wrote a newer version of this judge.', { version: row.newest })
    const from = await fromLibrary(tx, name, judge)
    // what is new in the version that projects take would be lost without anybody saying so
    if (from && row.state === 'open' && from.version < row.version) throw conflict('older_copy', 'This project has an older version of the judge. Take the newer one first.', { version: row.version })
    if (row.newest >= L.versionNumber) throw new ApiError('limit_reached', 'This judge was changed too often. Make a new one.', { details: { limit: 'studio_judge_versions', max: L.versionNumber } })
  } else {
    if (was !== null) throw noJudge()
    if (taken.size >= L.judges) throw new ApiError('limit_reached', `An organisation can have at most ${L.judges} judges. Delete one that nobody needs.`, { details: { limit: 'studio_judges', max: L.judges } })
  }
  const next: db.NewVersion = { ...counts, file: content, title, about, looksAt, code, version, note, userId: by.userId, at: new Date(env.now()) }
  if (row) await db.addVersion(tx, id, name, next, L.versions)
  else await db.insertJudge(tx, id, name, next)
  // the copy in the project is this version of the library from now on. Nothing in it says something else than before
  await saveVersion(env, tx, by, projectId, { base, message: note, files: [{ path: pathOf(name), content: writeJudge(name, { ...judge, version } as Fields, file) }], deleted: [] })
  await record(env, tx, by, 'studio.judge.written', id, { version, kind: counts.kind, projectId, language: code.language })
  await tellJudgeWaits(env, tx, by.userId, { projectId, name: project.title }, { id, name })
  return getJudge(tx, by, id)
}

export async function decideJudge(env: StudioEnv & TellEnv, tx: OrgTx, by: Caller, id: string, number: number, { decision, reason }: z.output<typeof StudioJudgeDecide>): Promise<StudioJudge> {
  if (isReady(id) || !(await db.lockJudge(tx, id, 'change'))) throw noJudge()
  const row = (await db.findJudge(tx, id))!
  const version = await db.findVersion(tx, id, number)
  if (!version) throw new ApiError('not_found', 'This version of the judge is not kept.')
  const state = decision === 'approve' ? 'open' : 'refused'
  // a second click finds it done
  if (version.state === state) return getJudge(tx, by, id)
  if (version.state !== 'waits') throw conflict('decided', 'Somebody else has decided about this version.', { state: version.state })
  if (number !== row.newest) throw conflict('newer_judge', 'A newer version of this judge is there. Look at that one.', { version: row.newest })
  if (await isOwnWork(tx, by, row, number)) throw conflict('own_work', 'You wrote something in this version. Somebody else has to look at it.')
  const concerns = await writersOf(tx, 'judge', id)
  await db.setDecided(tx, id, number, { state, userId: by.userId, at: new Date(env.now()), reason })
  await record(env, tx, by, 'studio.judge.decided', id, { number, decision, own: version.writtenBy === by.userId })
  await tellJudgeDecided(env, tx, by.userId, row.name, concerns, decision)
  return getJudge(tx, by, id)
}
