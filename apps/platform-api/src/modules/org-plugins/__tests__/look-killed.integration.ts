/**
 * CTL-14: the real program is killed (`kill -9`) at a random moment while it reads a marketplace (`KILLS=30` for the long run), and the next one goes on. In the
 * end each plugin has each of its versions once, in the order in which they came, every version has its bundle, and of each round of news one message tells.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnOnDb, within } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { A, addMarket, below, type Folder, hosts, list, market, openPluginsWorld, pluginFolder, server, sayMarket, told, w } from './plugins-world.ts'

setDefaultTimeout(60_000)
const KILLS = Number(process.env.KILLS ?? 6)
/** Another number, other moments. */
const FROM = Number(process.env.KILLS_FROM ?? 0)
const PLUGINS = 24
openPluginsWorld()

let storage = ''
let spare: Promise<PlatformProcess>
const start = async (): Promise<PlatformProcess> => {
  const process = spawnOnDb(w.t.url, {
    NODE_ENV: 'test', PLATFORM_ROLE: 'worker', OPEN_GIT_FAKE_URL: `http://127.0.0.1:${server.port}`, OBJECT_STORAGE_DRIVER: 'fs', OBJECT_STORAGE_FS_DIR: storage, PLATFORM_JOBS_LOCK_SECONDS: '2', PLATFORM_JOBS_POLL_MS: '50',
  })
  await process.waitForListening(60_000)
  return process
}
beforeAll(() => {
  storage = mkdtempSync(join(tmpdir(), 'plugins-killed-'))
})
afterAll(async () => {
  ;(await spare?.catch(() => null))?.kill('SIGKILL')
  rmSync(storage, { recursive: true, force: true })
})

const nameOf = (n: number) => `plugin-${String(n).padStart(2, '0')}`
const files = (n: number, version: number): Folder => below(`plugins/${nameOf(n)}`, pluginFolder(nameOf(n), `1.0.${version}`, { 'skills/long/SKILL.md': `---\nname: long\ndescription: Long.\n---\n${`Line of ${n} in ${version}.\n`.repeat(4_000)}` }))

test(`${KILLS} kills while a marketplace is read: nothing is lost, nothing is there twice`, async () => {
  // what runs here in the test's own process takes no jobs
  const all = Array.from({ length: PLUGINS }, (_, n) => n)
  const repo = hosts.add('github.com', 'acme/plugins', { ...market('acme-plugins', all.map((n) => ({ name: nameOf(n), source: `./plugins/${nameOf(n)}` }))), ...Object.assign({}, ...all.map((n) => files(n, 1))) })
  const versions = new Map(all.map((n) => [n, 1]))
  const isRead = async (id: string) => (await w.t.admin<{ done: boolean }[]>`
    select read_at is not null and asked_at is null and not exists (select 1 from jobs where kind = 'org_plugins.look' and org_id = ${A()} and status in ('queued', 'running')) as done from org_plugin_marketplaces where id = ${id}`)[0]!.done
  const { id } = await addMarket('acme/plugins')
  spare = start()
  const begun = performance.now()
  expect(await within(40_000, () => isRead(id))).not.toBeNull()
  const takes = performance.now() - begun
  await sayMarket(id, 'allowed')
  let cut = 0
  for (let round = 1; round <= KILLS; round++) {
    const running = await spare
    spare = start()
    const changed = all.filter((n) => (n * 7 + round) % 3 === 0)
    for (const n of changed) versions.set(n, versions.get(n)! + 1)
    repo.git.write('main', Object.assign({}, ...changed.map((n) => files(n, versions.get(n)!))), { message: `Round ${round}` })
    await spare
    // the next one is there already, and takes the work over when this one is gone
    await w.t.admin`update org_plugin_marketplaces set asked_at = now(), next_at = now() + interval '1 day' where id = ${id}`
    await w.t.admin`insert into jobs (id, kind, org_id, payload, run_at, max_attempts) values (${Bun.randomUUIDv7()}, 'org_plugins.look', ${A()}, ${{ marketplaceId: id }}::jsonb, now(), 5)`
    await Bun.sleep(Math.min(takes, 1_500) * (((round + FROM) * 0.37) % 1))
    if (!(await isRead(id))) cut++
    running.kill('SIGKILL')
    expect(await within(40_000, () => isRead(id))).not.toBeNull()
  }
  const { plugins, total } = await list()
  expect([total, plugins.length]).toEqual([PLUGINS, PLUGINS])
  const kept = await w.t.admin<{ name: string; number: number; version: string; ref: string | null; state: string | null }[]>`
    select p.name, v.number, v.version, o.owner_ref as ref, o.state from org_plugins p join org_plugin_versions v on v.org_id = p.org_id and v.plugin_id = p.id left join objects o on o.id = v.object_id where p.org_id = ${A()} order by p.name, v.number`
  const firsts = new Map<string, number[]>()
  for (const { name, number, version, state } of kept) {
    expect([name, number, version, state]).toEqual([name, number, `1.0.${number}`, 'ready'])
    firsts.set(name, [...(firsts.get(name) ?? []), number])
  }
  for (const n of all) {
    const count = versions.get(n)!
    // the version that is used, and the last ten
    const expected = Array.from({ length: count }, (_, k) => k + 1).filter((number) => number === 1 || number > count - 10)
    expect([nameOf(n), firsts.get(nameOf(n))]).toEqual([nameOf(n), expected])
  }
  const spares = await w.t.admin<{ n: number }[]>`select count(*)::int as n from objects o where class = 'plugin_bundle' and state = 'ready' and not exists (select 1 from org_plugin_versions v where v.object_id = o.id)`
  expect(spares[0]!.n).toBe(0)
  const messages = (await told()).filter(({ type }) => type === 'plugins.version.waits')
  // to both who may take them over, and each round once
  expect(messages.length).toBe(KILLS * 2)
  console.log(`${KILLS} kills, ${cut} of them while it was read; ${kept.length} versions of ${PLUGINS} plugins, ${messages.length} messages; a whole read took ${Math.round(takes)} ms with the start`)
}, 600_000)
