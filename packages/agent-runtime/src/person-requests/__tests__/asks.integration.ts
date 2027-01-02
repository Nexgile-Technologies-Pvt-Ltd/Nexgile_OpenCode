/**
 * "And please delete everything that you have about me", below a question about a parcel: what is found stands before a person at once, one letter once, and
 * who wrote it lies encrypted (#2215, docs/agents/requests-of-people.md), on PostgreSQL.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createSealer } from '../../content-checks/seal.ts'
import type { RunScope } from '../../contracts/index.ts'
import { deletePersonalData } from '../../record/index.ts'
import { KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { deleteOldPersonAsks, listTroubles } from '../../store/index.ts'
import { AskDesk, LetterAsks, type LetterAsksOptions, RequestRefused } from '../index.ts'
import type { Letter } from '../letters.ts'
import { AREA, DAY, PETRA, type RequestsWorld, requestsWorld } from './world.ts'

let x: RequestsWorld
let desk: AskDesk
/** The clock goes on while a test works, and the days of its letters stand. */
let now: number
beforeEach(async () => {
  x = await requestsWorld()
  now = x.w.clock.now().getTime()
  desk = new AskDesk(options())
})
afterEach(() => x?.drop())

const options = (more: Partial<LetterAsksOptions> = {}): LetterAsksOptions => ({ store: x.w.t.store, clock: x.w.clock, keys: KEYS, isOn: () => true, timeZoneOf: () => 'Europe/Berlin', countsTests: false, ...more })
const DELETE = 'Please delete all my data.'
const COPY = 'Please send me a copy of all the data that you have about me.'
const letter = (text: string, daysAgo = 0, more: Partial<Letter> = {}): Letter => ({
  text: `Where is my parcel?\n\n${text}\n\nRosa`, at: dayAgo(daysAgo), by: 'email', sender: 'rosa@beispiel.test', name: 'Rosa Beispiel', contact: 'rosa@beispiel.test', ...more,
})
const came = async (scope: RunScope, letters: readonly Letter[], more: Partial<LetterAsksOptions> = {}) => {
  const asks = new LetterAsks(options(more))
  return asks.keep(scope, asks.find(AREA, () => letters))
}
const all = async (state: 'open' | 'none' | 'noted' = 'open') => (await desk.list(AREA, { state, after: null, limit: 50 })).asks
const dayAgo = (days: number) => new Date(now - days * DAY)
const threeDaysLater = () => {
  x.w.later(3 * DAY)
  now = x.w.clock.now().getTime()
}
const troubles = async () => (await x.w.t.store.inArea(AREA, (tx) => listTroubles(tx, {}))).filter(({ code }) => code === 'request.may_have_come')
const note = (ask: string, more: object = {}) => x.add({ ask, came: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(x.w.clock.now()), ...more })
const inWork = (runId: string, input?: unknown) => new LetterAsks(options()).inWork({ areaId: AREA, runId }, input as never)

describe('what is found', () => {
  test('the sentence, who wrote it, the day on which the letter came, and the day by which the law wants an answer', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect(await came(scope, [letter(DELETE, 3)])).toEqual(['delete'])
    const [one, ...more] = await all()
    expect(more).toEqual([])
    expect(one).toMatchObject({ what: 'delete', by: 'email', caseId: scope.caseId, runId: scope.runId, said: { sentence: DELETE, name: 'Rosa Beispiel', contact: 'rosa@beispiel.test' }, state: 'open', isLate: false, request: null, decidedBy: null })
    expect(one!.cameAt).toEqual(dayAgo(3))
    expect(one!.due! > one!.came).toBe(true)
    expect(await troubles()).toHaveLength(1)
    // no word of it in the database, and none of who wrote it
    const rows = JSON.stringify(await x.w.sql`select * from person_asks`)
    for (const word of ['Rosa', 'rosa', 'delete all my', Buffer.from('rosa').toString('hex')]) expect(rows).not.toContain(word)
    expect(JSON.stringify(await x.w.sql`select message, about from troubles`)).not.toMatch(/rosa|delete all/iu)
  })

  test('a letter without such a sentence writes nothing, and neither does an area without the page', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect(await came(scope, [letter('Please delete item 3 from my order.')])).toEqual([])
    expect(await came(scope, [letter(DELETE)], { isOn: () => false })).toEqual([])
    expect([await all(), await troubles()]).toEqual([[], []])
  })

  test('what was answered long ago is not looked at, and a clock that goes fast gives no day of tomorrow', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect(await came(scope, [letter(DELETE, 93)])).toEqual([])
    expect(await came(scope, [letter(DELETE, -2)])).toEqual(['delete'])
    const { cameAt } = (await all())[0]!
    expect(cameAt >= dayAgo(0) && cameAt <= x.w.clock.now()).toBe(true)
  })

  test('of a test nobody has to hear, but in a Runtime for development every run is one', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    await x.w.sql`update runs set is_test = true where id = ${scope.runId}`
    expect(await came(scope, [letter(DELETE)])).toEqual([])
    expect(await came(scope, [letter(DELETE)], { countsTests: true })).toEqual(['delete'])
  })
})

