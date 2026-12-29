/** The library of decision tables for its tests (FLW-4): the package of late deliveries, and short ways to its routes. */
import { expect } from 'bun:test'
import {
  StudioDecisionTable, StudioDecisionTableAt, StudioDecisionTableEffect, StudioDecisionTableList, StudioPackage, StudioProject, StudioProjectDecisionTables, StudioSaved,
  type StudioDecisionTableDecide, type StudioDecisionTableNew, type StudioDecisionTableTake, type StudioDecisionTableWrite, type StudioFileInput, type StudioProjectDecisionTable,
} from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { example, mapWorld, type MapWorld } from '../../ontology/__tests__/map-world.ts'

/** Six tables, one workflow that asks all of them, and one test of a table alone. */
export const DELAYS: StudioFileInput[] = example('delays')
export const POINTS = 'delay-points'
export const FILE = `ontology/rules/${POINTS}.yaml`
/** A package that has none of these tables. */
export const OTHER: StudioFileInput[] = example('smallest')

/** The file of the table of points, with something else in it. */
export const points = (...edits: Array<[from: string, to: string]>): StudioFileInput => {
  const { path, content } = DELAYS.find((file) => file.path === FILE)!
  return { path, content: edits.reduce((text, [from, to]) => {
    if (!text.includes(from)) throw new Error(`The table of points does not say "${from}"`)
    return text.replace(from, to)
  }, content) }
}
export const LATE_IS_15: [string, string] = ['then: { points: 10 }', 'then: { points: 15 }']
export const KEY_IS_50: [string, string] = ['then: { points: 25 }', 'then: { points: 50 }']

export interface TablesWorld {
  m: MapWorld
  A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
  /** An editor beside the one of the organisation. */
  other: Person
  flag(on: boolean): Promise<void>
  call(who: Person, method: string, rest: string, body?: object, org?: string): Promise<Answer>
  ok(who: Person, method: string, rest: string, body?: object, status?: number): Promise<any>
  /** One that has to be refused: its status, its code and its details. */
  refused(who: Person, method: string, rest: string, body: object | undefined, status: number, details?: object, code?: string): Promise<void>
  project(files?: StudioFileInput[]): Promise<string>
  /** The files of the newest version. */
  files(id: string): Promise<{ version: number; files: Map<string, string> }>
  file(id: string, path?: string): Promise<string>
  save(id: string, files: StudioFileInput[], deleted?: string[]): Promise<number>
  /** Puts the table of points into the library. */
  create(projectId: string, body?: Partial<StudioDecisionTableNew>, who?: Person): Promise<StudioDecisionTable>
  write(id: string, projectId: string, body?: Partial<StudioDecisionTableWrite>, who?: Person): Promise<StudioDecisionTable>
  decide(id: string, version: number, body?: Partial<StudioDecisionTableDecide>, who?: Person): Promise<StudioDecisionTable>
  /** The table of points, which projects can take, and the project that it comes from. */
  open(body?: Partial<StudioDecisionTableNew>): Promise<{ id: string; from: string }>
  /** A new version of it that projects can take, written in the project that it comes from. */
  next(at: { id: string; from: string }, ...edits: Array<[string, string]>): Promise<number>
  get(id: string, who?: Person): Promise<StudioDecisionTable>
  version(id: string, version: number, who?: Person): Promise<StudioDecisionTableAt>
  list(who?: Person): Promise<StudioDecisionTableList['tables']>
  ofProject(id: string, who?: Person): Promise<StudioProjectDecisionTables>
  /** "copy 2", "copy 2 changed", "gone 1", "other" or null: what the project has under the name of the table. */
  has(id: string, name?: string): Promise<string | null>
  effect(id: string, table: string, who?: Person): Promise<StudioDecisionTableEffect>
  takeCall(id: string, table: string, body?: Partial<StudioDecisionTableTake>, who?: Person): Promise<Answer>
  take(id: string, table: string, body?: Partial<StudioDecisionTableTake>, who?: Person): Promise<StudioSaved>
  audits(table: string): Promise<Array<{ action: string; details: Record<string, unknown> }>>
}

const said = ({ is, version, changed }: StudioProjectDecisionTable): string => [is, ...(version === null ? [] : [version]), ...(changed ? ['changed'] : [])].join(' ')

