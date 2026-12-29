/** What an export holds of the library of decision tables, and what becomes of it with a person and an organisation (FLW-4). Run by `bun run test:platform studio/decision-tables/__tests__/privacy`. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { purgeStudioOf } from '../../projects/purge.ts'
import { closePackageReading } from '../../reading/index.ts'
import { LATE_IS_15, POINTS, tablesWorld, type TablesWorld } from './tables-world.ts'

setDefaultTimeout(60_000)

let t: TablesWorld
let A: TablesWorld['A']
let org: string
beforeAll(async () => {
  t = await tablesWorld('tables-privacy')
  ;({ A } = t)
  org = t.m.c.orgA.id
}, 120_000)
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
})

async function mine(userId: string) {
  const files: Record<string, any> = {}
  const counts: Record<string, number> = {}
  const archive = { addRedactedJson: (name: string, value: unknown) => (files[name] = value) }
  await studioPersonalPart({ db: t.m.w.t.db, orgId: null, userId, archive, signal: new AbortController().signal, count: (name: string, n: number) => (counts[name] = n) } as unknown as ExportPartContext)
  return { lines: files['studio-decision-tables.json'] as Array<Record<string, unknown>>, count: counts.studioDecisionTables }
}
const rowsOf = async (table: string) => {
  const seen: Array<Record<string, any>> = []
  for (let after: Record<string, unknown> | null = null; ; after = seen.at(-1)!) {
    const page = (await t.m.w.t.db.withOrg(org, (tx) => STUDIO_TABLE_FILES[table]!.page(tx, after, 1), { name: 'test' })) as Array<Record<string, unknown>>
    if (page.length === 0) return seen
    seen.push(...page)
  }
}

test('the organisation gets every table with all of its versions, and a person what they wrote and decided', async () => {
  const from = await t.project()
  const { table } = await t.create(from, { note: 'The first one.', owner: { personId: A.owner.userId } })
  await t.decide(table.id, 1, { reason: 'It is right.' })
  await t.next({ id: table.id, from }, LATE_IS_15)
  expect(await rowsOf('studio_decision_tables')).toMatchObject([{ id: table.id, name: POINTS, version: 2, owner_id: A.owner.userId, owner_role: null, created_by: A.editor.userId }])
  const versions = await rowsOf('studio_decision_table_versions')
  expect(versions.map(({ version, state, title, written_by, decided_by }) => [version, state, title, written_by, decided_by])).toEqual([1, 2].map((version) => [version, 'open', 'How bad the delay is', A.editor.userId, A.admin.userId]))
  // the whole rule, so that nothing has to be written again
  expect(versions.map(({ rule }) => rule.table.rows[0].then.points)).toEqual([10, 15])

  const wrote = await mine(A.editor.userId)
  expect([wrote.count, wrote.lines]).toEqual([2, [
    { orgId: org, tableId: table.id, title: 'How bad the delay is', version: 1, step: 'wrote', at: expect.any(String), words: 'The first one.' },
    { orgId: org, tableId: table.id, title: 'How bad the delay is', version: 2, step: 'wrote', at: expect.any(String), words: '' },
  ]])
  expect((await mine(A.admin.userId)).lines.map(({ version, step, words }) => [version, step, words])).toEqual([[1, 'approved', 'It is right.'], [2, 'approved', '']])
  expect(await mine(A.viewer.userId)).toEqual({ lines: [], count: 0 })
  // what a table says belongs to the organisation
  expect(JSON.stringify(wrote.lines)).not.toContain('points')
})

test('a person whose account goes leaves the tables, and is nobody in them', async () => {
  const from = await t.project()
  const { table } = await t.create(from, { rule: 'delay-level', owner: { personId: t.other.userId } }, t.other)
  await t.decide(table.id, 1)
  await t.m.w.t.admin`delete from users where id = ${t.other.userId}`
  const { table: now, versions } = await t.get(table.id)
  expect([now.owner, now.writtenBy, now.version, versions[0]!.writtenBy, versions[0]!.decidedBy?.id]).toEqual([null, null, 1, null, A.admin.userId])
  // and somebody else goes on with it
  await t.save(from, [{ path: 'ontology/rules/delay-level.yaml', content: (await t.file(from, 'ontology/rules/delay-level.yaml')).replace('at_least: 60', 'at_least: 70') }])
  expect((await t.write(table.id, from, { rule: 'delay-level' })).table.newest).toBe(2)
})

test('everything goes with the organisation, and nothing of another one', async () => {
  const { B } = t.m.c.members
  const other = t.m.c.orgB.id
  const project = await t.call(B.owner, 'POST', '/projects', { title: 'Of B', files: [...(await t.files(await t.project())).files].map(([path, content]) => ({ path, content })) }, other)
  expect((await t.call(B.owner, 'POST', '/decision-tables', { projectId: project.body.id, rule: POINTS, base: 1 }, other)).status).toBe(201)
  const left = async () => {
    const [row] = await t.m.w.t.admin`select (select count(*)::int from studio_decision_table_versions where org_id = ${org}) as mine, (select count(*)::int from studio_decision_table_versions where org_id = ${other}) as theirs`
    return [row!.mine, row!.theirs]
  }
  expect((await left())[0]).toBeGreaterThan(3)
  await t.m.w.t.admin`update organizations set deleted_at = now() where id = ${org}`
  await purgeStudioOf((fn) => t.m.w.t.db.withOrg(org, fn, { name: 'test' }))
  expect(await left()).toEqual([0, 1])
})
