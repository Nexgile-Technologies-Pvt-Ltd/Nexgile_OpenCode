/**
 * The load installation itself (SHP-5), small: two real programs on one database, starts that come twice, a person who says yes, and one
 * program that is killed in the middle. It keeps the scenarios A1 to A3 alive between two load runs, which take long.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { tryRate } from './capacity.ts'
import { compare, wrong } from './compare.ts'
import { Approver, giveCases, untilQuiet } from './drive.ts'
import { Installation } from './installation.ts'
import { databaseBytes, finishedCases, gatewayCalls, gatewayTimes, toldCases } from './measure.ts'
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
})
