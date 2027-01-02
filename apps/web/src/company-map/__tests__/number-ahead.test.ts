/** What can be asked of a number: two cards of one page ask once, and nobody gets what was before a change. */
import { describe, expect, test } from 'bun:test'
import { forgetNumberAhead, type NumbersClient, offerOf, readNumberAhead, watchesOf } from '../number-ahead'
import type { WatchClient } from '../watched/tasks'

function platform() {
  const calls: unknown[] = []
  const answers: Array<{ give(ids: string[]): void; fail(): void }> = []
  const client = { call: (_: string, input: unknown) => { calls.push(input); return new Promise((done, failed) => answers.push({ give: (ids) => done({ numbers: ids.map((id) => ({ id })), next: null, total: ids.length }), fail: () => failed(new Error('away')) })) } } as unknown as NumbersClient
  return { client, calls, answers }
}

describe('what can be asked of a number', () => {
  test('is asked once for everybody who wants it at the same moment, and anew later', async () => {
    const { client, calls, answers } = platform()
    const both = [offerOf(client, 'org', 'returns', 1), offerOf(client, 'org', 'returns', 1)]
    expect(calls).toEqual([{ params: { orgId: 'org' }, query: { id: 'returns' } }])
    answers[0]!.give(['returns'])
    expect((await Promise.all(both)).map((one) => one?.id)).toEqual(['returns', 'returns'])
    await Bun.sleep(5)
    const later = offerOf(client, 'org', 'returns', 1)
    expect(calls).toHaveLength(2)
    answers[1]!.give([])
    expect(await later).toBeNull()
  })
  test('another number, organisation, text or client has an answer of its own', () => {
    const { client, calls } = platform()
    for (const [org, id, revision] of [['org', 'returns', 1], ['org', 'returns', 2], ['org', 'sales', 1], ['other', 'returns', 1]] as const) void offerOf(client, org, id, revision)
    expect(calls).toHaveLength(4)
    const other = platform()
    void offerOf(other.client, 'org', 'returns', 1)
    expect(other.calls).toHaveLength(1)
  })
  test('one that failed is told to all who waited, and is asked again', async () => {
    const { client, calls, answers } = platform()
    const both = [offerOf(client, 'org', 'returns', 1), offerOf(client, 'org', 'returns', 1)]
    answers[0]!.fail()
    expect((await Promise.allSettled(both)).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
    await Bun.sleep(5)
    void offerOf(client, 'org', 'returns', 1)
    expect(calls).toHaveLength(2)
  })
  test('that was asked together with the entry is there for both cards, and not for whoever comes back later or after a change', async () => {
    const { client, calls, answers } = platform()
    readNumberAhead(client, undefined, 'org', 'returns', 1_000)
    answers[0]!.give(['returns'])
    await Bun.sleep(5)
    const both = [offerOf(client, 'org', 'returns', 7, 2_000), offerOf(client, 'org', 'returns', 7, 2_000)]
    expect((await Promise.all(both)).map((one) => one?.id)).toEqual(['returns', 'returns'])
    expect(calls).toHaveLength(1)
    // somebody changes it while the cards still have the answer of before
    void offerOf(client, 'org', 'returns', 8, 2_000)
    expect(calls).toHaveLength(2)
    readNumberAhead(client, undefined, 'org', 'sales', 1_000)
    void offerOf(client, 'org', 'sales', 1, 12_000)
    expect(calls).toHaveLength(4)
  })
  test('is asked ahead once, also when the address and then the page ask for it, and again after a while', () => {
    const { client, calls } = platform()
    readNumberAhead(client, undefined, 'org', 'returns', 1_000)
    readNumberAhead(client, undefined, 'org', 'returns', 10_999)
    expect(calls).toHaveLength(1)
    readNumberAhead(client, undefined, 'org', 'returns', 11_000)
    expect(calls).toHaveLength(2)
  })
  test('that was asked ahead is forgotten when something changes, and what a card has already stays with it', () => {
    const { client, calls } = platform()
    readNumberAhead(client, undefined, 'org', 'returns', 1_000)
    void offerOf(client, 'org', 'sales', 4, 1_000)
    forgetNumberAhead(client, client as unknown as WatchClient)
    void offerOf(client, 'org', 'sales', 4, 1_000)
    expect(calls).toHaveLength(2)
    void offerOf(client, 'org', 'returns', 1, 1_000)
    expect(calls).toHaveLength(3)
  })
  test('one that could not be asked ahead fails where it is wanted, and nowhere else', async () => {
    const { client, calls, answers } = platform()
    readNumberAhead(client, undefined, 'org', 'returns')
    answers[0]!.fail()
    await Bun.sleep(5)
    expect(await offerOf(client, 'org', 'returns', 1).catch((error: Error) => error.message)).toBe('away')
    await Bun.sleep(5)
    void offerOf(client, 'org', 'returns', 1)
    expect(calls).toHaveLength(2)
  })
})
test('who watches it comes with the entry too, and is asked anew when the card looks again', async () => {
  const { client: numbers } = platform()
  const asked: unknown[] = []
  const client = { call: async (route: string, input: unknown) => { asked.push([route, input]); return { watches: [{ id: `w${asked.length}` }], next: null, total: 1 } } } as unknown as WatchClient
  readNumberAhead(numbers, client, 'org', 'returns')
  const first = await watchesOf(client, 'org', 'returns', 3)
  expect([first.map(({ id }) => id), asked]).toEqual([['w1'], [['companyMapWatched.list', { params: { orgId: 'org' }, query: { numberId: 'returns' } }]]])
  await Bun.sleep(5)
  expect((await watchesOf(client, 'org', 'returns', 3)).map(({ id }) => id)).toEqual(['w2'])
})
