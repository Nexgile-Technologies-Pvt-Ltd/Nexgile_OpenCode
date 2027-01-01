/**
 * The library of judges (QUA-1, docs/agents/judges.md): written once by the organisation for all its projects, beside those that come with the
 * program.
 *
 * - **A new version changes no project.** A person takes it into each of them (`project.ts`), so a release says what it said when it was signed.
 * - **The file of a project says which version it has.** Nothing has to be kept up to date when somebody goes back to an old version of the
 *   project, or gets its files from Git.
 * - **The words keep their authors.** Whoever wrote something in a judge cannot approve the release of a project that took it (STU-8).
 * - **A program is read by somebody else first** (EVA-5, `programs.ts`): a version of a judge that is one waits, and no project takes it before a second person has approved it.
 *
 * Every change writes its audit row in its own transaction. No row and no log line holds a word of a judge or of an answer.
 */
import { idFrom } from '@nexgile/agent-spec/edit'
import { judgeOf, looksAt, READY, READY_SEVERITIES } from '@nexgile/agent-spec/judges'
import { READY_JUDGES, type PackageJudge, type ReadyJudgeId } from '@nexgile/agent-spec/schema'
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_JUDGE_LIMITS as L, type StudioJudge, type StudioJudgeAt, type StudioJudgeInfo, type StudioJudgeList, type StudioJudgeNew, type StudioJudgeVersionState, type StudioJudgeWrite } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { StudioActor, StudioEnv } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { stopOrder } from '../runtimes/orders.ts'
import { mayDecide } from './decide.ts'
import { asksTheSame, countsOf, countsOfReady, newVersionOf, readJudge, readyOf, scriptOf } from './file.ts'
import * as db from './store.ts'

export interface Writer extends StudioActor {
  userId: string
}
/** Who asks. `approves` and `writes`: what their place in the organisation lets them. */
export interface Caller extends Writer {
  approves: boolean
  writes: boolean
}
export type Reader = Pick<Caller, 'userId' | 'approves' | 'writes'>

export function record<A extends AuditAction>(env: Pick<StudioEnv, 'audit'>, tx: OrgTx, by: StudioActor, action: A, judge: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_judge', id: judge }, outcome: 'success', ...by.meta, details }, tx)
}

export const noJudge = () => new ApiError('not_found', 'There is no such judge.')
export const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

export const isReady = (id: string): boolean => (READY_JUDGES as readonly string[]).includes(id)
export const ofId = (id: string): db.Of => (isReady(id) ? { judgeId: null, ready: id } : { judgeId: id, ready: null })

/** The newest version of a judge of either kind, with its file. */
export async function openJudge(tx: OrgTx, id: string): Promise<{ row: db.JudgeRow | null; name: string; version: number; file: PackageJudge }> {
  const ready = readyOf(id)
  if (ready) return { row: null, name: ready.name, version: ready.version, file: ready.file }
  const row = isReady(id) ? null : await db.findJudge(tx, id)
  if (!row) throw noJudge()
  return { row, name: row.name, version: row.version, file: readJudge(row.name, (await db.findVersion(tx, id, row.version))!.file)! }
}

/** The judge of the library that a file of a project is, by its name and its version. */
export interface FromLibrary {
  id: string
  version: number
  newest: number
  /** It asks something else here. How bad its findings are is no question: a project may be stricter. */
  changed: boolean
  /** As the library has it in this version. Null: that version is not kept any more. */
  theirs: PackageJudge | null
  /** Of this version. A project whose judge is a program has it before somebody has approved it for the others. */
  state: StudioJudgeVersionState
}
/** `programOf`: the text of a file of the project, when it is to be compared too. */
export async function fromLibrary(tx: OrgTx, name: string, file: PackageJudge | null, programOf?: (path: string) => string | undefined): Promise<FromLibrary | null> {
  if (!file?.version) return null
  if (file.ready !== undefined) {
    const ready = readyOf(file.ready)
    return ready && file.version <= ready.version ? { id: file.ready, version: file.version, newest: ready.version, changed: false, theirs: { ...ready.file, version: file.version }, state: 'open' } : null
  }
  const row = await db.findByName(tx, name)
  if (!row || file.version > row.newest) return null
  const at = await db.findVersion(tx, row.id, file.version)
  const theirs = at && readJudge(name, at.file)
  const isOther = file.code !== undefined && programOf !== undefined && programOf(scriptOf(file.code)) !== at?.code?.text
  return { id: row.id, version: file.version, newest: row.version, changed: theirs === null || !asksTheSame(theirs, file) || isOther, theirs, state: at?.state ?? 'open' }
}

/** So many projects have it in this version. */
type Has = Awaited<ReturnType<typeof db.countsInProjects>>[number]
interface Numbers {
  agreements: Awaited<ReturnType<typeof db.agreements>>
  marked: Map<string, number>
  /** Of this judge, and perhaps of others with it. */
  has: readonly Has[]
}

