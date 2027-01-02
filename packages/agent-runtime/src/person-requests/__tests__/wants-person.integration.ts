/**
 * "I have written three times. Please let a person answer me": it stands before the people of the company until one of them says that a person has answered
 * (#2215, docs/agents/for-a-person.md), on PostgreSQL.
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
let now: number
beforeEach(async () => {
  x = await requestsWorld()
  now = x.w.clock.now().getTime()
  desk = new AskDesk(options())
})
afterEach(() => x?.drop())

const options = (more: Partial<LetterAsksOptions> = {}): LetterAsksOptions => ({ store: x.w.t.store, clock: x.w.clock, keys: KEYS, isOn: () => true, timeZoneOf: () => 'Europe/Berlin', countsTests: false, ...more })
const WISH = 'Please let a real person answer me.'
const letter = (text = WISH, daysAgo = 0, more: Partial<Letter> = {}): Letter => ({
  text: `Hello,\n\nmy lamp flickers again. I have written three times. ${text}\n\nAnna Weber`, at: new Date(now - daysAgo * DAY), by: 'email', sender: 'anna@weber.test', name: 'Anna Weber', contact: 'anna@weber.test', ...more,
})
const came = async (scope: RunScope, letters: readonly Letter[], how: Parameters<LetterAsks['find']>[2] = {}, more: Partial<LetterAsksOptions> = {}) => {
  const asks = new LetterAsks(options(more))
  return asks.keep(scope, asks.find(AREA, () => letters, how))
}
const all = async (state: 'open' | 'none' | 'noted' = 'open') => (await desk.list(AREA, { state, after: null, limit: 50 })).asks
const troubles = async () => (await x.w.t.store.inArea(AREA, (tx) => listTroubles(tx, {}))).map(({ code }) => code).filter((code) => code.startsWith('request.')).toSorted()
const said = async () => (await x.w.sql<Array<{ type: string }>>`select type from area_events where area_id = ${AREA} and type like 'request.%' order by number`).map(({ type }) => type)
const inWork = (runId: string, input?: unknown) => new LetterAsks(options()).inWork({ areaId: AREA, runId }, input as never)

describe('what is found', () => {
  test('the sentence and who has written it, with no day by which a law wants an answer', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect(await came(scope, [letter(WISH, 3)])).toEqual(['person'])
    const [one, ...more] = await all()
    expect(more).toEqual([])
    expect(one).toMatchObject({ what: 'person', by: 'email', caseId: scope.caseId, runId: scope.runId, state: 'open', due: null, isLate: false, request: null, saidNo: null, said: { sentence: WISH, name: 'Anna Weber', contact: 'anna@weber.test' } })
    expect(await troubles()).toEqual(['request.person_wanted'])
    // no word of it in the database, and nobody's name
    const rows = JSON.stringify(await x.w.sql`select * from person_asks`)
    for (const word of ['Anna', 'weber', 'real person', Buffer.from('weber').toString('hex')]) expect(rows).not.toContain(word)
    expect(JSON.stringify(await x.w.sql`select message, about from troubles`)).not.toMatch(/weber|three times/iu)
  })

  test('with a request and a death in the same letter it is three things, and each has its own trouble', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect((await came(scope, [letter(`${WISH} My husband died on 3 December. Please delete all my data.`)])).toSorted()).toEqual(['delete', 'died', 'person'])
    expect(await troubles()).toEqual(['request.may_have_come', 'request.person_wanted', 'request.somebody_died'])
    await desk.decide(AREA, (await all()).find(({ what }) => what === 'person')!.id, 'noted', PETRA)
    expect(await troubles()).toEqual(['request.may_have_come', 'request.somebody_died'])
  })

  test('nothing of an area without the page, of a colleague, of a conversation that goes on, and of a letter that is older than three months', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect(await came(scope, [letter('The lamp is blue.')])).toEqual([])
    expect(await came(scope, [letter()], {}, { isOn: () => false })).toEqual([])
    expect(await came(scope, [letter()], { isOfColleague: true })).toEqual([])
    expect(await came(scope, [letter()], { isTalk: true })).toEqual([])
    expect(await came(scope, [letter(WISH, 93)])).toEqual([])
    expect([await all(), await troubles()]).toEqual([[], []])
  })

  test('a second letter of hers before anybody has answered is nothing new, in this case or in another one, and each agent hears it', async () => {
    const [first, second] = [await x.addCase({ text: 'x' }, true), await x.addCase({ text: 'y' }, true)]
    await came(first, [letter(WISH, 3)])
    expect(await came(second, [letter('I do not want another automated answer!', 1)])).toEqual(['person'])
    expect(await all()).toMatchObject([{ said: { sentence: WISH } }])
    expect([await inWork(first.runId), await inWork(second.runId)]).toEqual([['person'], ['person']])
  })

  test('of several letters, an agent hears it of the one that it works on', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    await came(scope, [letter()])
    expect(await inWork(scope.runId, { letter: { text: 'Where is my parcel?' } })).toEqual([])
    expect(await inWork(scope.runId, { letter: { text: WISH } })).toEqual(['person'])
  })
})

describe('whoever looks at it', () => {
  const asked = async (): Promise<{ id: string; scope: RunScope }> => {
    const scope = await x.addCase({ text: 'x' }, true)
    await came(scope, [letter(WISH, 1)])
    return { id: (await all())[0]!.id, scope }
  }

  test('says that a person has answered, and can take it back', async () => {
    const { id, scope } = await asked()
    expect(await desk.decide(AREA, id, 'noted', PETRA)).toBe('done')
    expect(await desk.decide(AREA, id, 'noted', PETRA)).toBe('same')
    expect([await all(), await troubles(), await inWork(scope.runId)]).toEqual([[], [], []])
    expect(await all('noted')).toMatchObject([{ id, request: null, saidNo: null, decidedBy: 'petra' }])
    expect(await desk.decide(AREA, id, 'open', PETRA)).toBe('done')
    expect([(await all()).length, await inWork(scope.runId)]).toEqual([1, ['person']])
    expect(await desk.decide(AREA, id, 'none', PETRA)).toBe('done')
    expect(await desk.decide(AREA, id, 'open', PETRA)).toBe('done')
    expect(await said()).toEqual(['request.person_answered', 'request.person_answered_taken_back', 'request.none', 'request.none_taken_back'])
  })

  test('hears of it again when she writes once more after the answer', async () => {
    const { id } = await asked()
    await desk.decide(AREA, id, 'noted', PETRA)
    // the same letter, read once more
    await came(await x.addCase({ text: 'y' }, true), [letter(WISH, 1)])
    expect(await all()).toEqual([])
    await came(await x.addCase({ text: 'z' }, true), [letter('Now a robot answers me again. I want to talk to a human!', 0)])
    expect(await all()).toHaveLength(1)
    expect(await troubles()).toEqual(['request.person_wanted'])
  })

  test('cannot note it as a request or as somebody who has died, and nothing else as an answer from a person', async () => {
    const { id } = await asked()
    const request = await x.add({ ask: id, came: '2026-06-01' }).catch((err: unknown) => err)
    expect(request).toBeInstanceOf(RequestRefused)
    const died = await new SaidNoDesk({ store: x.w.t.store, clock: x.w.clock, keys: KEYS }).add(AREA, { what: 'died', request: null, ask: id, marks: [{ kind: 'number', is: '88 1234-7' }] }, PETRA).catch((err: unknown) => err)
    expect(died).toBeInstanceOf(SaidNoRefused)
    await came(await x.addCase({ text: 'y' }, true), [letter('Please delete all my data.', 0, { sender: 'tom@hill.test' })])
    const other = (await all()).find(({ what }) => what === 'delete')!
    expect(await desk.decide(AREA, other.id, 'noted', PETRA)).toBe('other')
    expect(await all()).toHaveLength(2)
  })

  test('reads nothing of it any more when the data of its case is deleted, and can still say that it is done', async () => {
    const scope = await x.addCase({ text: 'x' })
    await came(scope, [letter(WISH, 1)])
    const { id } = (await all())[0]!
    await deletePersonalData({ store: x.w.t.store, clock: x.w.clock, keys: KEYS }, AREA, scope.caseId, { actor: PETRA, reason: 'asked for it' })
    expect(await all()).toMatchObject([{ id, said: null }])
    expect(await desk.decide(AREA, id, 'noted', PETRA)).toBe('done')
    expect(await troubles()).toEqual([])
  })

  test('finds it in the list for three months after the answer', async () => {
    const { id } = await asked()
    await desk.decide(AREA, id, 'noted', PETRA)
    const gone = (days: number) => x.w.t.store.inArea(AREA, (tx) => deleteOldPersonAsks(tx, { decided: new Date(now + 1000 - days * DAY), gone: new Date(now - 400 * DAY) }))
    expect([await gone(1), await gone(0)]).toEqual([0, 1])
  })
})
