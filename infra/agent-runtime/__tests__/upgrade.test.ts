/**
 * An upgrade, a step back and a restore while cases are open (SHP-2, #1438), with the images that a customer runs: the older versions of
 * packages/agent-runtime/upgrades.json and the one of this commit, a PostgreSQL in a container, and the made-up company of the load tests,
 * which keeps its own books.
 *
 *   docker build -f infra/Dockerfile.agent-runtime -t nexgile/agent-runtime:dev .
 *   NEXGILE_IMAGE_TESTS=1 bun test ./infra/agent-runtime/__tests__/upgrade.test.ts
 *
 * Only on Linux: the containers use the network of the machine. Behind a proxy that looks into TLS, name its certificates in RUNNER_BUILD_CA_FILE.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { letterOf } from '../../load/agents/cases.ts'
import { compare } from '../../load/agents/compare.ts'
import { Installation, type InstallationOptions, until, type Version } from '../../load/agents/installation.ts'
import { openRuns, toldCases } from '../../load/agents/measure.ts'
import { percentiles } from '../../load/agents/scenario.ts'
import { OpenCases } from '../every-kind/cases.ts'
import { type Company, openCompany } from '../every-kind/company.ts'
import { ALL_PLACES, everyKind } from '../every-kind/package.ts'
import { imageOf, olderVersions } from '../older.ts'

const ROOT = resolve(import.meta.dir, '../../..')
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-runtime')
const CURRENT: Version = { image: process.env.NEXGILE_IMAGE_AGENT_RUNTIME || 'nexgile/agent-runtime:dev', migrations: join(ROOT, 'packages/agent-runtime/migrations') }
const POSTGRES = /image: (pgvector\/pgvector:\S+-pg16\S*@sha256:[0-9a-f]{64})/.exec(readFileSync(join(ROOT, 'infra/compose.yaml'), 'utf8'))![1]!
/** To which a company moves up from 16: what Amazon and Azure have, and the newest one. */
const NEXT_POSTGRES = [
  [18, 'pgvector/pgvector:1.0.0-pg18-trixie@sha256:63e9cea029fb69c2afb405eadc3e39e40d0619028d7745d203c04fd3352d3f2d'],
  [19, 'pgvector/pgvector:1.0.0-pg19-trixie@sha256:982950097fbc56a7e66f3e2a064d767c7421bd58cf879d9ea1e4be403e2bb837'],
] as const
const MINUTE = 60_000
/** How many cases the older version has worked through before the update (FIN-5, #2091). The plan asked for 10,000, which take some 20 minutes. */
const MANY = Number(process.env.NEXGILE_UPGRADE_RUNS || 1_000)

const docker = (...args: string[]): string => {
  const { status, stdout, stderr } = spawnSync('docker', args, { encoding: 'utf8' })
  if (status !== 0) throw new Error(`docker ${args[0]}: ${stderr}`)
  return stdout.trim()
}

interface Database {
  name: string
  url: string
}

/** A PostgreSQL of its own. `megabytes`: its disk is no larger. */
async function startDatabase(megabytes?: number, image = POSTGRES): Promise<Database> {
  const [name, password] = [`agents-upgrade-${crypto.randomUUID().slice(0, 8)}`, crypto.randomUUID()]
  docker('run', '--detach', '--name', name, '--publish', '127.0.0.1::5432', '--env', `POSTGRES_PASSWORD=${password}`, ...(megabytes ? ['--tmpfs', `/var/lib/postgresql/data:size=${megabytes}m`] : []), image)
  await until('the database', async () => spawnSync('docker', ['exec', name, 'pg_isready', '--host', '127.0.0.1']).status === 0)
  return { name, url: `postgres://postgres:${password}@${docker('port', name, '5432').split('\n')[0]}/postgres` }
}

/** Numbers of cases, from `first` on. The package asks a person about each tenth number (`waitsForPerson`), and about no other. */
const forPerson = (count: number, first = 0): string[] => Array.from({ length: count }, (_, at) => `inv-${(first + at + 1) * 10}`)
const alone = (count: number, first = 0): string[] => Array.from({ length: count }, (_, at) => first + at).map((at) => `inv-${at + Math.floor(at / 9) + 1}`)

