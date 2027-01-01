/** The incidents in the export of an organisation and of a person, as the archive holds them (AUT-6, OPS-07). Run by `bun run test:platform` with TEST_DATABASE_URL. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { archiveOf } from '../../specs/private-areas/__tests__/archive.ts'
import type { PrivateWorld } from '../../specs/private-areas/__tests__/world.ts'
import { INCIDENT_ORG_COLUMNS } from '../export-columns.ts'
import { registerIncidentExportParts } from '../privacy.ts'
import { HOOK, incidentsWorld, reportOf, type IncidentsWorld } from './incidents-world.ts'

setDefaultTimeout(90_000)

const TABLES = Object.keys(INCIDENT_ORG_COLUMNS) as Array<keyof typeof INCIDENT_ORG_COLUMNS>
let i: IncidentsWorld
let id: string
let tmp: string
// the chats lie in the workspaces, which are not what this is about: none of them answers
const runnerCalls = { callRunner: () => Promise.reject(new RunnerCallError('timeout', 'no answer')) }
const archive = (who: 'owner' | 'admin', path = `/api/v1/orgs/${i.A}/exports`) =>
  archiveOf({ w: i.t.w, app: { deps: { ...i.t.w.deps, runnerCalls }, call: i.t.w.call }, P: i.P } as unknown as PrivateWorld, who as never, path, tmp)
const rowsOf = (files: Record<string, string>, table: string) => (files[`tables/${table}.jsonl`] ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>)

beforeAll(async () => {
  i = await incidentsWorld('inx')
  tmp = mkdtempSync(join(tmpdir(), 'export-incidents-'))
  registerIncidentExportParts(i.t.w.deps.git)
  registerIncidentExportParts(i.t.w.deps.git)
  await i.agent({ name: 'Look at night' })
  await i.alarm({ name: 'Nobody can pay 🧨' })
  expect(await i.jobs()).toEqual([])
  id = (await i.one()).id
  await i.reports((await i.get(id)).thread!.id, reportOf())
  expect(await i.jobs()).toEqual([])
  expect((await i.ask(i.P.owner, 'POST', `/incidents/${id}/look`, {})).status).toBeLessThan(300)
}, 120_000)
afterAll(async () => {
  rmSync(tmp, { recursive: true, force: true })
  await i?.close()
})

test('an organisation gets its agents, incidents, alarms, time lines and messages, and never the address of a webhook', async () => {
  const files = await archive('owner')
  for (const table of TABLES) expect([table, rowsOf(files, table).length > 0]).toEqual([table, true])
  expect(rowsOf(files, 'incident_agents')).toEqual([expect.objectContaining({ name: 'Look at night', tell: 'webhook', tell_host: 'hooks.slack.com' })])
  expect(rowsOf(files, 'incidents')).toEqual([expect.objectContaining({ id, title: expect.stringContaining('Nobody can pay 🧨'), report: expect.objectContaining({ title: reportOf().title }) })])
  expect(rowsOf(files, 'incident_events').map(({ kind }) => kind)).toEqual(expect.arrayContaining(['report']))
  expect(Object.values(files).join('\n')).not.toContain(HOOK)
  expect(files['manifest.json']).not.toContain('only the incidents of repositories')
})

test('somebody who may not open the repository at the Git host gets nothing of its incidents, and the export says so', async () => {
  await i.t.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${i.A}, true) on conflict (org_id) do update set agent_reads_person_access = true`
  try {
    const files = await archive('owner')
    for (const table of TABLES) expect([table, rowsOf(files, table)]).toEqual([table, []])
    expect(files['manifest.json']).toContain('only the incidents of repositories that the person who asked may open')
    // the thread itself stands in the export of the threads, without what it found
    expect(Object.values(files).join('\n')).not.toContain(reportOf().summary)
  } finally {
    await i.t.w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${i.A}`
  }
})

test('a person gets what they did with incidents, all of it, and nothing of what others did', async () => {
  const mine = async (who: 'owner' | 'admin') => JSON.parse((await archive(who, '/api/v1/me/export'))['incidents.json']!) as Array<Record<string, unknown>>
  const before = await mine('owner')
  expect(before).toEqual([expect.objectContaining({ org_id: i.A, incident_id: id, kind: 'look_again' })])
  expect(await mine('admin')).toEqual([])
  // more than one page
  await i.t.w.t.admin`insert into incident_events (org_id, id, incident_id, at, kind, by_user) select ${i.A}, gen_random_uuid(), ${id}, now(), ${before[0]!.kind as string}, ${i.P.owner.userId} from generate_series(1, 2500)`
  const all = await mine('owner')
  expect([all.length, new Set(all.map((row) => row.id)).size]).toEqual([2501, 2501])
})
