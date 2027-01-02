/**
 * "My husband died on 3 December", below a question about an invoice: it stands before a person at once, with the numbers by which the company may know him, and
 * one press ends every letter of an agent to him (#2215, docs/agents/somebody-has-died.md), on PostgreSQL.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { RunScope } from '../../contracts/index.ts'
import { deletePersonalData } from '../../record/index.ts'
import { KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { SaidNoDesk, SaidNoRefused } from '../../said-no/index.ts'
import { deleteOldPersonAsks, listTroubles } from '../../store/index.ts'
import { AskDesk, LetterAsks, type LetterAsksOptions, RequestRefused } from '../index.ts'
import type { Letter } from '../letters.ts'
import { AREA, DAY, PETRA, type RequestsWorld, requestsWorld } from './world.ts'

let x: RequestsWorld
let desk: AskDesk
let list: SaidNoDesk
let now: number
beforeEach(async () => {
  x = await requestsWorld()
  now = x.w.clock.now().getTime()
  desk = new AskDesk(options())
  list = new SaidNoDesk({ store: x.w.t.store, clock: x.w.clock, keys: KEYS })
})
afterEach(() => x?.drop())

const options = (more: Partial<LetterAsksOptions> = {}): LetterAsksOptions => ({ store: x.w.t.store, clock: x.w.clock, keys: KEYS, isOn: () => true, timeZoneOf: () => 'Europe/Berlin', countsTests: false, ...more })
const DIED = 'My husband died on 3 December.'
const letter = (text = DIED, daysAgo = 0, more: Partial<Letter> = {}): Letter => ({
  text: `Dear team,\n\n${text} His customer number was 88 1234-7. You still write to karl@weber.test.\n\nAnna Weber, +49 170 1234567`, at: new Date(now - daysAgo * DAY), by: 'email', sender: 'anna@weber.test', name: 'Anna Weber', contact: 'anna@weber.test', ...more,
})
const came = async (scope: RunScope, letters: readonly Letter[], how: Parameters<LetterAsks['find']>[2] = {}, more: Partial<LetterAsksOptions> = {}) => {
  const asks = new LetterAsks(options(more))
  return asks.keep(scope, asks.find(AREA, () => letters, how))
}
const all = async (state: 'open' | 'none' | 'noted' = 'open') => (await desk.list(AREA, { state, after: null, limit: 50 })).asks
const troubles = async () => (await x.w.t.store.inArea(AREA, (tx) => listTroubles(tx, {}))).map(({ code }) => code).filter((code) => code.startsWith('request.')).toSorted()
const actor = PETRA
const dead = (ask: string | null, is = '88 1234-7', more: Partial<Parameters<SaidNoDesk['add']>[1]> = {}) => list.add(AREA, { what: 'died', request: null, ask, marks: [{ kind: 'number', is }], ...more }, actor)
const inWork = (runId: string, input?: unknown) => new LetterAsks(options()).inWork({ areaId: AREA, runId }, input as never)

describe('what is found', () => {
  test('the sentence, and by what the company may know whoever has died', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect(await came(scope, [letter(DIED, 3)])).toEqual(['died'])
    const [one, ...more] = await all()
    expect(more).toEqual([])
    expect(one).toMatchObject({
      what: 'died', by: 'email', caseId: scope.caseId, runId: scope.runId, state: 'open', due: null, isLate: false, request: null, saidNo: null,
      said: {
        sentence: DIED, name: 'Anna Weber', contact: 'anna@weber.test',
        marks: [{ kind: 'number', is: '88 1234-7', isWriter: false }, { kind: 'email', is: 'karl@weber.test', isWriter: false }, { kind: 'phone', is: '+49 170 1234567', isWriter: false }, { kind: 'email', is: 'anna@weber.test', isWriter: true }],
      },
    })
    expect(await troubles()).toEqual(['request.somebody_died'])
    // no word of it in the database, and nobody's name
    const rows = JSON.stringify(await x.w.sql`select * from person_asks`)
    for (const word of ['Anna', 'weber', 'husband', '1234', Buffer.from('weber').toString('hex')]) expect(rows).not.toContain(word)
    expect(JSON.stringify(await x.w.sql`select message, about from troubles`)).not.toMatch(/weber|husband/iu)
  })

  test('with a request in the same letter it is two things, and each has its own trouble', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect((await came(scope, [letter(`${DIED} Please delete all my data.`)])).toSorted()).toEqual(['delete', 'died'])
    expect(await troubles()).toEqual(['request.may_have_come', 'request.somebody_died'])
    await desk.decide(AREA, (await all()).find(({ what }) => what === 'died')!.id, 'none', actor)
    expect(await troubles()).toEqual(['request.may_have_come'])
  })

  test('nothing of a phone, of an area without the page, of a colleague, and of a letter that is older than a year', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect(await came(scope, [letter('My phone has died.')])).toEqual([])
    expect(await came(scope, [letter()], {}, { isOn: () => false })).toEqual([])
    expect(await came(scope, [letter()], { isOfColleague: true })).toEqual([])
    expect(await came(scope, [letter(DIED, 367)])).toEqual([])
    expect([await all(), await troubles()]).toEqual([[], []])
    // three months are too long for a request, and not for this
    expect(await came(scope, [letter(DIED, 120)])).toEqual(['died'])
  })

  test('the same letter in another run, or a second letter of hers, is nothing new, and each agent hears it', async () => {
    const [first, second] = [await x.addCase({ text: 'x' }, true), await x.addCase({ text: 'y' }, true)]
    await came(first, [letter(DIED, 3)])
    expect(await came(second, [letter(DIED, 3)])).toEqual(['died'])
    expect(await came(second, [letter('As I wrote, my husband has passed away.', 1)])).toEqual(['died'])
    expect(await all()).toHaveLength(1)
    expect([await inWork(first.runId), await inWork(second.runId)]).toEqual([['died'], ['died']])
  })

  test('of several letters, an agent hears it of the one that it works on', async () => {
    const { runId, ...scope } = await x.addCase({ text: 'x' }, true)
    await came({ ...scope, runId }, [letter()])
    expect(await inWork(runId, { letter: { text: 'Where is my parcel?' } })).toEqual([])
    expect(await inWork(runId, { letter: { text: DIED } })).toEqual(['died'])
  })
})

describe('whoever looks at it', () => {
  const asked = async (): Promise<string> => {
    await came(await x.addCase({ text: 'x' }, true), [letter(DIED, 1)])
    return (await all())[0]!.id
  }

  test('notes who has died, and then nobody asks a second time as long as it holds', async () => {
    const id = await asked()
    const { number, isNew } = await dead(id)
    expect(isNew).toBe(true)
    expect(await all()).toEqual([])
    expect(await all('noted')).toMatchObject([{ id, saidNo: number, request: null, decidedBy: 'petra', due: null }])
    expect(await troubles()).toEqual([])
    expect(await list.get(AREA, number)).toMatchObject({ what: 'died', kinds: ['number'] })
    // her next letter is nothing new, and the agent hears it all the same
    const later = await x.addCase({ text: 'z' }, true)
    expect(await came(later, [letter()])).toEqual(['died'])
    expect([await all(), await troubles(), await inWork(later.runId)]).toEqual([[], [], ['died']])
    // somebody has mixed them up and takes it back: the next letter is looked at again
    await list.end(AREA, number, actor)
    expect(await inWork(later.runId)).toEqual([])
    await came(await x.addCase({ text: 'w' }, true), [letter()])
    expect(await all()).toHaveLength(1)
  })

  test('a second letter of another relative leads to the same entry', async () => {
    const first = await dead(await asked())
    await came(await x.addCase({ text: 'x' }, true), [letter('My father has passed away.', 0, { sender: 'tom@weber.test', contact: 'tom@weber.test', name: 'Tom' })])
    const [one] = await all()
    expect(await dead(one!.id)).toEqual({ number: first.number, isNew: false })
    expect((await all('noted')).map(({ saidNo }) => saidNo)).toEqual([first.number, first.number])
  })

  test('two at once: one of them hears that somebody was faster, and nothing is there twice', async () => {
    const id = await asked()
    await desk.decide(AREA, id, 'none', actor)
    const late = await dead(id).catch((err: unknown) => err)
    expect(late).toBeInstanceOf(SaidNoRefused)
    expect(late).toMatchObject({ code: 'ask_over' })
    expect((await list.list(AREA, { state: 'open', limit: 10 })).list).toEqual([])
    expect(await desk.decide(AREA, id, 'open', actor)).toBe('done')
    const { number } = await dead(id)
    // the answer got lost, and the same is sent once more
    expect(await dead(id)).toEqual({ number, isNew: false })
    expect(await desk.decide(AREA, id, 'none', actor)).toBe('noted')
  })

  test('each kind is noted in its own list, and an entry of another kind or area does not take the letter', async () => {
    const id = await asked()
    await expect(x.add({ ask: id, came: '2026-12-01' })).rejects.toBeInstanceOf(RequestRefused)
    await expect(list.add(AREA, { what: 'write', request: null, ask: id, marks: [{ kind: 'number', is: '88 1234-7' }] }, actor)).rejects.toMatchObject({ code: 'not_this' })
    await expect(dead(Bun.randomUUIDv7())).rejects.toMatchObject({ code: 'ask_over' })
    await came(await x.addCase({ text: 'x' }, true), [{ ...letter(), text: 'Please delete all my data.', sender: 'ben@x.test' }])
    await expect(dead((await all()).find(({ what }) => what === 'delete')!.id)).rejects.toMatchObject({ code: 'not_this' })
    expect([(await list.list(AREA, { state: 'open', limit: 10 })).list, await all()]).toMatchObject([[], { length: 2 }])
    await expect(x.w.sql`update person_asks set said_no = 1, state = 'noted' where what = 'delete'`.execute()).rejects.toThrow('person_asks_check')
  })
})

test('with the data of its case the words go, and what was decided stays for three years', async () => {
  const scope = await x.addCase({ text: 'x' })
  await came(scope, [letter()])
  const [one] = await all()
  await dead(one!.id)
  await deletePersonalData({ store: x.w.t.store, clock: x.w.clock, keys: KEYS }, AREA, scope.caseId, { actor: PETRA, reason: 'asked for it' })
  expect(await all('noted')).toMatchObject([{ said: null }])
  const sweep = (days: number) => x.w.t.store.inArea(AREA, (tx) => deleteOldPersonAsks(tx, { decided: new Date(x.w.clock.now().getTime() + (days - 100) * DAY), gone: new Date(x.w.clock.now().getTime() + (days - 1_100) * DAY) }))
  expect(await sweep(200)).toBe(0)
  expect(await sweep(1_101)).toBe(1)
})
