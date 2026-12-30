/**
 * The tables of the library in a project (FLW-4, docs/agents/decision-tables.md): which ones it has, which newer versions there are, what one
 * of them would change there, and taking it. A project holds a copy, `ontology/rules/<name>.yaml`, with the number of its version.
 */
import { isSameTable } from '@nexgile/agent-spec/library'
import { PACKAGE_LIMITS, type Rule } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_DECISION_TABLE_LIMITS as L, type StudioDecisionTableEffect, type StudioDecisionTableTake, type StudioProjectDecisionTable, type StudioProjectDecisionTables, type StudioSaved } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { refuseChange } from '../branches/check.ts'
import { holdProject, openProject, saveVersion, type StudioEnv } from '../projects/service.ts'
import { filesOf, readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { conflict, noTable, record, type Caller } from './library.ts'
import { pathOf } from './reading.ts'
import * as db from './store.ts'

const RULES = 'ontology/rules/'
const broken = (name: string) => conflict('broken_rule', 'Nobody can read what is written in the file of this rule. Repair it first.', { file: pathOf(name) })
const tooLong = () => new ApiError('validation_failed', 'Reading this package takes too long. Make its largest files smaller.', { details: { reason: 'too_long' } })

export async function tablesOfProject(tx: OrgTx, projectId: string): Promise<StudioProjectDecisionTables> {
  const project = await openProject(tx, projectId)
  const rules = await db.rulesOf(tx, projectId)
  const has = Map.groupBy(await db.countsInProjects(tx), ({ name }) => name)
  const library = new Map((await db.listTables(tx)).map((row) => [row.name, row]))
  const info = (row: db.TableRow) => db.tableJson(row, has.get(row.name) ?? [])
  // a number that the library never gave comes from another library
  const copies = rules.filter(({ name, version }) => version !== null && version <= (library.get(name)?.newest ?? 0))
  const values = new Map((await packageReading().values(copies.map(({ name, content }) => ({ path: pathOf(name), content })))).map((value, place) => [copies[place]!.name, value]))
  const tables: StudioProjectDecisionTable[] = []
  for (const { name, version } of rules) {
    const row = library.get(name)
    if (!row) tables.push({ name, is: 'gone', version, table: null, changed: false })
    else if (!values.has(name)) tables.push({ name, is: 'other', version, table: info(row), changed: false })
    else {
      const [mine, theirs] = [values.get(name), await db.ruleOf(tx, row.id, version!)]
      tables.push({ name, is: 'copy', version, table: info(row), changed: theirs === null || !mine || typeof mine !== 'object' || !isSameTable(mine as Rule, JSON.parse(theirs) as Rule) })
    }
  }
  const taken = new Set(rules.map(({ name }) => name))
  return { version: project.version, tables, others: [...library.values()].filter(({ name, state }) => state === 'open' && !taken.has(name)).map(info) }
}

/** The newest version of the table that projects can take, and what the project has under its name. */
async function sidesOf(tx: OrgTx, row: db.TableRow, projectId: string, version: number) {
  if (row.state !== 'open') throw conflict('not_approved', 'Nobody has approved a version of this table yet.', { version: row.version })
  const [file] = await readFiles(tx, projectId, version, [pathOf(row.name)])
  const says = file ? (await db.rulesOf(tx, projectId)).find(({ name }) => name === row.name)!.version : null
  const from = says !== null && says <= row.newest ? says : null
  return { from, name: row.name, newest: (await db.ruleOf(tx, row.id, row.version))!, here: file?.content ?? null, old: from === null ? null : await db.ruleOf(tx, row.id, from) }
}

export async function effectOf(tx: OrgTx, projectId: string, tableId: string): Promise<StudioDecisionTableEffect> {
  const project = await openProject(tx, projectId)
  const row = await db.findTable(tx, tableId)
  if (!row) throw noTable()
  const { from: _from, ...sides } = await sidesOf(tx, row, projectId, project.version)
  const files = (await readFiles(tx, projectId, project.version)).map(({ path, content }): [string, string] => [path, content])
  const effect = await packageReading().tableEffect({ ...sides, files, named: L.named })
  if (!effect) throw tooLong()
  if (!effect.ok) throw broken(row.name)
  const { ok: _ok, ...said } = effect
  return { version: row.version, projectVersion: project.version, ...said }
}

/** Takes a table into a project, or its newer version. What the project changed in its copy stays, unless the person says otherwise. */
export async function takeTable(env: StudioEnv, tx: OrgTx, by: Caller, projectId: string, input: z.output<typeof StudioDecisionTableTake>): Promise<StudioSaved> {
  const project = await holdProject(tx, projectId)
  await refuseChange(env, tx, by, projectId, 'project')
  if (input.base !== project.version) throw conflict('newer_version', 'Somebody saved a newer version.', { base: input.base, currentVersion: project.version, conflicts: [], total: 0 })
  const row = await db.lockTable(tx, input.tableId, 'use')
  if (!row) throw noTable()
  const { from, ...sides } = await sidesOf(tx, row, projectId, project.version)
  if (input.version !== row.version) throw conflict('newer_table', 'Somebody approved a newer version of this table.', { version: row.version })
  if (sides.here === null) {
    const rules = (await filesOf(tx, projectId, project.version)).filter(({ path }) => path.startsWith(RULES)).length
    if (rules >= PACKAGE_LIMITS.entries) throw new ApiError('limit_reached', `A package can have at most ${PACKAGE_LIMITS.entries} rules.`, { details: { limit: 'studio_package_rules', max: PACKAGE_LIMITS.entries } })
  }
  const taken = await packageReading().takeTable(sides)
  if (!taken) throw tooLong()
  if (!taken.ok) throw broken(row.name)
  const { own, content, before } = taken
  if (own === 'other' && input.conflicts !== 'replace') throw conflict('name_taken', `This project has a rule "${row.name}" of its own.`, { name: row.name })
  const path = pathOf(row.name)
  const isJoined = own === 'changed' && input.conflicts !== 'replace'
  const writers = own === 'other' || from !== row.version ? (await db.writersOf(tx, row.id, row.version, own === 'other' ? 0 : (from ?? 0))).filter((id) => id !== by.userId) : []
  const saved = await saveVersion(env, tx, by, projectId, {
    base: input.base, message: input.message, files: [{ path, content }], deleted: [], ...(isJoined && { before: new Map([[path, before!]]) }), ...(isJoined && input.conflicts === 'keep' && { prefer: 'theirs' as const }),
  }, 'person', writers)
  if (saved.saved) await record(env, tx, by, 'studio.decision_table.taken', row.id, { projectId, from, number: row.version, version: saved.version.version, conflicts: own === 'no' ? 'none' : isJoined ? 'joined' : 'replaced' })
  return saved
}
