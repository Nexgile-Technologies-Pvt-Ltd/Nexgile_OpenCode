/**
 * USE-9 (#2473): the service is killed while it brings the company map and its home in a repository together. It runs twice, as the real program (`main()`), over the made-up GitHub, whose webhooks reach
 * it. In each round somebody pushes to the repository and somebody approves an entry on the page; later a person merges the pull request. After a moment that is another one each time the program that is
 * at it gets SIGKILL: while the files are read, while they come in, while the commit, the branch or the pull request is made. The other one goes on, and a new one begins. Afterwards each commit came in
 * once, there was one pull request for each round with one commit, and both sides say the same. `home-kills.integration.ts` stops at every single place, in one process.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { githubEnvOf } from '../../../../../test/helpers/github.ts'
import { comesAbout, numbersFrom } from '../../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../../test/helpers/process.ts'
import { smallMap } from '../../__tests__/files-world.ts'
import { HOME_DUE_JOB } from '../jobs.ts'
import { FOLDER, homeWorld, type HomeWorld, withoutRemarks } from './home-world.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(2, Number(process.env.KILLS ?? 4)))
const ROUNDS = Math.ceil(KILLS / 2)
const [CLIENT, THING, BRANCH] = ['ontology/words/client.yaml', 'ontology/things/customer.yaml', 'nexgile/company-map']

let h: HomeWorld
let programs: Promise<PlatformProcess>[] = []
const start = async (): Promise<PlatformProcess> => {
  const program = spawnOnDb(h.w.t.url, githubEnvOf(h.gh))
  await program.waitForListening(60_000)
  return program
}
/** In this process the time stands still between two calls. */
const sync = () => { h.w.clock.now = Date.now() }
/** The minute of the clock comes sooner here. */
const minute = () => h.w.t.admin`
  insert into jobs (id, kind, payload, max_attempts) select gen_random_uuid(), ${HOME_DUE_JOB}, '{}'::jsonb, 1
  where not exists (select 1 from jobs where kind = ${HOME_DUE_JOB} and status in ('queued', 'running') and run_at <= now())`
const comes = (what: () => Promise<boolean>) => comesAbout(async () => { await minute(); return what() }, 60_000)
const workerOf = (program: PlatformProcess): string => String(program.entries().find(({ event }) => event === 'worker_started')?.worker_id)

/** The one that looks at this moment, or the older one. What it held is free after two minutes: they are over at once here. */
async function killsOne(): Promise<boolean> {
  const both = await Promise.all(programs)
  const [job] = (await h.w.t.admin`select locked_by as worker from jobs where status = 'running' and kind = 'company_map.home' order by run_at limit 1`) as Array<{ worker: string }>
  const of = Math.max(0, both.findIndex((program) => workerOf(program) === job?.worker))
  const killed = both[of]!
  killed.kill('SIGKILL')
  await killed.proc.exited
  programs = programs.filter((_, one) => one !== of)
  await h.w.t.admin`update jobs set locked_until = now() - interval '1 second' where status = 'running' and locked_by = ${workerOf(killed)}`
  if (job) await h.w.t.admin`update company_map_homes set lease_until = now() - interval '1 second' where org_id = ${h.A} and lease_until is not null`
  return job !== undefined
}
const isLooking = async (): Promise<boolean> => ((await h.w.t.admin`select 1 from jobs where status = 'running' and kind = 'company_map.home'`) as unknown[]).length > 0
const quiet = async (): Promise<boolean> => {
  const [home] = (await h.w.t.admin`select lease_until is null and next_at > now() and asked_at <= began_at as rests from company_map_homes where org_id = ${h.A}`) as Array<{ rests: boolean | null }>
  const [jobs] = (await h.w.t.admin`select count(*)::int as n from jobs where kind in ('company_map.home', 'github.webhook') and status in ('queued', 'running')`) as Array<{ n: number }>
  return home?.rests === true && jobs!.n === 0
}

beforeAll(async () => {
  h = await homeWorld('homekilled')
  sync()
  await smallMap(h)
  await h.inStep()
  programs.push(start(), start())
  await Promise.all(programs)
}, 180_000)
afterAll(async () => {
  for (const program of programs) (await program.catch(() => null))?.kill('SIGKILL')
  await h?.end()
}, 60_000)

