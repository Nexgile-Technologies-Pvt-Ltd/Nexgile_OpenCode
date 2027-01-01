/**
 * Programs that stop at any moment while they work on the home of the company map, or that are only slow (USE-9): nothing happens twice, and nothing is lost. Every call to the host and every transaction
 * of a look is one place to stop, before it and after it.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { hostWith } from '../../../../studio/git/__tests__/git-world.ts'
import { smallMap } from '../../__tests__/files-world.ts'
import type { HomeEnv } from '../env.ts'
import { lookAtHome } from '../run.ts'
import { askForLook, homesDue, LEASE_MS } from '../store.ts'
import { homeWorld, type HomeWorld } from './home-world.ts'

setDefaultTimeout(600_000)
let h: HomeWorld
beforeAll(async () => {
  h = await homeWorld('homekill')
  await smallMap(h)
  await h.inStep()
}, 180_000)
afterAll(async () => { await h?.end() }, 60_000)

const CLIENT = 'ontology/words/client.yaml'
const THING = 'ontology/things/customer.yaml'
const INVOICE = 'ontology/objects/invoice.yaml'
const branch = 'nexgile/company-map'

/** A program that stands still at its `at`-th step, or where `isThere` says so. `reached`: it stands there. `go`: it was only slow. */
function standingStill(at: number | ((name: string) => boolean)): { env: HomeEnv; reached: Promise<string>; go: () => void; steps: string[] } {
  const steps: string[] = []
  const stands = Promise.withResolvers<string>()
  const goes = Promise.withResolvers<void>()
  const step = async (name: string): Promise<void> => {
    const isThere = typeof at === 'number' ? steps.length === at : at(name)
    steps.push(name)
    if (isThere) { stands.resolve(name); await goes.promise }
  }
  const db: Db = {
    ...h.env.db,
    async withOrg(orgId, work, options) {
      await step(`before ${options?.name}`)
      const done = await h.env.db.withOrg(orgId, work, options)
      await step(`after ${options?.name}`)
      return done
    },
  }
  return { env: { ...h.env, db, host: (orgId, repo) => hostWith(h.env.host(orgId, repo), (when, name) => step(`${when} ${name}`)) }, reached: stands.promise, go: goes.resolve, steps }
}

const branches = () => h.person.git(['for-each-ref', '--format=%(refname:short)', 'refs/heads/nexgile']).split('\n').filter(Boolean)
interface Before { pulls: number; read: number; made: number }
const count = async (): Promise<Before> => ({ pulls: h.pulls().length, read: (await h.audits('company_map.home_read')).length, made: (await h.audits('company_map.home_pull_request')).length })

/** All places take a quarter of an hour. Without this, every fourth is tried, another one of them for each kind of change. */
const EVERY = process.env.COMPANY_MAP_EVERY_STEP ? 1 : 4
let begins = 0

/** `arrange`: what has changed on both sides. `check`: what has to be there in the end, whatever happened. */
function atEachStep(name: string, arrange: (n: string) => Promise<void>, check: (n: string, before: Before) => Promise<void>): void {
  for (const isSlow of [false, true]) {
    test(`${name}: ${isSlow ? 'a program that is only slow, and another one goes on meanwhile' : 'a program that stops'}`, async () => {
      const tried = async (at: number): Promise<string[]> => {
        const n = `${name} ${isSlow ? 'slow' : 'stopped'} ${at}`
        await arrange(n)
        const before = await count()
        // its turn has come, and that stays so until a look has ended
        await h.inA((tx) => askForLook(tx, new Date(h.w.clock.now)))
        const program = standingStill(at)
        const outcome = lookAtHome(program.env, h.A)
        const place = await Promise.race([program.reached, outcome.then(() => null)])
        h.w.clock.now += LEASE_MS + 1_000
        await h.later(1)
        if (isSlow) { program.go(); await outcome.catch(() => undefined) }
        try {
          await check(n, before)
          await h.later(16)
          await check(n, before)
        } catch (error) {
          throw new Error(`It stood still ${place} (step ${at}), and the card says ${JSON.stringify((await h.shown()).problem)}: ${(error as Error).message}`)
        }
        await settle()
        return program.steps
      }
      // one that never stops says which places there are; of those that come often, such as the reading of a file, the first and the last one count
      const steps = await tried(-1)
      const places = steps.flatMap((step, at) => (steps.indexOf(step) === at || steps.lastIndexOf(step) === at ? [at] : []))
      expect(places.length).toBeGreaterThan(20)
      for (let at = begins++ % EVERY; at < places.length; at += EVERY) await tried(places[at]!)
    })
  }
}

