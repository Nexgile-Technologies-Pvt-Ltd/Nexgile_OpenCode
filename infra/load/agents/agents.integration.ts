/**
 * The load installation itself (SHP-5), small: two real programs on one database, starts that come twice, a person who says yes, and one
 * program that is killed in the middle. It keeps the scenarios A1 to A3 alive between two load runs, which take long.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { madeUpVault } from '@nexgile/agent-runtime/testing'
import { tryRate } from './capacity.ts'
import { compare, wrong } from './compare.ts'
import { startCustomers } from './customers.ts'
import { Approver, giveCases, untilQuiet } from './drive.ts'
import { Door } from './faults/door.ts'
import { Installation, ownDatabase, until } from './installation.ts'
import { databaseBytes, finishedCases, gatewayCalls, gatewayTimes, openRuns, toldCases } from './measure.ts'
import { compared, speedBetween } from './scenario.ts'

const MINUTE = 60_000
let installation: Installation | null = null
afterAll(() => installation?.close(), MINUTE)

describe('the load installation', () => {
  it('two programs share the cases, and each payment is booked once', async () => {
    installation = await Installation.open({ programs: 2, company: { ledgerMs: 5, modelMs: 20 } })
    const from = new Date()
    const approver = new Approver(installation, 0)
    const given = await giveCases(installation, { ratePerSecond: 20, count: 60, workflow: 'waits' })
    expect(given.accepted.size).toBe(60)
    expect(given.tally.get('was there already')).toBe(3)
    expect(await untilQuiet(installation, MINUTE)).toBe(0)
    await approver.stop()
    expect(approver.tally.notes()).toEqual(['yes: 60'])

    const books = await installation.books()
    const result = compare(given.accepted, await toldCases(installation.owner), books.booked)
    expect(result).toMatchObject({ cases: 60, right: 60, examples: [] })
    expect(books.repeated).toBe(0)

    const now = new Date(Date.now() + 1)
    // each of them waited for a person, so none of them says how fast the gateway is
    expect(gatewayTimes(await gatewayCalls(installation.owner, 'waits', from, now), books.worked)).toEqual({ read: [], action: [] })
    expect(await finishedCases(installation.owner, 'waits', from, now)).toEqual({ count: 60, seconds: [] })
    // and another workflow has its own numbers
    expect((await finishedCases(installation.owner, 'refund', from, now)).count).toBe(0)
    expect(await databaseBytes(installation.owner)).toBeGreaterThan(1_000_000)
  }, 2 * MINUTE)

  it('whole cases of 8 steps: the time of the gateway is told, and the search for the highest rate takes a step', async () => {
    const all = installation!
    const from = new Date()
    const approver = new Approver(all, 0)
    const step = await tryRate(all, 5, 6, 'r-')
    await approver.stop()
    expect(step).toMatchObject({ ratePerSecond: 5, notTaken: 0 })
    expect(step.gatewayP95Ms).toBeGreaterThan(0)
    const { reads, actions, caseSeconds } = await speedBetween(all, from, new Date())
    expect(reads.p50!).toBeGreaterThan(0)
    // an action has more checks than a read
    expect(actions.p50!).toBeGreaterThan(reads.p50!)
    // three calls of a model with 20 ms each are in it
    expect(caseSeconds.p50!).toBeGreaterThan(0.06)
    const { result, repeated } = await compared(all, null)
    expect(result).toMatchObject({ cases: 90, right: 90, examples: [] })
    expect(repeated).toBe(0)
  }, 2 * MINUTE)

  it('a program that is killed in the middle loses nothing: the other one ends its cases', async () => {
    const all = installation!
    await all.set({ ledgerMs: 300 })
    const approver = new Approver(all, 0)
    const giving = giveCases(all, { ratePerSecond: 20, count: 60, run: 'k-', workflow: 'waits' })
    await Bun.sleep(1_500)
    await all.kill(0)
    const given = await giving
    expect(given.accepted.size).toBe(60)
    expect(await untilQuiet(all, 3 * MINUTE)).toBe(0)
    await approver.stop()

    const { booked } = await all.books()
    const mine = Object.fromEntries(Object.entries(booked).filter(([invoiceId]) => invoiceId.startsWith('inv-k-')))
    const result = compare(given.accepted, await toldCases(all.owner), mine)
    expect(wrong(result)).toBe(0)
    expect(result).toMatchObject({ cases: 60, right: 60 })
  }, 5 * MINUTE)

  it('the database is away for 25 seconds while refunds are at the finance system, and then connection after connection breaks: each case ends as it would have', async () => {
    await installation?.close()
    const door = await Door.before(ownDatabase())
    try {
      // slow enough that calls are out when the database goes, and that their answers come while it is away
      const all = (installation = await Installation.open({ programs: 2, company: { ledgerMs: 1_500, modelMs: 20 }, databaseAt: door.address }))
      const given = await giveCases(all, { ratePerSecond: 20, count: 36, run: 'd-', workflow: 'waits' })
      expect(given.accepted.size).toBe(36)
      const approver = new Approver(all, 0)
      await until('refunds at the finance system', async () => Object.keys((await all.books()).booked).length >= 3)
      await door.shutFor(25_000)
      await until('the rest is on its way', async () => Object.keys((await all.books()).booked).length >= 20)
      for (let i = 0; i < 60; i++) {
        await all.owner`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() order by random() limit 1`
        await Bun.sleep(50)
      }
      expect(await untilQuiet(all, 2 * MINUTE)).toBe(0)
      await approver.stop()
      const { booked, repeated } = await all.books()
      expect(compare(given.accepted, await toldCases(all.owner), booked)).toMatchObject({ cases: 36, right: 36, examples: [] })
      expect(repeated).toBe(0)
    } finally {
      await installation?.close()
      installation = null
      await door.close()
    }
  }, 5 * MINUTE)

  it('the key service is away for 40 seconds, then the object store, and one program dies meanwhile: each case waits and ends as it would have', async () => {
    await installation?.close()
    const vault = await madeUpVault().service.open()
    vault.fault = { status: 503 }
    try {
      const all = (installation = await Installation.open({ programs: 2, company: { ledgerMs: 300, modelMs: 20 }, vault: vault.url }))
      const paid = async () => Object.keys((await all.books()).booked).length
      const waitsForIt = async () => (await all.owner<Array<{ n: number }>>`select count(*)::int as n from agent_engine.steps where away > 0 and not done`)[0]!.n
      // some of the refunds are large
      const approver = new Approver(all, 0)
      const given = await giveCases(all, { ratePerSecond: 20, count: 40, run: 'k-' })
      expect(given.accepted.size).toBe(40)
      await until('all cases wait for the key service', async () => (await waitsForIt()) === 40)
      // longer than a step tries again for any other reason
      await Bun.sleep(38_000)
      expect([await paid(), await openRuns(all.owner)]).toEqual([0, 40])
      vault.fault = 'none'
      await until('the first payments', async () => (await paid()) >= 3)

      const comeBack = all.objectsGo()
      try {
        await Bun.sleep(20_000)
        await all.kill(0)
        await Bun.sleep(20_000)
      } finally {
        comeBack()
      }
      expect(await untilQuiet(all, 2 * MINUTE)).toBe(0)
      await approver.stop()
      const { booked, repeated } = await all.books()
      expect(compare(given.accepted, await toldCases(all.owner), booked)).toMatchObject({ cases: 40, right: 40, examples: [] })
      expect(repeated).toBe(0)
    } finally {
      await installation?.close()
      installation = null
      await vault.close()
    }
  }, 5 * MINUTE)

  it('a program of a customer asks for refunds over gRPC, and hears of each that it is paid, also when the program that it talks with is killed', async () => {
    await installation?.close()
    const settings = (text: string, { grpcPort }: { grpcPort: number }): string => `${text.replace('    name: Finance\n', '$&    features: [programs]\n')}grpc: { listen: "127.0.0.1:${grpcPort}", tls: in_front }\n`
    const all = (installation = await Installation.open({ programs: 2, company: { ledgerMs: 5, modelMs: 20 }, settings }))
    const approver = new Approver(all, 0)
    const customers = await startCustomers(all, { languages: ['grpc'], everyMs: 50, log: () => {} })
    const taken = async (least: number): Promise<unknown> => until(`${least} refunds`, async () => Object.keys((await all.books()).booked).length >= least)
    try {
      await taken(3)
      await all.kill(0)
      await taken(10)
      const served = await customers.stop()
      expect(served.taken.size).toBeGreaterThanOrEqual(10)
      expect([...served.paid]).toEqual([...served.taken])
      const { booked, repeated } = await all.books()
      expect([...new Set(Object.values(booked)), repeated]).toEqual([1, 0])
    } finally {
      await customers.close()
      await approver.stop()
    }
  }, 5 * MINUTE)

  // upgrade.test.ts in infra/agent-runtime does the same with images and more cases
  it('the database comes back from a backup: what was paid since is not paid again, and the rest waits for an operator', async () => {
    await installation?.close()
    const all = (installation = await Installation.open({ programs: 2, company: { ledgerMs: 5, modelMs: 20 } }))
    const waiting = () => all.owner<Array<{ id: string }>>`select id from approvals where state = 'open' order by created_at`
    const sayYes = async (count: number): Promise<void> => {
      for (const { id } of (await waiting()).slice(0, count)) expect(await all.call('lead', 'POST', `/approvals/${id}/decide`, { answer: 'yes' })).toMatchObject({ status: 200 })
    }
    const paid = async (): Promise<number> => Object.keys((await all.books()).booked).length
    const given = await giveCases(all, { ratePerSecond: 20, count: 6, run: 'b-', workflow: 'waits' })
    await until('6 approvals', async () => (await waiting()).length === 6)
    const copy = all.backUp()
    await all.nextMark()
    await sayYes(4)
    await until('4 payments', async () => (await paid()) === 4)
    let looked: ReturnType<Installation['command']> | undefined
    await all.bringBack(copy, () => {
      // as the guide says: first the tables and the rights of the login, and then the look
      expect(all.command(['migrate'])).toMatchObject({ status: 0 })
      looked = all.command(['recovery', 'check'])
    })
    expect(looked).toMatchObject({ status: 0 })

    await sayYes(6)
    const held = () => all.owner<Array<{ saw: string }>>`select saw from recovery_questions`
    await until('what waits for an operator', async () => (await held()).length === 2 && (await openRuns(all.owner)) === 2)
    expect(await held()).toEqual([{ saw: 'not_there' }, { saw: 'not_there' }] as never)
    expect(await all.books()).toMatchObject({ repeated: 0 })
    expect(await paid()).toBe(4)

    await until('the look whether the other Runtime still works', async () => (await all.call('operator', 'POST', '/recovery/open', { reason: 'Compared with the list of payments.' })).status === 200)
    // the runs hear it at once, and not in the next round
    await until('the end', async () => (await openRuns(all.owner)) === 0, 5_000)
    const { booked, repeated } = await all.books()
    expect(compare(given.accepted, await toldCases(all.owner), booked)).toMatchObject({ cases: 6, right: 6, examples: [] })
    expect(repeated).toBe(0)
  }, 3 * MINUTE)
})
