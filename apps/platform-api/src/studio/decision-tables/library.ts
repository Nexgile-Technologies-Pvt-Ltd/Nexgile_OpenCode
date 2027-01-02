/**
 * The library of decision tables of an organisation (FLW-4, docs/agents/decision-tables.md): a table that several projects use, written once.
 *
 * - **It comes out of a project**, where it can be tried and has its tests. There its copy becomes a version of the library in the same step.
 * - **What comes in waits.** Somebody else than its writer looks at it and approves it, and before that no project can take it. Whoever is alone
 *   in their organisation approves their own; a release still needs a second person.
 * - **A new version changes no project.** A person takes it into each of them (`project.ts`), so a release says what it said when it was signed.
 * - **The file of a project says which version it has.** Nothing has to be kept up to date when somebody goes back to an old version of the
 *   project, or gets its files from Git.
 *
 * Every change writes its audit row in its own transaction. No row and no log line holds a word of a table.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import {
  STUDIO_DECISION_TABLE_LIMITS as L, type StudioDecisionTable, type StudioDecisionTableAt, type StudioDecisionTableChange, type StudioDecisionTableDecide, type StudioDecisionTableList, type StudioDecisionTableNew,
  type StudioDecisionTableWrite,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseOverwriting } from '../meanwhile.ts'
import { holdProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { requireInProjects } from '../rights.ts'
import { type TellEnv, tellKeptDecided, tellKeptWaits, writersOf } from '../second-person.ts'
import { isAlone, isMember } from '../skills/store.ts'
import { pathOf, type ShelvedTable, type ShelveTableTask } from './reading.ts'
import * as db from './store.ts'

/** Who asks. `approves` and `writes`: what their place in the organisation lets them. */
export interface Caller extends StudioActor {
  userId: string
  role: Parameters<typeof requireInProjects>[3]['role']
  approves: boolean
  writes: boolean
}

export function record<A extends AuditAction>(env: Pick<StudioEnv, 'audit'>, tx: OrgTx, by: StudioActor, action: A, table: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_decision_table', id: table }, outcome: 'success', ...by.meta, details }, tx)
}

export const noTable = () => new ApiError('not_found', 'There is no such table in the library.')
const noVersion = () => new ApiError('not_found', 'This version of the table is not kept.')
export const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

// ── reading ──────────────────────────────────────────────────────────────────

export async function listTables(tx: OrgTx): Promise<StudioDecisionTableList> {
  // each of 1,000 tables looks at its own numbers alone
  const has = Map.groupBy(await db.countsInProjects(tx), ({ name }) => name)
  return { tables: (await db.listTables(tx)).map((row) => db.tableJson(row, has.get(row.name) ?? [])), limit: L.tables }
}

type Versions = Awaited<ReturnType<typeof db.versionsOf>>
async function shownAt(tx: OrgTx, by: Caller, row: db.TableRow, version: Versions[number]): Promise<StudioDecisionTableAt> {
  const rule = (await db.ruleOf(tx, row.id, version.version))!
  return { ...db.versionJson(version), rule: JSON.parse(rule) as StudioDecisionTableAt['rule'], mayDecide: await mayDecide(tx, by, row, version) }
}

export async function getTable(tx: OrgTx, by: Caller, id: string): Promise<StudioDecisionTable> {
  const row = await db.findTable(tx, id)
  if (!row) throw noTable()
  const versions = await db.versionsOf(tx, id)
  const usesIn = async () => (await db.inProjects(tx, [row.name])).filter(({ version }) => version <= row.newest)
  const uses = await usesIn()
  const table = db.tableJson(row, uses.map(({ version }) => ({ version, projects: 1 })))
  const isOlder = ({ version }: { version: number }) => table.version !== null && version < table.version
  return {
    table,
    shown: await shownAt(tx, by, row, versions.find(({ version }) => version === (table.waiting ?? row.version))!),
    versions: versions.map(db.versionJson),
    uses: [...uses.filter(isOlder), ...uses.filter((one) => !isOlder(one))].map(db.useJson),
    unseen: by.writes ? (await forNobody(tx, usesIn)).length - uses.length : 0,
    mayChange: by.writes,
  }
}

export async function getVersion(tx: OrgTx, by: Caller, id: string, number: number): Promise<StudioDecisionTableAt> {
  const row = await db.findTable(tx, id)
  if (!row) throw noTable()
  const version = (await db.versionsOf(tx, id)).find((one) => one.version === number)
  if (!version) throw noVersion()
  return shownAt(tx, by, row, version)
}

// ── who decides ──────────────────────────────────────────────────────────────

