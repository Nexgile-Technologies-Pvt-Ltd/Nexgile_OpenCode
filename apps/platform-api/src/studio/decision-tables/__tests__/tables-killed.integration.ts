/**
 * FLW-4: the real platform-api is killed (`kill -9`) fifty times while a table goes into the library, a new version of another one is
 * written, one is approved and one goes into a project. Whoever got no answer sends the same request once more to the next process. Nothing
 * is lost, and nothing is there twice.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { DELAYS, OTHER, points, tablesWorld, type TablesWorld } from './tables-world.ts'

const KILLS = 50

let t: TablesWorld
let spare: Promise<Process>
interface Process { process: PlatformProcess; port: number }

async function start(): Promise<Process> {
  const process = spawnOnDb(t.m.w.t.url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000' })
  return { process, port: (await process.waitForListening()).publicPort }
}
/** Null: the process went away before it answered. */
async function ask({ port }: Process, who: Person, path: string, body: unknown): Promise<{ status: number; body: any } | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/api/v1/orgs/${t.m.c.orgA.id}/studio${path}`, { method: 'POST', headers: { ...authHeaders(who, BASE), 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: answer.status, body: await answer.json() }
  } catch {
    return null
  }
}
/** The same numbers in each run of the test (mulberry32). */
function numbers(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let n = Math.imul(at ^ (at >>> 15), 1 | at)
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296
  }
}
const nameOf = (at: number) => `points-${at}`
/** The table of points under a name of its own. */
const named = (name: string, late = 10) => ({ path: `ontology/rules/${name}.yaml`, content: points(['id: delay-points\n', `id: ${name}\n`], ['then: { points: 10 }', `then: { points: ${late} }`]).content })

beforeAll(async () => {
  t = await tablesWorld('tables-killed')
  await t.m.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.enabled', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  spare = start()
  const { port } = await spare
  for (const { cookie } of [t.A.editor, t.A.admin, t.other]) await acceptLegalDocuments(`http://127.0.0.1:${port}`, cookie, { headers: { origin: BASE } })
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.process.kill('SIGKILL')
  await t?.m.w.close()
})

test(`${KILLS} kills: nothing is lost, and nothing is there twice`, async () => {
  const { admin, editor } = t.A
  const next = numbers(2065)
  // the server of the test counts requests, and there are many of them here
  const db = t.m.w.t.admin
  // one project gives all the new tables, one the versions of one table, and one takes the tables
  const gives = await t.project([...DELAYS, ...Array.from({ length: KILLS + 2 }, (_, at) => named(nameOf(at)))])
  const often = await t.project([...DELAYS, named('often')])
  const takes = await t.project(OTHER)
  const written = await t.create(often, { rule: 'often' })
  const ids: string[] = []
  const cut = { create: 0, write: 0, decide: 0, take: 0 }
  // two before the first kill, so that each run has one to approve and one to take
  for (const at of [0, 1]) ids.push((await t.create(gives, { rule: nameOf(at) })).table.id)
  await t.decide(ids[0]!, 1)

  for (let run = 1; run <= KILLS; run++) {
    const [file] = await db`select content from studio_files where project_id = ${often} and path = 'ontology/rules/often.yaml' and to_version is null`
    await t.save(often, [{ path: 'ontology/rules/often.yaml', content: file!.content.replace(/then: \{ points: \d+ \}/, `then: { points: ${100 + run} }`) }])
    const at = new Map((await db`select id, version from studio_projects`).map(({ id, version }: Record<string, any>) => [id, version]))
    const [givesAt, oftenAt, takesAt] = [gives, often, takes].map((id) => at.get(id))
    const requests: Record<keyof typeof cut, [Person, string, unknown]> = {
      create: [editor, '/decision-tables', { projectId: gives, rule: nameOf(run + 1), base: givesAt }],
      write: [t.other, `/decision-tables/${written.table.id}/versions`, { projectId: often, rule: 'often', base: oftenAt, from: run }],
      decide: [admin, `/decision-tables/${ids[run]}/versions/1/decide`, { decision: 'approve' }],
      take: [editor, `/projects/${takes}/decision-tables/take`, { tableId: ids[run - 1], version: 1, base: takesAt }],
    }
    const now = await spare
    spare = start()
    const answers = Object.entries(requests).map(async ([name, [who, path, body]]) => [name as keyof typeof cut, await ask(now, who, path, body)] as const)
    await Bun.sleep(next() * 120)
    now.process.kill('SIGKILL')
    await now.process.exited
    const after = await spare
    for (const [name, answer] of await Promise.all(answers)) {
      let last = answer
      if (last === null) {
        cut[name] += 1
        const [who, path, body] = requests[name]
        last = await ask(after, who, path, body)
      }
      // the first request came through, and its answer was lost: the project has a newer version by it
      const isThere = name !== 'decide' && last?.status === 409 && last.body.error.details.reason === 'newer_version'
      expect([run, name, isThere || [200, 201].includes(last?.status ?? 0) ? 'done' : JSON.stringify(last).slice(0, 400)]).toEqual([run, name, 'done'])
    }
    const [made] = await db`select id from studio_decision_tables where name = ${nameOf(run + 1)}`
    ids.push(made!.id)
  }
  console.info(`[decision tables] requests without an answer in ${KILLS} kills: ${JSON.stringify(cut)}`)
  // the kills came in the middle, not all before or all after
  for (const count of [cut.create, cut.write, cut.take]) expect(count).toBeGreaterThan(5)

  expect((await t.list()).map(({ name }) => name).sort()).toEqual(['often', ...Array.from({ length: KILLS + 2 }, (_, at) => nameOf(at))].sort())
  const { table, versions, shown } = await t.get(written.table.id)
  expect([table.newest, versions.map(({ version }) => version)]).toEqual([KILLS + 1, Array.from({ length: versions.length }, (_, at) => KILLS + 1 - at)])
  expect((shown.rule as any).table.rows[0].then.points).toBe(100 + KILLS)
  // the record names each of them once, and each project has as many versions as somebody saved
  const rows: Array<{ action: string; times: number }> = await db`select action, count(*)::int as times from audit_events where org_id = ${t.m.c.orgA.id} and target_type = 'studio_decision_table' group by action`
  expect(Object.fromEntries(rows.map(({ action, times }) => [action.split('.').at(-1), times]))).toEqual({ written: KILLS + 2 + KILLS + 1, decided: KILLS + 1, taken: KILLS })
  const has = await t.ofProject(takes)
  expect([has.version, has.tables.map(({ name, is, version, changed }) => [name, is, version, changed])]).toEqual([KILLS + 1, Array.from({ length: KILLS }, (_, at) => nameOf(at)).sort().map((name) => [name, 'copy', 1, false])])
  expect([(await t.files(gives)).version, (await t.files(often)).version]).toEqual([KILLS + 3, 2 + 2 * KILLS])
}, 900_000)