export async function tablesWorld(tag: string): Promise<TablesWorld> {
  const m = await mapWorld(tag)
  const { A } = m.c.members
  const org = m.c.orgA.id
  const other = await m.w.signIn(uniqueEmail(`${tag}-other`))
  await addMember(m.w, org, other, 'editor')
  const t: TablesWorld = {
    m, A, other,
    async flag(on) {
      await m.w.t.admin`delete from feature_flags where key = 'studio.gaps.flw'`
      await m.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.flw', ${{ enabled: on, ...(on && { percent: 100 }) }}::jsonb, now(), 'test')`
      await m.w.deps.flags.refresh()
    },
    call: (who, method, rest, body, of = org) => m.w.call(who, method, `/api/v1/orgs/${of}/studio${rest}`, body),
    async ok(who, method, rest, body, status = 200) {
      const answer = await t.call(who, method, rest, body)
      expect([method, rest, answer.status, answer.text.slice(0, 600)]).toEqual([method, rest, status, expect.any(String)])
      return answer.body
    },
    async refused(who, method, rest, body, status, details, code) {
      const answer = await t.call(who, method, rest, body)
      expect({ status: answer.status, said: answer.body?.error }).toMatchObject({ status, said: { ...(code && { code }), ...(details && { details }) } })
    },
    project: (files = DELAYS) => m.project(files),
    async files(id) {
      const { version } = StudioProject.parse(await t.ok(A.viewer, 'GET', `/projects/${id}`))
      const { files } = StudioPackage.parse(await t.ok(A.viewer, 'GET', `/projects/${id}/versions/${version}/package`))
      return { version, files: new Map(files.map(({ path, content }) => [path, content])) }
    },
    file: async (id, path = FILE) => (await t.files(id)).files.get(path) ?? '',
    save: (id, files, deleted) => m.save(id, files, deleted),
    create: async (projectId, body = {}, who = A.editor) =>
      StudioDecisionTable.parse(await t.ok(who, 'POST', '/decision-tables', { projectId, rule: POINTS, base: (await t.files(projectId)).version, ...body }, 201)),
    async write(id, projectId, body = {}, who = A.editor) {
      return StudioDecisionTable.parse(await t.ok(who, 'POST', `/decision-tables/${id}/versions`, { projectId, rule: POINTS, base: (await t.files(projectId)).version, from: (await t.get(id)).table.newest, ...body }))
    },
    decide: async (id, version, body = {}, who = A.admin) => StudioDecisionTable.parse(await t.ok(who, 'POST', `/decision-tables/${id}/versions/${version}/decide`, { decision: 'approve', ...body })),
    async open(body) {
      const from = await t.project()
      const { table } = await t.create(from, body)
      await t.decide(table.id, 1)
      return { id: table.id, from }
    },
    async next({ id, from }, ...edits) {
      const content = edits.reduce((text, [was, is]) => text.replace(was, is), await t.file(from))
      await t.save(from, [{ path: FILE, content }])
      const { table } = await t.write(id, from)
      await t.decide(id, table.newest)
      return table.newest
    },
    get: async (id, who = A.viewer) => StudioDecisionTable.parse(await t.ok(who, 'GET', `/decision-tables/${id}`)),
    version: async (id, version, who = A.viewer) => StudioDecisionTableAt.parse(await t.ok(who, 'GET', `/decision-tables/${id}/versions/${version}`)),
    list: async (who = A.viewer) => StudioDecisionTableList.parse(await t.ok(who, 'GET', '/decision-tables')).tables,
    ofProject: async (id, who = A.viewer) => StudioProjectDecisionTables.parse(await t.ok(who, 'GET', `/projects/${id}/decision-tables`)),
    async has(id, name = POINTS) {
      const one = (await t.ofProject(id)).tables.find((table) => table.name === name)
      return one ? said(one) : null
    },
    effect: async (id, table, who = A.viewer) => StudioDecisionTableEffect.parse(await t.ok(who, 'GET', `/projects/${id}/decision-tables/${table}/effect`)),
    async takeCall(id, table, body = {}, who = A.editor) {
      return t.call(who, 'POST', `/projects/${id}/decision-tables/take`, { tableId: table, version: (await t.get(table)).table.version ?? 1, base: (await t.files(id)).version, ...body })
    },
    async take(id, table, body, who) {
      const answer = await t.takeCall(id, table, body, who)
      expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
      return StudioSaved.parse(answer.body)
    },
    audits: async (table) => m.w.t.admin`select action, details from audit_events where org_id = ${org} and target_id = ${table} order by id`,
  }
  await t.flag(true)
  return t
}