/** Takes what the repository said, and merges. */
async function settle(): Promise<void> {
  for (const key of ['thing/customer']) {
    for (const { digest } of (await h.entry(key)).proposals) await h.decide(key, { decision: 'turn_down', proposal: digest, revision: (await h.entry(key)).revision, note: '' }, h.admin)
  }
  await h.later()
  await h.inStep()
}

atEachStep('a change on both sides', async (n) => {
  await h.say(THING, `Repository ${n}`, { told: false })
  await h.approved('word/client', { description: `Page ${n}` })
}, async (n, before) => {
  expect(h.open()).toHaveLength(1)
  expect([h.said(CLIENT, branch), h.said(THING, branch)]).toEqual([`Page ${n}`, `Repository ${n}`])
  expect(h.person.log(`main..${branch}`)).toEqual(['Company map: 1 entry'])
  expect(branches()).toEqual([branch])
  const { proposals, content } = await h.entry('thing/customer')
  expect([proposals.length, proposals[0]?.changes.map(({ path }) => path), content.description]).toEqual([1, [['description']], expect.not.stringContaining(n)])
  expect(await count()).toEqual({ pulls: before.pulls + 1, read: before.read + 1, made: before.made + 1 })
  expect(await h.shown()).toMatchObject({ waits: 1, problem: null, isLooking: false, request: { state: 'open', isTakenOver: false, entries: 1 } })
})

describe('a pull request that is open', () => {
  atEachStep('more goes onto it', async (n) => {
    await h.approved('word/client', { description: `First ${n}` })
    await h.later()
    await h.approved('word/client', { description: `Second ${n}` })
    await h.approved('object/invoice', { description: `Third ${n}` })
  }, async (n, before) => {
    expect(h.open()).toHaveLength(1)
    expect([h.said(CLIENT, branch), h.said(INVOICE, branch)]).toEqual([`Second ${n}`, `Third ${n}`])
    expect(h.person.log(`main..${branch}`)).toEqual(['Company map: 2 entries', 'Company map: 1 entry'])
    expect(branches()).toEqual([branch])
    expect(await count()).toEqual({ ...before, made: before.made + 1 })
    expect(h.open()[0]!.body).toContain('`object/invoice`')
  })

  atEachStep('it begins anew where the branch is now', async (n) => {
    await h.approved('word/client', { description: `Page ${n}` })
    await h.later()
    await h.push({ [CLIENT]: `# ${n}\n${h.folder()[CLIENT]!.replace(/^#.*\n/gm, '')}` }, { told: false })
  }, async (n, before) => {
    expect(h.open()).toHaveLength(1)
    expect(h.folder(branch)[CLIENT]).toStartWith(`# ${n}\n`)
    expect(h.said(CLIENT, branch)).toBe(`Page ${n}`)
    expect(h.person.log(`main..${branch}`)).toEqual(['Company map: 1 entry'])
    expect(branches()).toEqual([branch])
    expect((await count()).pulls).toBe(before.pulls + 1)
  })

  atEachStep('it is merged', async (n) => {
    await h.approved('word/client', { description: `Merged ${n}` })
    await h.later()
    h.w.clock.now += 1_000
    await h.merge(h.open()[0]!.number)
    await h.approved('object/invoice', { description: `After ${n}` })
  }, async (n, before) => {
    expect(h.open()).toHaveLength(1)
    expect([h.said(CLIENT), h.said(CLIENT, branch), h.said(INVOICE, branch)]).toEqual([`Merged ${n}`, `Merged ${n}`, `After ${n}`])
    expect(h.person.log(`main..${branch}`)).toEqual(['Company map: 1 entry'])
    expect(branches()).toEqual([branch])
    expect(await count()).toEqual({ pulls: before.pulls + 1, read: before.read + 1, made: before.made + 1 })
  })
})

