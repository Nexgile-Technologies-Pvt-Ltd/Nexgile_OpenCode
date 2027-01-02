/**
 * CTL-5 with the real program: three copies of platform-api (`main()`, the API role) ask four made-up Git hosts for three people at once, while what these may read
 * there changes all the time, and one after the other is killed (SIGKILL) at a random place: while it asks a host, while it writes the answer, while it closes places
 * in workspaces or gives them back. Afterwards nobody's place is lost, nobody has one twice, each is as it was given, and the audit log tells each step once.
 *
 * RIGHTS_KILLS: how often one is killed. 8 take a minute; CTL-5 was closed after a run with 30 (two minutes).
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { rightsWorld, type HostName, type RightsWorld } from './helpers/rights-world.ts'
import { APP_DIR, baseEnv, spawnPlatform, type PlatformProcess } from './helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from './helpers/sign-in.ts'
import { BASE, type Person } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const KILLS = Number(process.env.RIGHTS_KILLS ?? 8)
const PROGRAMS = ['one', 'two', 'three']
const WORKSPACES = 24
const SERVERS = ['GitLab', 'Azure DevOps', 'Bitbucket Cloud', 'Bitbucket Data Center'] as const satisfies readonly HostName[]

let x: RightsWorld
let hosts: ReturnType<typeof Bun.serve>
let ticking: ReturnType<typeof setInterval>
const programs = new Map<string, PlatformProcess>()
const ports = new Map<string, number>()
let stops = false
/** What is to happen to the program that asks a host next, but `calls`. */
let aim: { calls: number; hit: (name: string) => void } | null = null

beforeAll(async () => {
  x = await rightsWorld()
  await x.reset()
  x.g.w.clock.now = Date.now()
  ticking = setInterval(() => (x.g.w.clock.now = Date.now()), 50)
  hosts = Bun.serve({
    hostname: '127.0.0.1', port: 0, idleTimeout: 60,
    async fetch(req) {
      const headers = new Headers(req.headers)
      const [url, method, name] = ['x-test-url', 'x-test-method', 'x-test-name'].map((key) => headers.get(key)!)
      for (const key of ['x-test-url', 'x-test-method', 'x-test-name', 'host', 'content-length', 'connection']) headers.delete(key)
      if (aim && aim.calls-- <= 0) {
        const { hit } = aim
        aim = null
        hit(name!)
      }
      // as far away as a host is
      await Bun.sleep(Math.random() * 25)
      const body = ['GET', 'HEAD'].includes(method!) ? undefined : await req.arrayBuffer()
      const answer = await x.s.net.fetch(decodeURIComponent(url!), { method: method!, headers, redirect: 'manual', ...(body && { body }) })
      return new Response(await answer.arrayBuffer(), { status: answer.status, headers: [...answer.headers].filter(([key]) => !['content-encoding', 'content-length', 'transfer-encoding'].includes(key)) })
    },
  })
}, 120_000)

afterAll(async () => {
  stops = true
  for (const program of programs.values()) program.kill('SIGKILL')
  clearInterval(ticking)
  await hosts?.stop(true)
  await x?.close()
}, 60_000)

/** Resolves when it listens. */
function begin(name: string): Promise<void> {
  const program = spawnPlatform([process.execPath, 'test/fixtures/repository-rights-process.ts'], {
    cwd: APP_DIR,
    env: baseEnv({ NEXGILE_ENV: 'test', NEXGILE_TEST_FAKE_DB: '0', DATABASE_URL: x.g.w.t.url, DATABASE_POOL_MAX: '8', PLATFORM_ROLE: 'api', PLATFORM_RATE_LIMIT_FACTOR: '1000', NEXGILE_TEST_NAME: name, NEXGILE_TEST_HOSTS: hosts.url.href }),
  })
  programs.set(name, program)
  ports.delete(name)
  const listens = program.waitForListening(120_000).then(({ publicPort }) => void ports.set(name, publicPort))
  // a service that was killed is started again, as a cluster does it
  void program.exited.then(() => {
    ports.delete(name)
    if (!stops) void begin(name).catch(() => {})
  })
  return listens
}