test(`${ROUNDS * 2} kills or more while both sides change: nothing comes in twice, one pull request for each round, and nothing is lost`, async () => {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2473))
  const began = { pulls: h.pulls().length, read: (await h.audits('company_map.home_read')).length, made: (await h.audits('company_map.home_pull_request')).length }
  let busy = 0
  /** Does something, kills the one that is at it, and waits until `isOver`. Without a kill: how long the first look took. */
  async function step(what: string, work: () => Promise<unknown>, kill: number | null, isOver: () => Promise<boolean>): Promise<number> {
    // both are there, or the one that begins anew would be waited for in place of the look
    await Promise.all(programs)
    sync()
    await work()
    await minute()
    await comesAbout(isLooking, 5_000)
    const begun = performance.now()
    if (kill !== null) {
      await Bun.sleep(kill)
      if (await killsOne()) busy++
      programs.push(start())
    } else await comesAbout(async () => !(await isLooking()), 30_000)
    const took = performance.now() - begun
    if (!(await comes(async () => (await quiet()) && (await isOver())))) {
      const state = await h.w.t.admin`select to_jsonb(s) as home from company_map_homes s where org_id = ${h.A}`
      throw new Error(`${what} did not come about: ${JSON.stringify([state, h.pulls().slice(-3), await h.w.t.admin`select kind, status, attempts, last_error from jobs where status <> 'done'`])}`)
    }
    return took
  }
  async function round(n: string, kill: ((takes: number) => number) | null, takes: [number, number]): Promise<[number, number]> {
    const both = await step(`${n}, both sides`, async () => {
      await h.approved('word/client', { description: `Page ${n}` })
      await h.say(THING, `Repository ${n}`)
    }, kill && kill(takes[0]), async () => h.open().length === 1 && h.said(CLIENT, BRANCH) === `Page ${n}` && (await h.entry('thing/customer')).proposals.length === 1)
    expect(h.person.log(`main..${BRANCH}`)).toEqual(['Company map: 1 entry'])
    // only what somebody approved is in it, also when it began before the push
    expect(h.person.git(['diff', '--name-only', `main...${BRANCH}`]).trim()).toBe(`${FOLDER}/${CLIENT}`)
    const merge = await step(`${n}, merged`, async () => {
      // a person takes what the repository said, and another one approves it
      const { proposals: [proposal], revision } = await h.entry('thing/customer')
      await h.decide('thing/customer', { decision: 'take', proposal: proposal!.digest, revision }, h.admin)
      await h.approve('thing/customer', h.owner)
      await h.merge(h.open()[0]!.number)
    }, kill && kill(takes[1]), async () => h.open().length === 0 && h.said(CLIENT) === `Page ${n}`)
    return [both, merge]
  }
  // the second one says how long it takes: the first time everything is read from the disk
  await round('calm', null, [0, 0])
  const took = await round('calm again', null, [0, 0])
  // On a busy machine a look can be over before its moment comes: more rounds then, until more than half of the kills that were asked for hit one
  let rounds = 0
  while (rounds < ROUNDS || (busy <= ROUNDS && rounds < ROUNDS * 3)) await round(`round ${++rounds}`, (ms) => next() * ms, took)
  console.info(`[use-9] ${rounds * 2} kills in looks of ${took.map(Math.round).join(' and ')} ms, ${busy} of them in the middle of a look`)

  sync()
  const pulls = h.pulls().slice(began.pulls)
  expect(pulls.map(({ state, merged }) => ({ state, merged }))).toEqual(Array.from({ length: rounds + 2 }, () => ({ state: 'closed', merged: true })))
  expect((await h.audits('company_map.home_pull_request')).length - began.made).toBe(rounds + 2)
  const read = (await h.audits('company_map.home_read')).slice(began.read).map(({ commit }) => commit)
  // the push of a person and the merge, in each round
  expect([read.length, new Set(read).size]).toEqual([(rounds + 2) * 2, (rounds + 2) * 2])
  expect(h.person.git(['for-each-ref', '--format=%(refname:short)', 'refs/heads/nexgile']).split('\n').filter((name) => name.startsWith('nexgile/company-map-'))).toEqual([])
  expect(withoutRemarks(h.folder())).toEqual(withoutRemarks(await h.out()))
  expect(await h.shown()).toMatchObject({ waits: 0, problem: null })
  expect(busy).toBeGreaterThan(ROUNDS)
  expect((await h.w.t.admin`select count(*)::int as n from jobs where kind like 'company_map.home%' and status = 'dead'`)[0]).toEqual({ n: 0 })
}, 120_000 + 3 * KILLS * 60_000)
