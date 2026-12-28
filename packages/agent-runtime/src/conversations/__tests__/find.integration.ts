/** What a person sees of the agents before they begin, and how they find a conversation again (CHT-4). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { ModelRequest } from '../../contracts/index.ts'
import { DAY_MS, MIA, TalkWorld, TOM } from './world.ts'

setDefaultTimeout(60_000)

let t: TalkWorld
beforeAll(async () => {
  t = await TalkWorld.open()
  await t.activate()
})
afterAll(() => t?.drop())
beforeEach(() => {
  t.policy = DEFAULT_CONTENT_POLICY
  t.recordDays = null
  t.says((request: ModelRequest) => `You wrote: ${(request.messages.at(-1) as { text: string }).text.split('\n')[0]}`)
})
afterEach(() => expect(t.w.warnings).toEqual([]))

const find = async (search: string, more: Parameters<TalkWorld['talks']['find']>[3] = {}, person = MIA, forMs?: number) => {
  const { found, next } = await t.talks.find('finance', person.id, search, more, forMs)
  return { found: found.map(({ id, title, excerpt }) => ({ id, title, excerpt })), next }
}

test('an agent shows the questions of its file and how long its conversations are kept, to whoever may talk with it', async () => {
  const [agent, ...others] = await t.talks.agents('finance', MIA)
  expect(others).toEqual([])
  expect(agent).toMatchObject({ package: 'refunds', agent: 'refunds', title: 'Refunds', keepMs: 30 * DAY_MS, examples: ['Has the invoice inv-1001 been paid?', 'A customer sends something back. What are the rules?', 'Please refund 24.80 EUR for the invoice inv-1001.'] })
  expect(await t.talks.agents('finance', { id: 'sam', roles: ['approver'] })).toEqual([])
  // the area keeps nothing for longer than its record
  t.recordDays = 7
  expect((await t.talks.agents('finance', MIA))[0]!.keepMs).toBe(7 * DAY_MS)
})

describe('a word that somebody looks for', () => {
  const said = async (text: string, more: Parameters<TalkWorld['begin']>[1] = {}): Promise<string> => {
    const taken = await t.begin(text, more)
    await t.answer(taken, more.person)
    return taken.conversation
  }

  test('is found in the title, in what was said, in an answer and in the name of a file, and only in conversations of their own', async () => {
    const chairs = await said('Four office chairs never came')
    const desks = await said('Something about desks')
    await t.answer(await t.send(desks, 'The customer is Frau Müller, and she waits since the marzipan arrived'))
    await said('Four office chairs of somebody else, with marzipan', { person: TOM })
    const file = await t.handIn('Dear Sirs', { name: 'letter-104.txt' })
    const letter = await said('Look at this', { files: [file.id] })

    expect((await find('chairs')).found).toEqual([{ id: chairs, title: 'Four office chairs never came', excerpt: null }])
    expect((await find('MULLER marzipan')).found).toEqual([{ id: desks, title: 'Something about desks', excerpt: expect.stringMatching(/Frau Müller, and she waits/) }])
    // in what the agent said
    expect((await find('wrote chairs')).found).toEqual([{ id: chairs, title: expect.any(String), excerpt: expect.stringMatching(/^You wrote: Four office/) }])
    expect((await find('letter-104')).found).toEqual([{ id: letter, title: 'Look at this', excerpt: 'letter-104.txt' }])
    expect(await find('pineapple')).toEqual({ found: [], next: null })
    expect((await find('marzipan', {}, TOM)).found).toHaveLength(1)
    // the newer one of somebody else takes no place on the page
    expect((await find('marzipan', { limit: 1 })).found.map(({ id }) => id)).toEqual([desks])
    // a title that the person gave counts at once, and the one of before does not
    await t.talks.rename('finance', MIA.id, chairs, 'Lost furniture')
    expect((await find('furniture')).found).toEqual([{ id: chairs, title: 'Lost furniture', excerpt: null }])
    expect((await find('furniture', { package: 'refunds', agent: 'refunds' })).found).toHaveLength(1)
    expect((await find('furniture', { package: 'refunds', agent: 'other' })).found).toEqual([])
    // and nothing is found any more in one that was deleted
    await t.talks.remove('finance', MIA.id, chairs)
    expect((await find('furniture')).found).toEqual([])
  })

  test('that the area hides is found as the person reads it, and lies nowhere', async () => {
    const CARD = '4111111111111111'
    t.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, card: 'hide' } } }
    const card = await said('About a payment')
    await t.answer(await t.send(card, `It was the card ${CARD}`))
    expect((await find(CARD)).found).toEqual([{ id: card, title: 'About a payment', excerpt: expect.stringContaining(CARD) }])
  })

  test('is looked for page by page, and after some time the person gets what is there with the place to go on', async () => {
    const pages: string[] = []
    for (const n of [1, 2, 3, 4, 5]) pages.push(await said(`${n % 2 === 0 ? 'Peanut' : 'Walnut'} number ${n}`))
    const [one, , three, , five] = pages
    const first = await find('walnut', { limit: 2 })
    expect(first.found.map(({ id }) => id)).toEqual([five!, three!])
    expect(first.next).not.toBeNull()
    const second = await find('walnut', { limit: 2, before: first.next! })
    expect(second).toEqual({ found: [{ id: one!, title: 'Walnut number 1', excerpt: null }], next: null })

    // more than are read at once: without any time, each answer has looked at some more of them
    for (let n = 0; n < 6; n++) await Promise.all(Array.from({ length: 5 }, (_, at) => said(`Hazelnut ${n}${at}`)))
    const looked: number[] = []
    for (let next: typeof first.next | undefined; next !== null; ) {
      const page = await find('walnut', { limit: 3, before: next }, MIA, 0)
      looked.push(page.found.length)
      next = page.next
    }
    // those of the tests before lie behind them
    expect(looked).toEqual([0, 3, 0].slice(0, looked.length))
    expect(looked.length).toBeGreaterThan(1)
    expect((await find('walnut', { limit: 3 })).found).toHaveLength(3)
  })
})