function infoOf(j: Omit<StudioJudgeInfo, 'agreement' | 'marked' | 'projects' | 'older'>, { agreements, marked, has }: Numbers): StudioJudgeInfo {
  // a number that the library never gave comes from another library
  const mine = has.filter(({ name, ready, version }) => version <= j.version && (j.isReady ? ready === j.id : ready === null && name === j.name))
  const sum = (some: readonly Has[]) => some.reduce((all, { projects }) => all + projects, 0)
  return {
    ...j,
    agreement: agreements.get(`${j.id}:${j.version}`) ?? null,
    marked: marked.get(`${j.id} ${db.scaleKey(j.counts)}`) ?? 0,
    projects: sum(mine),
    older: sum(mine.filter(({ version }) => version < j.version)),
  }
}

/** Of a version from before it was written down: its file says it. */
function looksOf(name: string, file: string | null): string[] {
  const judge = file === null ? null : readJudge(name, file)
  const read = judge && judgeOf(judge)
  return read ? looksAt(read) : ['answer']
}
const rowInfo = ({ id, name, title, about, version, newest, state, newestState, language, kind, least, most, goodFrom, looksAt: looks, file, writtenBy, writtenByName, writtenAt }: db.JudgeRow) => ({
  id, name, isReady: false, title, about, version, language, state, waiting: newestState === 'waits' ? newest : null, counts: { kind, least, most, goodFrom }, looksAt: looks ?? looksOf(name, file), writtenBy: person(writtenBy, writtenByName), writtenAt: writtenAt.toISOString(),
})
function readyInfo(id: string) {
  const { name, title, about, version, judge } = readyOf(id)!
  return { id: name as StudioJudgeInfo['id'], name, isReady: true, title, about, version, language: null, state: 'open' as const, waiting: null, counts: countsOf(judge), looksAt: looksAt(judge), writtenBy: null, writtenAt: null }
}

/** Those of the program first, in their own order, and then those of the organisation by their titles. */
export async function listJudges(tx: OrgTx): Promise<StudioJudgeList> {
  const [agreements, marked, has] = [await db.agreements(tx), await db.markedCounts(tx), await db.countsInProjects(tx)]
  // each of 1,000 judges looks at its own numbers alone
  const [byName, byReady] = [Map.groupBy(has, ({ name }) => name), Map.groupBy(has, ({ ready }) => ready)]
  return {
    judges: [
      ...READY.map(({ id }) => infoOf(readyInfo(id), { agreements, marked, has: byReady.get(id) ?? [] })),
      ...(await db.listJudges(tx)).map((row) => infoOf(rowInfo(row), { agreements, marked, has: byName.get(row.name) ?? [] })),
    ],
    limit: L.judges,
  }
}

/** How bad its findings are, as every project gets it (EVA-2). */
async function severityOfJudge(tx: OrgTx, id: string, file: PackageJudge): Promise<StudioJudge['severity']> {
  if (!isReady(id)) return { now: file.severity ?? null, ready: null, isOwn: false, changedBy: null, changedAt: null }
  const ready = READY_SEVERITIES[id as ReadyJudgeId]
  const own = (await db.severities(tx)).get(id)
  return { now: own?.severity ?? ready, ready, isOwn: own !== undefined, changedBy: own ? person(own.changedBy, own.changedByName) : null, changedAt: own?.changedAt.toISOString() ?? null }
}

/** The version of a judge that waits for somebody who reads its program. */
async function waitingOf(tx: OrgTx, by: Reader, row: db.JudgeRow): Promise<StudioJudge['waits']> {
  const at = row.newestState === 'waits' ? await db.findVersion(tx, row.id, row.newest) : null
  if (!at?.code) return null
  return {
    version: row.newest, file: readJudge(row.name, at.file)! as Record<string, unknown>, code: at.code, note: at.note, writtenBy: person(at.writtenBy, at.writtenByName), writtenAt: at.writtenAt.toISOString(),
    mayDecide: await mayDecide(tx, by, row, row.newest, 'waits'),
  }
}

export async function getJudge(tx: OrgTx, by: Reader, id: string): Promise<StudioJudge> {
  const { row, name, version, file } = await openJudge(tx, id)
  // a project can have a ready one under another name, so all files are looked at
  const usesIn = async () => (row ? await db.inProjects(tx, name) : (await db.inProjects(tx, null)).filter(({ ready }) => ready === id)).filter((one) => (row ? one.ready === null : true) && one.version <= (row?.newest ?? version))
  const uses = await usesIn()
  const numbers = { agreements: await db.agreements(tx, row ? id : null), marked: await db.markedCounts(tx), has: uses.map((one) => ({ ...one, projects: 1 })) }
  return {
    judge: infoOf(row ? rowInfo(row) : readyInfo(id), numbers),
    file,
    code: row?.language ? (await db.findVersion(tx, id, version))!.code : null,
    waits: row ? await waitingOf(tx, by, row) : null,
    versions: row ? await db.versionsOf(tx, id) : [],
    uses: [...uses.filter((one) => one.version < version), ...uses.filter((one) => one.version >= version)].map(db.useJson),
    unseen: row && by.writes ? (await forNobody(tx, usesIn)).length - uses.length : 0,
    severity: await severityOfJudge(tx, id, file),
  }
}