describe('one letter is one', () => {
  test('read again, in another case, at the same moment, or with a reminder behind it', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }, true), await x.addCase({ text: 'b' }, true)]
    const [first, reminder] = [letter(DELETE, 5), letter(`I have asked you already: ${DELETE}`, 1)]
    expect(await Promise.all([came(a, [first]), came(b, [first]), came(a, [first]), came(b, [first, reminder])])).toEqual([['delete'], ['delete'], ['delete'], ['delete']])
    expect(await came(b, [reminder, first])).toEqual(['delete'])
    expect((await all()).map(({ cameAt }) => cameAt)).toEqual([dayAgo(5)])
  })

  test('an older letter that turns up later moves the day back', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }, true), await x.addCase({ text: 'b' }, true)]
    await came(a, [letter(DELETE, 1)])
    await came(b, [letter('Delete all my personal data.', 20)])
    expect((await all()).map(({ cameAt, runId, said }) => [cameAt, runId, said?.sentence])).toEqual([[dayAgo(20), b.runId, 'Delete all my personal data.']])
  })

  test('two people, or two things, are two', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    expect((await came(scope, [letter(`${DELETE} ${COPY}`, 2), letter(DELETE, 1, { sender: 'bo@beispiel.test' })])).toSorted()).toEqual(['copy', 'delete'])
    expect((await all()).map(({ what, cameAt }) => `${cameAt.toISOString()} ${what}`).toSorted()).toEqual([`${dayAgo(2).toISOString()} copy`, `${dayAgo(2).toISOString()} delete`, `${dayAgo(1).toISOString()} delete`])
  })

  test('the letter with which a case began is read there once more, and now its sender is known', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(DELETE, 0, { sender: null, name: null, contact: null, at: null })])
    await came(scope, [letter(DELETE, 1)])
    expect((await all()).map(({ said, cameAt }) => [said?.name, cameAt])).toEqual([['Rosa Beispiel', dayAgo(1)]])
    // the other way round, and a moment later
    const other = await x.addCase({ text: 'b' }, true)
    const without = { sender: null, name: null, contact: null }
    await came(other, [letter(COPY, 2, without)])
    await came(other, [letter(COPY, 1)])
    await came(other, [letter(COPY, 1, without)])
    expect((await all()).filter(({ what }) => what === 'copy').map(({ said, cameAt }) => [said?.name, cameAt])).toEqual([['Rosa Beispiel', dayAgo(2)]])
  })

  test('with a new key of the Runtime it is still the same one', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(DELETE, 1)])
    const keys = { current: 'new', keys: new Map([...KEYS.keys, ['new', new Uint8Array(32).fill(9)]]) }
    expect(createSealer(keys).digests('x', [])[0]).not.toBe(createSealer(KEYS).digests('x', [])[0])
    await came(scope, [letter(DELETE, 1)], { keys })
    expect(await all()).toHaveLength(1)
  })
})

