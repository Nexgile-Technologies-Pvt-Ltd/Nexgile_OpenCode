/**
 * The database comes back from a copy while agents work on computers of their own (SBX-4, FIN-5). The browsers are outside of it and went on, and the
 * portal of the supplier knows what was ordered since. Nothing is ordered twice, and no agent reads the answer to something else.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ACCOUNT, PORTAL } from '../../../../infra/dev/fake-web/portal.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { FromACopy } from './from-a-copy.ts'
import { at, buyer, hasBrowser, orderIn, PortalDesk, portalIn, runsWith, uses } from './portal-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

describe.skipIf(!hasBrowser)('computers after the database came back from a copy', () => {
  let desk: PortalDesk
  let t: TestInstallation
  let program: Program
  let olga: TestCaller
  let paul: TestCaller
  const start = async (): Promise<Program> => (program = await t.start({ fetch: desk.world.fetch, env: t.env, computers: desk.computers, clock: copy.clock }))
  const copy = new FromACopy(() => ({ t, program }), start)
  const runs = runsWith(() => program, () => olga)

  beforeAll(async () => {
    desk = await PortalDesk.open()
    t = await createInstallation(desk.settings())
    t.env.PORTAL_PASSWORD = ACCOUNT.password
    await start()
    await portalIn(program)
    olga = await addPerson(program, 'Olga', { finance: ['operator'] })
    paul = await addPerson(program, 'Paul', { finance: ['purchasing'] })
  }, 60_000)
  afterAll(async () => {
    await t?.drop()
    await copy.drop()
    await desk?.stop()
  }, 60_000)

  const ordered = (pieces: number) => desk.portal.orders.filter(({ amount }) => amount === pieces).length
  const begins = (number: string, pieces: number) => runs.start({ number, order: { article: 'NW-1010', pieces } })
  const says = async (run: string, answer: 'yes' | 'no', reason: string | null = null): Promise<string> => {
    const { id } = await runs.approval(run, paul)
    expect(await runs.decide(id, paul, answer, reason)).toMatchObject({ outcome: 'taken' })
    return id
  }
  const answers = async (run: string, answer: 'do_it' | 'it_happened' | 'leave_it', where: string): Promise<any> => {
    const question = await runs.question(run, olga)
    expect((await call(program, olga, 'POST', `/api/v1/areas/finance/questions/${question.id}/answer`, { answer: { answer, where } })).body).toMatchObject({ outcome: 'taken' })
    return question
  }
  const acts = async (run: string): Promise<string[]> => (await runs.events(run, 'computer.acted')).map(({ act, on, end }) => [act, on, end].filter((one) => one !== null).join(' '))
  const questionsOf = async (run: string): Promise<number> => (await runs.events(run, 'question.asked')).length

  test('an order that was sent since the copy is not sent again, one that was not is sent once, and a browser that went on answers nobody', async () => {
    // after a no, this one looks at the prices once more
    const read: string[] = []
    let isBefore = true
    desk.world.script = async (heard) => {
      const [last, isC] = [heard.answers.at(-1) ?? '', orderIn(heard)?.pieces === 13]
      if (isC && last.includes('Look at the prices again')) return uses('open-page', { address: at('/prices?page=4') })
      if (isC && heard.answers.some((one) => one.includes('Look at the prices again'))) {
        read.push(/^Title: (.*)$/m.exec(last)?.[1] ?? last)
        return JSON.stringify({ prices: [] })
      }
      if (isC && heard.answers.filter((one) => one.includes('Your order has the number')).length === 1) return uses('look-again')
      // it is still at work when the database comes back, so its browser stays open
      while (isC && isBefore && heard.answers.some((one) => one.includes('Your order has the number'))) await Bun.sleep(20)
      return buyer(heard)
    }
    const [a, b, c] = [await begins('A-1', 11), await begins('B-2', 12), await begins('C-3', 13)]
    for (const run of [a, b, c]) await runs.approval(run, paul)
    const bringBack = await copy.backUp()

    // since the copy: two of the three are ordered, and one agent has looked at the page of its order after it
    for (const run of [a, c]) await says(run, 'yes')
    expect((await runs.ended(a)).state).toBe('done')
    await until('the agent has looked at its order', async () => (await acts(c)).at(-1) === 'look done')
    expect([ordered(11), ordered(12), ordered(13)]).toEqual([1, 0, 1])
    await bringBack()
    isBefore = false
    expect(t.lines.map(({ event }) => event)).toContain('database_came_back')
    await copy.signsIn(olga, paul)

    // all three wait for Paul as in the copy. His yes sends nothing: an operator looks first
    const [yes] = [await says(a, 'yes'), await says(b, 'yes')]
    const asked = await runs.question(a, olga)
    expect(asked).toMatchObject({ title: 'Was "Fetch prices from the portal: press "Order"" done before the restore?', text: expect.stringContaining(PORTAL), state: 'open' })
    await runs.question(b, olga)
    expect((await call(program, olga, 'GET', '/api/v1/areas/finance/recovery')).body).toMatchObject({ waiting: { unclear: 2, notThere: 0 } })
    expect([ordered(11), ordered(12)]).toEqual([1, 0])

    const { number } = desk.portal.orders.find(({ amount }) => amount === 11)!
    await answers(a, 'it_happened', `Your order has the number ${number}, as the list of the portal says.`)
    const first = await runs.ended(a)
    expect([first.state, first.output.order, ordered(11)]).toEqual(['done', number, 1])
    expect((await call(program, paul, 'GET', `/api/v1/areas/finance/approvals/${yes}`)).body).toMatchObject({ state: 'given', endedReason: expect.stringContaining('done before the database came back') })

    // another browser was begun with the page of the copy, and it shows the same as what Paul has said yes to
    await answers(b, 'do_it', 'There is no such order in the list of the portal.')
    const second = await runs.ended(b)
    expect([second.state, second.output.order, ordered(12)]).toEqual(['done', desk.portal.orders.find(({ amount }) => amount === 12)!.number, 1])
    expect([await questionsOf(b), (await acts(b)).filter((one) => one === 'press Order done').length]).toEqual([1, 1])

    // the browser of this run had done two acts more under the names that the next ones have now: the agent reads the page that it opens, and not those answers
    await says(c, 'no', 'Look at the prices again.')
    const third = await runs.ended(c)
    expect([third.state, read, ordered(13), await questionsOf(c)]).toEqual(['done', ['Prices, page 4 of 5'], 1, 0])
    expect(desk.outside).toBe(0)
  }, 240_000)

  test('what begins after the restore waits for an operator too, until the area is open, and then for nobody', async () => {
    const LEFT = 'an operator said that this is not to be done'
    desk.world.script = (heard) => (heard.answers.at(-1)?.includes(LEFT) ? JSON.stringify({ prices: [] }) : buyer(heard))
    const [d, e] = [await begins('D-4', 14), await begins('E-5', 15)]
    for (const run of [d, e]) await says(run, 'yes')
    for (const run of [d, e]) await runs.question(run, olga)
    // the word for one of them: it is not done at all
    await answers(e, 'leave_it', 'The supplier has it from a letter.')
    const left = await runs.ended(e)
    expect([left.state, left.output, ordered(15)]).toEqual(['done', expect.objectContaining({ prices: [] }), 0])

    await copy.opens(olga, 'finance')
    // nobody can look for it on the site, so the opened area alone does not send it
    await Bun.sleep(1_000)
    expect([ordered(14), (await runs.get(d)).state]).toEqual([0, 'waiting'])
    await answers(d, 'do_it', 'It is not in the list of the portal.')
    expect([(await runs.ended(d)).state, ordered(14)]).toEqual(['done', 1])
    expect((await acts(d)).filter((one) => one === 'press Order done')).toHaveLength(1)

    const fresh = await begins('F-6', 16)
    await says(fresh, 'yes')
    expect([(await runs.ended(fresh)).state, ordered(16), await questionsOf(fresh)]).toEqual(['done', 1, 0])
    await until('nothing waits any more', async () => (await call(program, olga, 'GET', '/api/v1/areas/finance/recovery')).body.waiting.unclear === 0)
  }, 240_000)
})