async function mayDecide(tx: OrgTx, by: Caller, row: db.TableRow, { version, state }: Versions[number]): Promise<StudioDecisionTableAt['mayDecide']> {
  if (state !== 'waits') return 'decided'
  if (version !== row.newest) return 'overtaken'
  if (!by.approves) return 'no_right'
  return (await isOwnWork(tx, by, row, version)) ? 'own_work' : 'yes'
}

/** Whether they wrote something in it that nobody has approved yet. Whoever is alone in the organisation has nobody to ask. */
async function isOwnWork(tx: OrgTx, by: Caller, { id, state, version }: db.TableRow, number: number): Promise<boolean> {
  return (await db.writersOf(tx, id, number, state === 'open' ? version : 0)).includes(by.userId) && !(await isAlone(tx, by.userId))
}

export async function decide(env: StudioEnv & TellEnv, tx: OrgTx, by: Caller, id: string, number: number, { decision, reason }: z.output<typeof StudioDecisionTableDecide>): Promise<StudioDecisionTable> {
  const row = await db.lockTable(tx, id, 'change')
  if (!row) throw noTable()
  const version = (await db.versionsOf(tx, id)).find((one) => one.version === number)
  if (!version) throw noVersion()
  const state = decision === 'approve' ? 'open' : 'refused'
  // a second click finds it done
  if (version.state === state) return getTable(tx, by, id)
  if (version.state !== 'waits') throw conflict('decided', 'Somebody else has decided about this version.', { state: version.state })
  if (number !== row.newest) throw conflict('newer_table', 'A newer version of this table is there. Look at that one.', { version: row.newest })
  if (await isOwnWork(tx, by, row, number)) throw conflict('own_work', 'You wrote something in this version. Somebody else has to look at it.')
  const concerns = await writersOf(tx, 'table', id)
  await db.setDecided(tx, id, number, { state, userId: by.userId, at: new Date(env.now()), reason })
  await record(env, tx, by, 'studio.decision_table.decided', id, { number, decision, own: version.writtenBy === by.userId })
  await tellKeptDecided(env, tx, by.userId, 'table', decision, [concerns])
  return getTable(tx, by, id)
}

// ── out of a project ─────────────────────────────────────────────────────────

interface FromProject {
  projectId: string
  rule: string
  base: number
}
/** The project, held, and the file of the rule in its newest version. */
async function openRule(tx: OrgTx, by: Caller, { projectId, rule, base }: FromProject): Promise<string> {
  const project = await holdProject(tx, projectId)
  await requireInProjects(tx, 'studio.package.edit', [projectId], by)
  if (base !== project.version) throw conflict('newer_version', 'Somebody saved a newer version of this project.', { base, currentVersion: project.version, conflicts: [], total: 0 })
  const [file] = await readFiles(tx, projectId, project.version, [pathOf(rule)])
  if (!file) throw new ApiError('not_found', `This project has no rule "${rule}".`, { details: { reason: 'no_rule' } })
  return file.content
}

async function shelved(task: ShelveTableTask): Promise<Extract<ShelvedTable, { ok: true }>> {
  const answer = await packageReading().shelveTable(task)
  if (!answer) throw new ApiError('validation_failed', 'Reading this table takes too long. Make it smaller.', { details: { reason: 'too_long' } })
  if (!answer.ok) throw new ApiError('validation_failed', answer.message, { details: { reason: answer.why === 'secret' ? 'secret' : 'table', why: answer.why, field: answer.path } })
  return answer
}

/** The copy in the project is this version of the library from now on. Nothing in it says something else than before, so an approval stays. */
const markCopy = (env: StudioEnv, tx: OrgTx, by: Caller, { projectId, rule, base }: FromProject, content: string, message: string) =>
  saveVersion(env, tx, by, projectId, { base, message, files: [{ path: pathOf(rule), content }], deleted: [] })

async function ownerFrom(tx: OrgTx, said: { personId: string } | { role: string } | null): Promise<{ id: string | null; role: string | null }> {
  if (said === null) return { id: null, role: null }
  if ('role' in said) return { id: null, role: said.role }
  if (!(await isMember(tx, said.personId))) throw new ApiError('validation_failed', 'This person is not in the organisation.', { details: { reason: 'no_member', field: 'owner' } })
  return { id: said.personId, role: null }
}