test('two programs at the same moment: one works, and the other one leaves it alone', async () => {
  await h.say(THING, 'For two', { told: false })
  await h.approved('word/client', { description: 'From two' })
  const before = await count()
  expect((await Promise.all([lookAtHome(h.env, h.A), lookAtHome(h.env, h.A), lookAtHome(h.env, h.A)])).sort()).toEqual(['in_step', 'nobody', 'nobody'])
  expect(await count()).toEqual({ pulls: before.pulls + 1, read: before.read + 1, made: before.made + 1 })
  await settle()
})

test('another program that comes while one is at work does not take it over, and what somebody asks for meanwhile is looked at next', async () => {
  const due = () => h.w.t.db.system('company_map.home_due', (tx) => homesDue(tx, { at: new Date(h.w.clock.now), mapSince: new Date(0), most: 10 }))
  for (const asks of [false, true]) {
    h.w.clock.now += 60_000
    const program = standingStill((name) => name === 'before getBranchHead')
    const outcome = lookAtHome(program.env, h.A)
    await program.reached
    expect([await lookAtHome(h.env, h.A), await due()]).toEqual(['nobody', []])
    // in the same thousandth of a second in which the look began
    if (asks) await h.inA((tx) => askForLook(tx, new Date(h.w.clock.now)))
    program.go()
    expect(await outcome).toBe('in_step')
    expect([asks, await due()]).toEqual([asks, asks ? [h.A] : []])
  }
  await h.later()
  expect(await due()).toEqual([])
})

describe('somebody leaves the repository while a program is about to change something there: it changes nothing any more', () => {
  const CHANGES = /^before (create|update|delete|open|close)/
  const ASKS = 'company_map_home.still_mine'
  const repository = () => ({ refs: h.person.git(['for-each-ref', '--format=%(refname) %(objectname)']), pulls: h.pulls() })

  /** Before each change at the host that `arrange` leads to. */
  async function leaveAtEachChange(arrange: (n: string) => Promise<void>): Promise<number> {
    for (let change = 0; ; change++) {
      await arrange(`${change} left`)
      h.w.clock.now += 180_000
      let seen = 0
      const program = standingStill((name) => name === `before ${ASKS}` && seen++ === change)
      const outcome = lookAtHome(program.env, h.A)
      if ((await Promise.race([program.reached, outcome.then(() => null)])) === null) {
        // it asked right before each of them
        const { steps } = program
        for (const [at, step] of steps.entries()) if (CHANGES.test(step)) expect([step, steps.slice(0, at).findLast((one) => one.startsWith('after company_map_home'))]).toEqual([step, `after ${ASKS}`])
        await settle()
        return change
      }
      const before = repository()
      expect((await h.w.call(h.admin, 'DELETE', h.home())).status).toBe(200)
      program.go()
      expect([change, await outcome]).toEqual([change, 'nobody'])
      expect(repository()).toEqual(before)
      expect((await h.ask()).home).toBeNull()
      // what is left of it there is for the people of the repository
      for (const { number } of h.open()) await h.close(number)
      await h.chosen()
      await settle()
    }
  }

  test('a new pull request', async () => {
    expect(await leaveAtEachChange(async (n) => { await h.approved('word/client', { description: `Page ${n}` }) })).toBeGreaterThanOrEqual(2)
  })
  test('more goes onto the one that is open', async () => {
    expect(await leaveAtEachChange(async (n) => {
      await h.approved('word/client', { description: `First ${n}` })
      await h.later()
      await h.approved('object/invoice', { description: `Second ${n}` })
    })).toBeGreaterThanOrEqual(2)
  })
  test('the one that is open is not wanted any more', async () => {
    const was = (await h.entry('word/client')).content.description as string
    expect(await leaveAtEachChange(async (n) => {
      await h.approved('word/client', { description: `Gone ${n}` })
      await h.later()
      await h.approved('word/client', { description: was })
    })).toBeGreaterThanOrEqual(2)
  })
})