export async function getVersion(tx: OrgTx, id: string, version: number): Promise<StudioJudgeAt> {
  const { row, name, file } = await openJudge(tx, id)
  // the program keeps every version of a ready judge, because the projects that have an older one go on with it
  const at = row ? await db.findVersion(tx, id, version) : countsOfReady(id, version) && { file: null, note: '', code: null }
  if (!at) throw new ApiError('not_found', 'This version of the judge is not kept.')
  return { version, file: at.file === null ? { ...file, version } : readJudge(name, at.file)!, code: at.code, note: at.note }
}

// ── writing ──────────────────────────────────────────────────────────────────

export async function createJudge(env: StudioEnv, tx: OrgTx, by: Caller, input: z.output<typeof StudioJudgeNew>): Promise<StudioJudge> {
  const taken = await db.namesInUse(tx)
  if (taken.size >= L.judges) throw new ApiError('limit_reached', `An organisation can have at most ${L.judges} judges. Delete one that nobody needs.`, { details: { limit: 'studio_judges', max: L.judges } })
  if (input.name !== undefined && (taken.has(input.name) || isReady(input.name))) throw conflict('name_taken', `The library has a judge "${input.name}" already.`, { name: input.name })
  // the title is looked at with the rest of the file
  const title = typeof input.file.title === 'string' ? input.file.title.slice(0, 200) : ''
  const name = input.name ?? idFrom(title, 'judge', new Set([...taken, ...READY_JUDGES]))
  const version = await db.firstVersion(tx, name)
  const { counts, file, title: said, about, looksAt: looks } = newVersionOf(name, version, input.file)
  const id = Bun.randomUUIDv7()
  await db.insertJudge(tx, id, name, { ...counts, file, title: said, about, looksAt: looks, code: null, version, note: input.note, userId: by.userId, at: new Date(env.now()) })
  await record(env, tx, by, 'studio.judge.written', id, { version, kind: counts.kind })
  return getJudge(tx, by, id)
}

/** Of a judge that a model asks. One that is a program gets its versions out of a project (`programs.ts`). */
export async function writeJudge(env: StudioEnv, tx: OrgTx, by: Caller, id: string, { base, file: sent, note }: z.output<typeof StudioJudgeWrite>): Promise<StudioJudge> {
  const held = await db.lockJudge(tx, id, 'change')
  if (!held) throw noJudge()
  const version = held.version + 1
  const { counts, file, title, about, looksAt: looks } = newVersionOf(held.name, Math.min(version, L.versionNumber), sent)
  const newest = await openJudge(tx, id)
  if (newest.row?.language) throw conflict('is_program', 'This judge is a program. A new version of it comes out of a project: "Propose it" there.')
  // also a second click, or what somebody else wrote meanwhile in the same words
  if (Bun.deepEquals({ ...readJudge(held.name, file)!, version: held.version }, newest.file, true)) return getJudge(tx, by, id)
  if (base !== held.version) throw conflict('newer_version', 'Somebody wrote a newer version of this judge.', { base, currentVersion: held.version })
  if (held.version >= L.versionNumber) throw new ApiError('limit_reached', 'This judge was changed too often. Make a new one.', { details: { limit: 'studio_judge_versions', max: L.versionNumber } })
  await db.addVersion(tx, id, held.name, { ...counts, file, title, about, looksAt: looks, code: null, version, note, userId: by.userId, at: new Date(env.now()) }, L.versions)
  await record(env, tx, by, 'studio.judge.written', id, { version, kind: counts.kind })
  return getJudge(tx, by, id)
}

/** For good, with its answers and their marks. The projects that have it keep it. */
export async function deleteJudge(env: StudioEnv, tx: OrgTx, by: Caller, id: string): Promise<void> {
  if (!(await db.lockJudge(tx, id, 'change'))) throw noJudge()
  const { judge } = await getJudge(tx, by, id)
  // nobody waits for what a Runtime asks it now
  for (const open of await db.openMeasurements(tx, ofId(id))) await forNobody(tx, () => stopOrder(env, tx, by, open))
  await db.deleteJudge(tx, id)
  await record(env, tx, by, 'studio.judge.deleted', id, { projects: judge.projects })
}