describe('a person says what it is', () => {
  test('none: nobody hears of it again, and it can be taken back', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(DELETE, 2)])
    const { id } = (await all())[0]!
    expect([await desk.decide(AREA, id, 'none', PETRA), await desk.decide(AREA, id, 'none', PETRA)]).toEqual(['done', 'same'])
    expect([await all(), await troubles(), await inWork(scope.runId)]).toEqual([[], [], []])
    expect((await all('none'))[0]).toMatchObject({ id, due: null, decidedBy: 'petra' })
    // the same letter once more, and an older one
    expect([await came(scope, [letter(DELETE, 2)]), await came(scope, [letter(DELETE, 3)])]).toEqual([[], []])
    expect(await all()).toEqual([])
    expect(await desk.decide(AREA, id, 'open', PETRA)).toBe('done')
    expect((await all()).map((one) => one.id)).toEqual([id])
    const events = (await x.events()).filter(({ type }) => type.startsWith('request.'))
    expect(events.map(({ type, actor }) => [type, actor])).toEqual([['request.none', 'petra'], ['request.none_taken_back', 'petra']])
    expect(JSON.stringify(events)).not.toMatch(/rosa|please/iu)
    expect(await desk.decide(AREA, crypto.randomUUID(), 'none', PETRA)).toBe('not_there')
  })

  test('a newer letter of the same person after that is a new one', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(DELETE, 9)])
    await desk.decide(AREA, (await all())[0]!.id, 'none', PETRA)
    await came(scope, [letter(DELETE, 1)])
    expect((await all()).map(({ cameAt }) => cameAt)).toEqual([dayAgo(1)])
    // the older one does not move the day of the new one
    await came(scope, [letter(DELETE, 9)])
    expect((await all()).map(({ cameAt }) => cameAt)).toEqual([dayAgo(1)])
  })

  test('noted: it is a request with a number, once, and the same form twice is no second one', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(DELETE)])
    const { id } = (await all())[0]!
    const key = crypto.randomUUID()
    const number = await note(id, { key })
    expect(await note(id, { key })).toBe(number)
    expect([await all(), await troubles()]).toEqual([[], []])
    expect((await all('noted'))[0]).toMatchObject({ id, request: number, decidedBy: 'petra' })
    expect(await desk.decide(AREA, id, 'none', PETRA)).toBe('noted')
    const late = await note(id).then(() => null, (err: unknown) => err)
    expect(late instanceof RequestRefused && late.code).toBe('ask_over')
    expect((await x.events()).filter(({ type }) => type === 'request.received')).toHaveLength(1)
    // while it is open, a letter that reminds of it is no new one, and the agent hears that people have it
    threeDaysLater()
    const later = await x.addCase({ text: 'b' }, true)
    expect(await came(later, [letter(DELETE)])).toEqual(['delete'])
    expect(await all()).toEqual([])
    await x.desk.answer(AREA, number, { version: await x.version(number), answer: 'refused', why: 'not_proven', words: null }, PETRA)
    threeDaysLater()
    expect(await came(later, [letter(DELETE)])).toEqual(['delete'])
    expect(await all()).toHaveLength(1)
  })
})

describe('the agent', () => {
  test('hears what people have before them, in the work in which it stands, and in no other', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }, true), await x.addCase({ text: 'b' }, true)]
    await came(a, [letter(DELETE)])
    expect([await inWork(a.runId), await inWork(b.runId)]).toEqual([['delete'], []])
    expect([await inWork(a.runId, { mail: { text: DELETE } }), await inWork(a.runId, { mail: { text: 'Where is it?', older: DELETE } }), await inWork(a.runId, { wish: COPY })]).toEqual([['delete'], [], []])
    // a run that a step of it began, and one that repeats it
    await x.w.sql`update runs set parent_run_id = ${a.runId}, parent_step = 's' where id = ${b.runId}`
    expect(await inWork(b.runId)).toEqual(['delete'])
    // and one that was given a letter that reminds of it
    const c = await x.addCase({ text: 'c' }, true)
    await came(c, [letter(`As I said: ${DELETE}`)])
    expect([await inWork(c.runId), (await all()).map(({ runId }) => runId)]).toEqual([['delete'], [a.runId]])
  })
})

describe('what goes', () => {
  test('with the data of its case the sentence and the sender, and not that somebody has to look', async () => {
    const scope = await x.addCase({ text: 'a' })
    await came(scope, [letter(DELETE)])
    await deletePersonalData({ store: x.w.t.store, clock: x.w.clock, keys: KEYS }, AREA, scope.caseId, { actor: PETRA, reason: 'asked for it' })
    expect(await all()).toMatchObject([{ said: null, what: 'delete', state: 'open' }])
    // nobody can write into it any more
    expect(await came(scope, [letter(COPY)])).toEqual([])
  })

  test('after its time each that somebody has decided about, and none that waits with its words', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(DELETE), letter(COPY)])
    const gone = (await all()).find(({ what }) => what === 'copy')!
    await desk.decide(AREA, gone.id, 'none', PETRA)
    const old = (days: number) => x.w.t.store.inArea(AREA, (tx) => deleteOldPersonAsks(tx, { decided: dayAgo(days), gone: dayAgo(days) }))
    expect([await old(1), await old(-1)]).toEqual([0, 1])
    expect((await all()).map(({ what }) => what)).toEqual(['delete'])
  })

  test('a page at a time, the oldest letter in front', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, Array.from({ length: 7 }, (_, n) => letter(DELETE, n, { sender: `p${n}@beispiel.test` })))
    const seen: number[] = []
    for (let after: { at: Date; id: string } | null = null; ; ) {
      const { asks, open } = await desk.list(AREA, { state: 'open', after, limit: 3 })
      expect(open).toBe(7)
      const page = asks.slice(0, 3)
      seen.push(...page.map(({ cameAt }) => cameAt.getTime()))
      if (asks.length <= 3) break
      after = { at: page.at(-1)!.cameAt, id: page.at(-1)!.id }
    }
    expect(seen).toEqual([6, 5, 4, 3, 2, 1, 0].map((n) => dayAgo(n).getTime()))
  })
})