describe.skipIf(!ENABLED)(`cases that are open while the version or the database changes (NEXGILE_IMAGE_TESTS=1, ${CURRENT.image})`, () => {
  let database: Database
  let world: Installation
  /** Every case for which the API said that it takes it. */
  let given: string[]
  let company: Company | undefined
  const databases: Database[] = []

  const open = async (options: InstallationOptions): Promise<void> => {
    given = []
    world = await Installation.open({ programs: 2, database: database.url, ...options })
  }
  const start = async (invoices: string[]): Promise<void> => {
    await Promise.all(
      invoices.map(async (invoiceId) => {
        const { status, body } = await world.call('program', 'POST', '/workflows/refund/runs', { input: { invoiceId, letter: letterOf(invoiceId) } })
        expect([invoiceId, status, (body as { isNew?: boolean }).isNew]).toEqual([invoiceId, 201, true])
        given.push(invoiceId)
      }),
    )
  }
  /** The package with a case for each place at which one can wait, and the made-up company around it. */
  const openEveryKind = async (from: Version): Promise<Company> => {
    company = openCompany()
    await open({
      from,
      files: everyKind(ALL_PLACES),
      around: { connections: `      ledger: { kind: http, settings: { url: "${company.url}/ledger", sign_in: bearer }, secret: { env: LOAD_SYSTEM } }\n      own: { kind: worker }\n`, modelUrl: `${company.url}/model/v1`, env: {} },
    })
    return company
  }
  const waiting = () => world.owner<Array<{ id: string }>>`select id from approvals where state = 'open' order by created_at`
  /** How the cases stand, for whoever reads that a wait was in vain. */
  const picture = async (): Promise<string> =>
    JSON.stringify({
      approvals: await world.owner`select state, count(*)::int as count from approvals group by state`,
      runs: await world.owner`select state, count(*)::int as count from runs group by state`,
      troubles: await world.owner`select code, count(*)::int as count, min(message) as message from troubles group by code`,
    })
  const waitFor = (count: number) =>
    until(`${count} approvals`, async () => (await waiting()).length === count, 2 * MINUTE).catch(async (error: Error) => {
      throw new Error(`${error.message}: ${await picture()}`)
    })
  const sayYes = async (count: number): Promise<void> => {
    for (const { id } of (await waiting()).slice(0, count)) expect(await world.call('lead', 'POST', `/approvals/${id}/decide`, { answer: 'yes' })).toMatchObject({ status: 200 })
  }
  const allOver = () => until('the end of every run', async () => (await openRuns(world.owner)) === 0, 4 * MINUTE)
  const said = (): string => world.programs.map(({ logFile }) => readFileSync(logFile, 'utf8')).join('\n')
  /** Every case ended, and is paid once. */
  const allRight = async (): Promise<void> => {
    await allOver()
    const { booked } = await world.books()
    expect(compare(given, await toldCases(world.owner), booked)).toEqual({ cases: given.length, right: given.length, doubled: 0, lost: 0, silent: 0, unknown: 0, notPaid: 0, open: 0, notThere: 0, strange: 0, examples: [] })
    expect(await world.owner`select count(*)::int as count from runs where state <> 'done'`).toEqual([{ count: 0 }] as never)
  }
  const recordIsWhole = (): void => {
    const { status, said } = world.command(['record', 'check', '--area', 'finance'], CURRENT)
    expect({ status, said }).toMatchObject({ status: 0 })
  }

  beforeAll(async () => {
    docker('image', 'inspect', CURRENT.image)
    databases.push((database = await startDatabase()))
  }, 5 * MINUTE)
  afterEach(async () => {
    await world?.close()
    await company?.stop()
    company = undefined
  }, 2 * MINUTE)
  afterAll(() => {
    for (const { name } of databases) docker('rm', '--force', '--volumes', name)
  })

  describe.each(olderVersions())('$name', (older) => {
    let version: Version
    beforeAll(() => {
      version = imageOf(older)
    }, 20 * MINUTE)

    test(`100 cases are open, 30 of them wait for a person: the versions work side by side, and then only the new one${older.back ? ', and the old one again' : ''}`, async () => {
      await open({ from: version, company: { modelMs: 6_000 } })
      await start(forPerson(30))
      await waitFor(30)
      await start(alone(70))
      expect(await openRuns(world.owner)).toBe(100)

      // the first program of the new version brings the tables up to date, and the old ones work on
      await world.addProgram({}, CURRENT)
      expect(await openRuns(world.owner)).toBeGreaterThan(90)
      await sayYes(5)
      await start(alone(10, 70))
      await world.addProgram({}, CURRENT)
      await world.leave(0)
      await sayYes(5)
      await world.leave(0)
      await start([...forPerson(10, 30), ...alone(10, 80)])
      await waitFor(30)

      if (older.back) {
        await start(alone(20, 90))
        for (let program = 0; program < 2; program++) {
          await world.addProgram({}, version)
          await world.leave(0)
        }
        expect(said()).toContain('database_is_newer')
        await start([...forPerson(5, 40), ...alone(5, 110)])
        await waitFor(35)
        await sayYes(15)
        // and once more to the new one, with cases that both have worked on
        for (let program = 0; program < 2; program++) {
          await world.addProgram({}, CURRENT)
          await world.leave(0)
        }
      }
      await sayYes(100)
      await allRight()
      recordIsWhole()
    }, 10 * MINUTE)

    // A refund waits for a person only. Here a case stands at each place at which one can wait: a time, an event, a form, two people, another run,
    // an item of a list, the round of a loop, a worker, an agent of another kit, and so on. What one version began, the other one goes on with
    test.skipIf(!older.everyKind)(`a case stands at every place at which one can wait, and a stop holds while the versions change${older.back ? ', forward and back' : ''}`, async () => {
      const made = await openEveryKind(version)
      const cases = new OpenCases(world, made, { oldAnswersWithErrors: !older.readsNewer })
      const canBeRead = async (by: 'the version that wrote it' | 'an older one'): Promise<void> => expect(await cases.unreadable(by)).toEqual([])
      /** Nothing goes on while the programs change. */
      const paused = async (change: () => Promise<void>): Promise<void> => {
        const goOn = await cases.stop()
        await change()
        await goOn()
      }

      // some wait for a time that is over beside both versions, some for one that is over later, and some longer than a run stays in memory
      for (const [group, seconds] of [['a', 5], ['b', 30], ['c', 60], ['d', 90]] as const) await cases.begin(group, ALL_PLACES, seconds)
      await cases.settle(['a', 'b', 'c', 'd'])
      await cases.move(['b', 'd'])
      await cases.settle(['b', 'd'])

      await paused(async () => {
        await world.addProgram({}, CURRENT)
        await canBeRead('the version that wrote it')
      })
      // Both versions work now. One from before 25 December 2026, 13:28 UTC, writes no event for the word of each person: when the newer one asks two people,
      // the older one takes the first yes and the newer one the second, the check of the record misses the first, as it has to
      await cases.begin('e', older.readsNewer ? ALL_PLACES : ALL_PLACES.filter((place) => place !== 'two'), 20)
      await cases.settle(['e'])
      await cases.finish(['a'])
      await cases.move(['e'])
      await cases.settle(['e'])
      await world.leave(0)
      await world.leave(0)
      await cases.finish(['b'])
      await cases.begin('f', ALL_PLACES, 25)
      await cases.settle(['f'])

      if (older.back) {
        await paused(async () => {
          await world.addProgram({}, version)
          await world.leave(0)
          if (older.readsNewer) await canBeRead('an older one')
        })
        // the cases that both versions know. Those that the newer one began may have to wait for it
        await cases.finish(['c'])
        await cases.begin('g', ALL_PLACES, 15)
        await cases.settle(['g'])
        await world.addProgram({}, CURRENT)
        await world.leave(0)
      }
      await cases.finish(older.back ? ['c', 'd', 'e', 'f', 'g'] : ['c', 'd', 'e', 'f'])
      await cases.finishTheLine()
      expect(await cases.mistakes()).toEqual({})
      await canBeRead('the version that wrote it')
      recordIsWhole()
    }, 15 * MINUTE)
  })

  // What an update does to a database that is not empty: how long the tables take, whether somebody has to wait meanwhile, and whether what the older
  // version wrote can still be found, read and counted, by both versions
  test(`${MANY.toLocaleString('en-US')} cases of the older version: the update goes on beside the work, every old case can be read, and both versions go on`, async () => {
    // the first one whose packages are those of today: from it the way is the longest
    const older = olderVersions().find(({ comparesTeams }) => comparesTeams)!
    const said = (line: string): void => console.log(`upgrade with ${MANY} cases: ${line}`)
    await open({ from: imageOf(older), company: { modelMs: 0 } })
    const [open100, letters] = [forPerson(100), alone(MANY - 100)]
    const began = performance.now()
    await start(open100)
    for (let at = 0; at < letters.length; at += 40) {
      await start(letters.slice(at, at + 40))
      // no more than a queue that the made-up company can take
      await until('room for more', async () => (await openRuns(world.owner)) < 300, 5 * MINUTE)
    }
    await until('the end of what waits for nobody', async () => (await openRuns(world.owner)) === 100, 5 * MINUTE)
    said(`worked through in ${Math.round((performance.now() - began) / 1000)} s`)
    const [oldest] = await world.owner<Array<{ id: string }>>`select id from runs where state = 'done' order by created_at limit 1`
    const told = async (id: string): Promise<unknown> => {
      const [run, events] = [await world.call('operator', 'GET', `/runs/${id}`), await world.call('operator', 'GET', `/runs/${id}/events?limit=500`)]
      expect([run.status, events.status]).toEqual([200, 200])
      return { state: (run.body as { state: string }).state, events: (events.body as { events: Array<{ seq: number; type: string }> }).events.map(({ seq, type }) => [seq, type]) }
    }
    const asTheOlderSaid = await told(oldest!.id)

    // people look, and new letters come, all the time
    const [waits, refused]: [number[], string[]] = [[], []]
    let [isOver, next] = [false, MANY - 100]
    const look = (async () => {
      while (!isOver) {
        for (const path of ['/runs?limit=50', '/inbox?limit=50', `/runs/${oldest!.id}`]) {
          const from = performance.now()
          const { status, body } = await world.call('operator', 'GET', path)
          waits.push(performance.now() - from)
          if (status !== 200) refused.push(`${path}: ${status} ${JSON.stringify(body)}`)
        }
        await Bun.sleep(100)
      }
    })()
    const work = (async () => {
      while (!isOver) {
        await start(alone(1, next++))
        await Bun.sleep(250)
      }
    })()
    const change = async (what: string, to: Version): Promise<void> => {
      for (let program = 0; program < 2; program++) {
        const from = performance.now()
        await world.addProgram({}, to)
        said(`${what}, program ${program + 1} was ready after ${((performance.now() - from) / 1000).toFixed(1)} s`)
        await world.leave(0)
        await sayYes(10)
      }
    }
    try {
      await change('forward', CURRENT)
      expect(await told(oldest!.id)).toEqual(asTheOlderSaid)
      if (older.back) {
        await change('back', imageOf(older))
        expect(await told(oldest!.id)).toEqual(asTheOlderSaid)
        await change('forward again', CURRENT)
      }
    } finally {
      isOver = true
      await Promise.all([look, work])
    }
    said(`${waits.length} looks meanwhile, p95 ${percentiles(waits).p95} ms, the longest ${Math.max(...waits).toFixed(0)} ms, ${next - (MANY - 100)} new cases`)
    expect(refused).toEqual([])
    expect(Math.max(...waits)).toBeLessThan(10_000)

    await sayYes(100)
    await allRight()
    // the pages of the Console over what both versions wrote, also those that the older version did not have: they are turned on now
    await world.changeSettings((settings) => settings.replace('    name: Finance\n', '$&    features: [files, programs, quality, runs]\n'))
    const pages = ['', '/runs?limit=50&with=facts', '/runs?limit=50&with=facts&state=done&search=inv-1', '/runs/numbers', '/costs', '/troubles', '/agents?limit=50', '/quality', '/files?limit=50']
    for (const path of pages) {
      const from = performance.now()
      const { status, body } = await world.call('operator', 'GET', path)
      expect([path, status, status === 200 ? '' : body]).toEqual([path, 200, ''])
      expect(performance.now() - from).toBeLessThan(5_000)
    }
    // and they count every case, whoever wrote it
    await until('every case is counted', async () => ((await world.call('operator', 'GET', '/runs/numbers?last=7d')).body as { runs: number }).runs === given.length, 2 * MINUTE)
    recordIsWhole()
  }, 60 * MINUTE)

  test.each(NEXT_POSTGRES)('the database moves from PostgreSQL 16 to %d while a case stands at every place at which one can wait: each one goes on there, and none is lost or done twice', async (newer, image) => {
    const next = await startDatabase(undefined, image)
    databases.push(next)
    const made = await openEveryKind(CURRENT)
    const cases = new OpenCases(world, made)
    const major = async (): Promise<number> => (await world.owner<Array<{ major: number }>>`select current_setting('server_version_num')::int / 10000 as major`)[0]!.major
    expect(await major()).toBe(16)
    // some wait for a time that is over before the move, some for one that passes during it, and some for one after it
    for (const [group, seconds] of [['a', 5], ['b', 30], ['c', 90]] as const) await cases.begin(group, ALL_PLACES, seconds)
    await cases.settle(['a', 'b', 'c'])
    await cases.move(['b'])
    await cases.settle(['b'])

    // a stop holds on the other server too
    const goOn = await cases.stop()
    await world.moveTo(next.url)
    expect(await major()).toBe(newer)
    expect(await cases.unreadable('the version that wrote it')).toEqual([])
    await goOn()

    await cases.finish(['a', 'b'])
    await cases.begin('d', ALL_PLACES, 15)
    await cases.settle(['d'])
    await cases.finish(['c', 'd'])
    await cases.finishTheLine()
    expect(await cases.mistakes()).toEqual({})
    expect(await cases.unreadable('the version that wrote it')).toEqual([])
    recordIsWhole()
  }, 15 * MINUTE)

  test('the disk of the database is full in the middle of an upgrade: the new version says so and ends, the old one works on, and with room again the upgrade goes on', async () => {
    const small = await startDatabase(300)
    databases.push(small)
    await open({ database: small.url, from: imageOf(olderVersions()[0]!), company: { modelMs: 3_000 } })
    await start(forPerson(10))
    await waitFor(10)
    await start(alone(10))
    const applied = async (): Promise<number> => (await world.owner<Array<{ count: number }>>`select count(*)::int as count from schema_migrations`)[0]!.count
    const before = await applied()

    docker('exec', small.name, 'sh', '-c', 'cat /dev/zero > /var/lib/postgresql/data/filler 2> /dev/null || true')
    const message = await world.addProgram({}, CURRENT).then(() => 'It started.', String)
    expect(message).toContain('The program ended with 1')
    expect(message).toMatch(/could not be brought up to date.*No space left on device/)
    // some seconds in which nothing can be written
    await Bun.sleep(10_000)
    docker('exec', small.name, 'rm', '/var/lib/postgresql/data/filler')
    // it stopped between two migrations: each one is there as a whole or not at all
    const all = readdirSync(CURRENT.migrations).filter((file) => file.endsWith('.sql')).length
    expect(await applied()).toBeGreaterThanOrEqual(before)
    expect(await applied()).toBeLessThan(all)

    await start(alone(5, 10))
    await world.addProgram({}, CURRENT)
    expect(await applied()).toBe(all)
    await world.leave(0)
    await world.leave(0)
    await sayYes(100)
    await allRight()
    recordIsWhole()
  }, 10 * MINUTE)

  test('the database comes back from a backup, and 20 actions were done since: none is done again, and what the business system does not show waits for a person', async () => {
    await open({ from: CURRENT, company: { modelMs: 200 } })
    // done before the backup, waiting at the backup and never decided, waiting at the backup and paid after it
    await start(alone(5))
    await allOver()
    await start(forPerson(25))
    await waitFor(25)
    const copy = world.backUp()
    await world.nextMark()
    await sayYes(20)
    await until('20 more payments', async () => Object.keys((await world.books()).booked).length === 25)
    // cases that began after the backup: the Runtime will not know them any more
    await start(alone(5, 5))
    await until('5 more payments', async () => Object.keys((await world.books()).booked).length === 30)
    await until('the end of what was decided', async () => (await openRuns(world.owner)) === 5)

    let looked: ReturnType<Installation['command']> | undefined
    await world.bringBack(copy, () => {
      // as the guide says: first the tables and the rights of the login, and then the look
      expect(world.command(['migrate'])).toMatchObject({ status: 0 })
      looked = world.command(['recovery', 'check'])
    })
    expect(looked).toMatchObject({ status: 0 })
    expect(said()).toContain('database_came_back')

    // the letters of the lost cases are sent again, and the person says yes once more
    given = given.slice(0, -5)
    await start(alone(5, 5))
    await waitFor(25)
    await sayYes(25)
    const waitsForOperator = () => world.owner<Array<{ saw: string; count: number }>>`select saw, count(*)::int as count from recovery_questions group by saw`
    await until('what waits for an operator', async () => (await waitsForOperator())[0]?.count === 5, MINUTE)
    await until('the end of what was done before', async () => (await openRuns(world.owner)) === 5, MINUTE)
    expect(await waitsForOperator()).toEqual([{ saw: 'not_there', count: 5 }] as never)
    // nothing was called: a second call would be in the books, although its key makes it harmless here
    const books = await world.books()
    expect({ paid: Object.keys(books.booked).length, repeated: books.repeated }).toEqual({ paid: 30, repeated: 0 })

    await until('the look whether the other Runtime still works', async () => {
      const answer = await world.call('operator', 'POST', '/recovery/open', { reason: 'Compared with the list of payments.' })
      return answer.status === 200
    }, MINUTE)
    await allRight()
    expect((await world.books()).repeated).toBe(0)
    recordIsWhole()
  }, 10 * MINUTE)
})