const said = () => [...programs.values()].flatMap((program) => program.lines.filter((line) => /"level":"(warn|error|fatal)"|^[^{]/.test(line))).join('\n').slice(-2_000)
const someOf = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!

/** What each of them may read beside the repository that Olivia and Rita always may: `<person> <server>`. */
const readsPay = new Set<string>()
function mayReadPay(who: 'olivia' | 'rita', server: (typeof SERVERS)[number], may: boolean): void {
  const { s } = x
  if (may) readsPay.add(`${who} ${server}`)
  else readsPay.delete(`${who} ${server}`)
  const login = who === 'olivia' ? { gitlab: 'olivia.m', azure: 'olivia@contoso.test', other: 'olivia' } : { gitlab: 'rita', azure: 'rita@contoso.test', other: 'rita' }
  const toggle = (refused: Set<string>, key: string) => void (may ? refused.delete(key) : refused.add(key))
  if (server === 'GitLab') s.gitlab.people.all.get(login.gitlab)!.roles.set(71, may ? 'reporter' : 'guest')
  else if (server === 'Azure DevOps') toggle(s.azure.organisation('contoso').repository('Fabrikam Fiber', 'Pay').denyRead, login.azure)
  else if (server === 'Bitbucket Cloud') toggle(s.cloud.signedIn.get(login.other)!.without, 'contoso/pay')
  else toggle(s.dataCenter.without, `${login.other} LEDGER/pay`)
}

test(`${KILLS} times a program is killed while rights change: each place is there once, as it was given, and the log tells each step once`, async () => {
  const { admin } = x.g.w.t
  const { olivia, rita, max, adam } = x.people
  const orgId = x.org.id
  // GitHub is asked through our App, which these programs do not have
  await admin`update repositories set private = false where org_id = ${orgId} and provider = 'github'`
  for (const who of ['olivia', 'rita'] as const) for (const server of SERVERS) mayReadPay(who, server, who === 'rita')
  const holds = new Map<string, Array<{ server: (typeof SERVERS)[number]; isPay: boolean }>>()
  for (let n = 0; n < WORKSPACES; n++) {
    const inIt = [...new Set([someOf(SERVERS), someOf(SERVERS)])].map((server) => ({ server, isPay: Math.random() < 0.6 }))
    const [owner, other] = n % 2 === 0 ? [olivia, rita] : [rita, olivia]
    holds.set(await x.workspace(owner, inIt.map(({ server, isPay }) => x.hosts[server][isPay ? 'pay' : 'main']), [[other, n % 3 === 0 ? 'viewer' : 'editor'], [max, 'viewer']]), inIt)
  }
  const placesIn = async (table: string) => ((await admin.unsafe(`select workspace_id, user_id, role, added_by, created_at from ${table} where org_id = '${orgId}'`)) as Array<Record<string, unknown>>).map((row) => JSON.stringify(row)).sort()
  const given = await placesIn('workspace_access')
  expect(given).toHaveLength(WORKSPACES * 3)
  // each place that is closed or given back, whoever did it and whatever became of that program
  await admin`create table rights_steps (at text not null, action text not null)`
  await admin.unsafe(`
    create function rights_note() returns trigger language plpgsql security definer set search_path = public as $$
      begin
        if tg_op = 'INSERT' then insert into rights_steps values (new.workspace_id || ' ' || new.user_id, 'workspace.access_held');
        else insert into rights_steps values (old.workspace_id || ' ' || old.user_id, 'workspace.access_given_back'); end if;
        return null;
      end $$;
    create trigger rights_note after insert or delete on workspace_access_held for each row execute function rights_note()`)
  expect((await x.choose('person')).status).toBe(200)
  for (const who of [olivia, rita]) for (const server of SERVERS) await x.link(who, server)
  await x.rights.settled()

  await Promise.all(PROGRAMS.map(begin))
  for (const who of [olivia, rita, adam]) await acceptLegalDocuments(`http://127.0.0.1:${ports.get('one')}`, who.cookie)
  let works = true
  const answers: Record<string, number> = {}
  const noted = (word: string) => void (answers[word] = (answers[word] ?? 0) + 1)
  const asking = [olivia, rita, olivia, rita, adam].map(async (who: Person, at) => {
    while (works) {
      const port = [...ports.values()][Math.floor(Math.random() * ports.size)]
      if (port === undefined) {
        await Bun.sleep(50)
        continue
      }
      try {
        const answer = await fetch(`http://127.0.0.1:${port}/api/v1/orgs/${orgId}/git/my-rights/look`, { method: 'POST', headers: authHeaders(who, BASE) })
        noted(String(answer.status))
        await answer.arrayBuffer()
      } catch {
        noted('gone')
      }
      await Bun.sleep(20 + at * 20)
    }
  })
  const changing = (async () => {
    while (works) {
      const [who, server] = [someOf(['olivia', 'rita'] as const), someOf(SERVERS)]
      mayReadPay(who, server, !readsPay.has(`${who} ${server}`))
      await Bun.sleep(60)
    }
  })()

  for (let kills = 1; kills <= KILLS; kills++) {
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const timer = setTimeout(() => reject(new Error(`nobody asked a host for a minute: ${JSON.stringify(answers)} ${said()}`)), 60_000)
    aim = {
      calls: Math.floor(Math.random() * 12),
      hit: (name) => {
        clearTimeout(timer)
        const program = programs.get(name)!
        // while the host is asked, while the answer is written, or while places change
        setTimeout(() => program.kill('SIGKILL'), Math.random() * 80)
        void program.exited.then(() => resolve())
      },
    }
    await promise
    // with one question: between two, places go from one to the other
    const [{ n }] = (await admin`select ((select count(*) from workspace_access where org_id = ${orgId}) + (select count(*) from workspace_access_held where org_id = ${orgId}))::int as n`) as [{ n: number }]
    expect(n, 'at every moment each place is in one of both').toBe(given.length)
  }
  // on a busy computer a program is often killed before it answers anybody
  for (let waited = 0; (answers['200'] ?? 0) <= 5 && waited < 60_000; waited += 100) await Bun.sleep(100)
  works = false
  await Promise.all([...asking, changing])
  expect(answers['200'], JSON.stringify(answers)).toBeGreaterThan(5)
  expect(Object.keys(answers).filter((status) => !['200', 'gone'].includes(status))).toEqual([])

  // what the hosts say last is what counts, and the others that are still there say so too
  for (const who of [olivia, rita]) await x.mine(who, true)
  await x.sweep()
  const [open, closed] = [await placesIn('workspace_access'), await placesIn('workspace_access_held')]
  expect([...open, ...closed].sort(), 'nothing is lost, nothing is there twice, and each is as it was given').toEqual(given)
  const nameOf = new Map([[olivia.userId, 'olivia'], [rita.userId, 'rita'], [max.userId, 'max']])
  const mayOpen = (workspaceId: string, who: string) => who !== 'max' && holds.get(workspaceId)!.every(({ server, isPay }) => !isPay || readsPay.has(`${who} ${server}`))
  const idsOf = (rows: string[]) => rows.map((row) => JSON.parse(row) as { workspace_id: string; user_id: string }).map((row) => `${row.workspace_id} ${nameOf.get(row.user_id)}`).sort()
  const expected = [...holds.keys()].flatMap((id) => ['olivia', 'rita', 'max'].map((who) => ({ at: `${id} ${who}`, isOpen: mayOpen(id, who) })))
  expect(idsOf(open)).toEqual(expected.filter((e) => e.isOpen).map((e) => e.at).sort())
  expect(idsOf(closed)).toEqual(expected.filter((e) => !e.isOpen).map((e) => e.at).sort())

  // each step stands in the log once, and no step stands there that was not taken
  const count = (rows: Array<{ at: string; action: string; n: number }>) => rows.map(({ at, action, n }) => `${at} ${action} ${n}`).sort()
  const told = (await admin`
    select target_id || ' ' || (details ->> 'user_id') as at, action, count(*)::int as n from audit_events
    where org_id = ${orgId} and action in ('workspace.access_held', 'workspace.access_given_back') group by 1, 2`) as Array<{ at: string; action: string; n: number }>
  const taken = (await admin`select at, action, count(*)::int as n from rights_steps group by 1, 2`) as Array<{ at: string; action: string; n: number }>
  expect(count(told)).toEqual(count(taken))
  const steps = taken.reduce((sum, { n }) => sum + n, 0)
  expect(steps).toBeGreaterThan(given.length)
  console.log(`[repository rights] ${KILLS} kills, ${JSON.stringify(answers)}, ${steps} steps of ${given.length} places`)
}, 600_000)