export async function createTable(env: StudioEnv & TellEnv, tx: OrgTx, by: Caller, { note, owner, ...from }: z.output<typeof StudioDecisionTableNew>): Promise<StudioDecisionTable> {
  const content = await openRule(tx, by, from)
  const taken = await db.namesInUse(tx)
  const there = taken.get(from.rule)
  if (there !== undefined) throw conflict('name_taken', `The library has a table "${from.rule}" already.`, { name: from.rule, id: there })
  if (taken.size >= L.tables) throw new ApiError('limit_reached', `A library can have at most ${L.tables} tables. Delete one that nobody needs.`, { details: { limit: 'studio_decision_tables', max: L.tables } })
  const first = await db.firstVersion(tx, from.rule)
  const { rule, copy, words, ownerRole } = await shelved({ content, name: from.rule, version: first, newest: null })
  const id = Bun.randomUUIDv7()
  const answers = owner !== undefined ? await ownerFrom(tx, owner) : ownerRole !== null ? { id: null, role: ownerRole } : { id: by.userId, role: null }
  await db.insertTable(tx, id, from.rule, answers, { version: first, words, rule, note, userId: by.userId, at: new Date(env.now()) })
  await markCopy(env, tx, by, from, copy, note)
  await record(env, tx, by, 'studio.decision_table.written', id, { version: first, projectId: from.projectId, rows: words.rows, fits: words.fits })
  await tellKeptWaits(env, tx, by.userId, 'table', [id])
  return getTable(tx, by, id)
}

export async function writeTable(env: StudioEnv & TellEnv, tx: OrgTx, by: Caller, id: string, { from: seen, note, ...from }: z.output<typeof StudioDecisionTableWrite>): Promise<StudioDecisionTable> {
  const content = await openRule(tx, by, from)
  const row = await db.lockTable(tx, id, 'change')
  if (!row) throw noTable()
  if (row.name !== from.rule) throw conflict('other_name', `This table is called "${row.name}" in the library. A project has it under the same name.`, { name: row.name })
  const version = row.newest + 1
  const { rule, copy, words, isNew, from: copied } = await shelved({ content, name: row.name, version: Math.min(version, L.versionNumber), newest: await db.ruleOf(tx, id, row.newest) })
  // also a second click, or what somebody else wrote meanwhile in the same words
  if (!isNew) return getTable(tx, by, id)
  if (seen !== row.newest) throw conflict('newer_table', 'Somebody wrote a newer version of this table.', { version: row.newest })
  // what is new in the version that projects take would be lost without anybody saying so
  if (copied !== null && row.state === 'open' && copied < row.version) throw conflict('older_copy', 'This project has an older version of the table. Take the newer one first.', { version: row.version })
  if (row.newest >= L.versionNumber) throw new ApiError('limit_reached', 'This table was changed too often. Make a new one.', { details: { limit: 'studio_decision_table_versions', max: L.versionNumber } })
  await db.addVersion(tx, row, { version, words, rule, note, userId: by.userId, at: new Date(env.now()) }, L.versions)
  await markCopy(env, tx, by, from, copy, note)
  await record(env, tx, by, 'studio.decision_table.written', id, { version, projectId: from.projectId, rows: words.rows, fits: words.fits })
  await tellKeptWaits(env, tx, by.userId, 'table', [id])
  return getTable(tx, by, id)
}

// ── who answers for it, and its end ──────────────────────────────────────────

export async function changeTable(env: StudioEnv, tx: OrgTx, by: Caller, id: string, { owner, was }: z.output<typeof StudioDecisionTableChange>): Promise<StudioDecisionTable> {
  const row = await db.lockTable(tx, id, 'change')
  if (!row) throw noTable()
  const now = row.ownerId !== null ? { personId: row.ownerId } : row.ownerRole !== null ? { role: row.ownerRole } : null
  refuseOverwriting<{ owner: typeof owner }>({ owner: now }, { owner }, was)
  const next = await ownerFrom(tx, owner)
  if (next.id === row.ownerId && next.role === row.ownerRole) return getTable(tx, by, id)
  await db.setOwner(tx, id, next)
  await record(env, tx, by, 'studio.decision_table.changed', id, { owner: next.role !== null ? 'role' : next.id !== null ? 'person' : 'nobody' })
  return getTable(tx, by, id)
}

/** For good, with its versions. The projects that have it go on with their copy, and say so. */
export async function deleteTable(env: StudioEnv, tx: OrgTx, by: Caller, id: string): Promise<void> {
  const row = await db.lockTable(tx, id, 'change')
  if (!row) throw noTable()
  const projects = (await db.countsInProjects(tx)).filter(({ name, version }) => name === row.name && version <= row.newest).reduce((sum, one) => sum + one.projects, 0)
  await db.deleteTable(tx, id)
  await record(env, tx, by, 'studio.decision_table.deleted', id, { projects })
}
