/**
 * "The lamp has burnt my daughter's hand", in a letter about a return: it stands before people at once, one letter once, whoever wrote it lies encrypted, and
 * what an agent does about it is known (#2215, docs/agents/danger-in-a-letter.md), on PostgreSQL.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject, RunScope } from '../../contracts/index.ts'
import { KEYS } from '../../knowledge-bases/__tests__/world.ts'
import type { Letter } from '../../person-requests/letters.ts'
import { AREA, DAY, PETRA, type RequestsWorld, requestsWorld } from '../../person-requests/__tests__/world.ts'
import { deletePersonalData } from '../../record/index.ts'
import { deleteOldDangerReports, giveDangerReportsTo, listTroubles } from '../../store/index.ts'
import type { PreparedAction } from '../../gateway/release.ts'
import { DangerDesk, LetterDangers, type LetterDangersOptions } from '../index.ts'
import type { NamedLetter } from '../names.ts'

let x: RequestsWorld
let desk: DangerDesk
let now: number
beforeEach(async () => {
  x = await requestsWorld()
  now = x.w.clock.now().getTime()
  desk = new DangerDesk({ store: x.w.t.store, clock: x.w.clock, keys: KEYS })
})
afterEach(() => x?.drop())

const dangers = (more: Partial<LetterDangersOptions> = {}) => new LetterDangers({ store: x.w.t.store, clock: x.w.clock, keys: KEYS, isOn: () => true, countsTests: false, ...more })
const HURT = "The lamp has burnt my daughter's hand."
const GAS = 'There is a smell of gas in the kitchen since the boiler came.'
const dayAgo = (days: number) => new Date(now - days * DAY)
type Given = Letter & NamedLetter
const letter = (text: string, daysAgo = 0, more: Partial<Given> = {}): Given => ({
  text: `I want to send the lamp back.\n\n${text}\n\nRosa`, at: dayAgo(daysAgo), by: 'email', sender: 'rosa@beispiel.test', name: 'Rosa Beispiel', contact: 'rosa@beispiel.test', ...more,
})
const came = async (scope: RunScope, letters: readonly Given[], readIn = 'o-1', more: Partial<LetterDangersOptions> = {}) => {
  const all = dangers(more)
  return all.keep(scope, all.find(AREA, () => letters), readIn)
}
/** What the run began with. */
const began = (scope: RunScope, letters: readonly Given[]) => {
  const all = dangers()
  return x.w.t.store.inArea(AREA, (tx) => all.write(tx, scope, all.find(AREA, () => letters)))
}
const all = async (state: 'open' | 'looked_after' | 'done' | 'none' = 'open') => (await desk.list(AREA, { state, after: null, limit: 50 })).reports
const troubles = async () => (await x.w.t.store.inArea(AREA, (tx) => listTroubles(tx, {}))).filter(({ code }) => code === 'danger.may_have_come')
const MAIL = { id: 'send-mail', title: 'Send a mail', input: { type: 'object', properties: {} }, action: { description: 'Send a mail', effect: 'final' } } as unknown as PreparedAction
const LABEL = { ...MAIL, id: 'label', title: 'Set a label', action: { description: 'Set a label', effect: 'reversible' } } as unknown as PreparedAction
const waits = async (scope: RunScope, input: JsonObject = { to: 'rosa@beispiel.test', text: 'You get a voucher.' }, rests: readonly string[] = [], tool = MAIL) =>
  (await dangers().forAction(scope, tool, input, { observationIds: rests, isWrittenAnew: true })).flatMap(({ what }) => what)
const decide = async (state: 'open' | 'looked_after' | 'done' | 'none', id: string, note: string | null = null) => desk.decide(AREA, id, { was: (await desk.get(AREA, id))?.state ?? 'open', state, note }, PETRA)

describe('what is found', () => {
  test('its sentences, who wrote it, and the day on which the letter came, and no word of it in the database', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect(await came(scope, [letter(`${HURT} ${GAS}`, 3)])).toEqual(['hurt', 'gas'])
    const found = await all()
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ kinds: ['hurt', 'gas'], cameAt: dayAgo(3), cameBy: 'email', caseId: scope.caseId, runId: scope.runId, said: { sentences: [HURT, GAS], name: 'Rosa Beispiel', contact: 'rosa@beispiel.test' }, state: 'open', note: null, decidedBy: null })
    expect(await troubles()).toHaveLength(1)
    const rows = JSON.stringify([await x.w.sql`select * from danger_reports`, await x.w.sql`select * from danger_places`, await x.w.sql`select message, about from troubles`])
    for (const word of ['Rosa', 'rosa', 'burnt', Buffer.from('rosa').toString('hex')]) expect(rows, word).not.toContain(word)
  })

  test('data in the wrong hands stands beside it, behind what has hurt somebody', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    const WRONG_HANDS = 'You have sent me the invoice of another customer.'
    expect(await came(scope, [letter(`${WRONG_HANDS} ${HURT}`), letter(WRONG_HANDS, 1, { sender: 'bo@beispiel.test' })])).toEqual(['hurt', 'data'])
    expect((await all()).map(({ kinds, said }) => [kinds, said?.sentences])).toEqual([[['data'], [WRONG_HANDS]], [['hurt', 'data'], [WRONG_HANDS, HURT]]])
    expect((await troubles())[0]!.message).toContain('or that data is in the wrong hands')
    expect(await waits(scope, undefined, ['o-1'])).toEqual(['hurt', 'data'])
  })

  test('a letter without such a sentence writes nothing, and neither does an area without the page', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect([await came(scope, [letter('The lamp does not fit.')]), await came(scope, [letter(HURT)], 'o-1', { isOn: () => false })]).toEqual([[], []])
    expect([await all(), await troubles(), await waits(scope, undefined, ['o-1'])]).toEqual([[], [], []])
  })

  test('what came long ago is not looked at, and a clock that goes fast gives no day of tomorrow', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    expect([await came(scope, [letter(HURT, 93)]), await came(scope, [letter(HURT, -2)])]).toEqual([[], ['hurt']])
    const { cameAt } = (await all())[0]!
    expect(cameAt >= dayAgo(0) && cameAt <= x.w.clock.now()).toBe(true)
  })

  test('of a test nobody has to hear, but in a Runtime for development every run is one', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    await x.w.sql`update runs set is_test = true where id = ${scope.runId}`
    expect([await came(scope, [letter(HURT)]), await came(scope, [letter(HURT)], 'o-1', { countsTests: true })]).toEqual([[], ['hurt']])
  })

  test('a package whose work is about such things is not read, until somebody takes that back', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    const [{ package: pkg }] = (await x.w.sql`select package from runs where id = ${scope.runId}`) as unknown as [{ package: string }]
    expect([await desk.read(AREA, pkg, 'It takes in claims after accidents.', PETRA), await desk.read(AREA, pkg, 'again', PETRA)]).toEqual([true, false])
    expect([await came(scope, [letter(HURT)]), await desk.isRead(AREA, pkg)]).toEqual([[], false])
    expect((await desk.list(AREA, { state: 'open', after: null, limit: 5 })).notRead).toMatchObject([{ package: pkg, reason: 'It takes in claims after accidents.', by: 'petra' }])
    expect([await desk.read(AREA, pkg, null, PETRA), await desk.read(AREA, pkg, null, PETRA), await came(scope, [letter(HURT)])]).toEqual([true, false, ['hurt']])
    expect((await x.events()).filter(({ type }) => type.startsWith('danger.')).map(({ type, details }) => [type, details])).toEqual([['danger.not_read', { package: pkg, reason: 'It takes in claims after accidents.' }], ['danger.read_again', { package: pkg }]])
  })
})

describe('one letter is one', () => {
  test('read again, in another case, at the same moment, and an older one moves the day back', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }, true), await x.addCase({ text: 'b' }, true)]
    expect(await Promise.all([came(a, [letter(HURT, 1)]), came(b, [letter(HURT, 1)]), came(a, [letter(HURT, 1)], 'o-2'), came(b, [letter(HURT, 1)], 'o-3')])).toEqual([['hurt'], ['hurt'], ['hurt'], ['hurt']])
    await came(b, [letter(HURT, 5)], 'o-4')
    expect((await all()).map(({ cameAt }) => cameAt)).toEqual([dayAgo(5)])
    // both cases have it before them
    expect([await waits(a, undefined, ['o-1']), await waits(b, undefined, ['o-4'])]).toEqual([['hurt'], ['hurt']])
  })

  test('two people, or other words of the same one, are two', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(HURT, 2), letter(HURT, 1, { sender: 'bo@beispiel.test' }), letter('Now my son burnt his hand on the lamp as well.')])
    expect((await all()).map(({ cameAt }) => cameAt)).toEqual([dayAgo(2), dayAgo(1), dayAgo(0)])
  })

  test('the letter with which a case began is read there once more, and now its sender is known', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await began(scope, [letter(HURT, 0, { sender: null, name: null, contact: null, at: null })])
    await came(scope, [letter(HURT, 1)])
    await came(scope, [letter(HURT, 1, { sender: null })], 'o-2')
    expect((await all()).map(({ cameAt }) => cameAt)).toEqual([dayAgo(1)])
    // and in another case, by the same person
    await came(await x.addCase({ text: 'b' }, true), [letter(HURT, 1)])
    expect(await all()).toHaveLength(1)
  })

  test('with a new key of the Runtime it is still the same one', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(HURT, 1)])
    const keys = { current: 'new', keys: new Map([...KEYS.keys, ['new', new Uint8Array(32).fill(9)]]) }
    await came(scope, [letter(HURT, 1)], 'o-2', { keys })
    expect(await all()).toHaveLength(1)
  })
})

describe('what rests on it', () => {
  test('a letter with which the case began holds up what goes out in the whole case, and what stays inside goes on', async () => {
    const [scope, other] = [await x.addCase({ text: 'a' }, true), await x.addCase({ text: 'b' }, true)]
    await began(scope, [letter(HURT)])
    expect([await waits(scope), await waits(scope, { ticket: 7, label: 'return' }, [], LABEL), await waits(other)]).toEqual([['hurt'], [], []])
    // the next run of the same case, and one that a step of it began
    await x.w.sql`update runs set case_id = ${scope.caseId} where id = ${other.runId}`
    expect(await waits({ ...other, caseId: scope.caseId })).toEqual(['hurt'])
    const inside = await x.addCase({ text: 'c' }, true)
    await x.w.sql`update runs set parent_run_id = ${scope.runId}, parent_step = 's' where id = ${inside.runId}`
    expect(await waits(inside)).toEqual(['hurt'])
  })

  test('one that an agent has read holds up only what rests on that answer', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(HURT)], 'o-7')
    expect([await waits(scope, undefined, ['o-6', 'o-7']), await waits(scope, undefined, ['o-6']), await waits(scope, undefined, [])]).toEqual([['hurt'], [], []])
  })

  test('among the letters of others only what is about it, and what names nobody', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(HURT, 0, { names: ['71', 'inbox'] }), letter('Where is my parcel?', 0, { sender: 'ben@beispiel.test', names: ['72', 'inbox'] })], 'o-1')
    const to = (input: JsonObject) => waits(scope, { ...input, text: 'We have seen your letter.' }, ['o-1'])
    expect(await Promise.all([to({ to: 'rosa@beispiel.test' }), to({ ticket: 71 }), to({ to: 'ben@beispiel.test' }), to({ ticket: 72, box: 'inbox' }), to({ channel: 'help' }), to({ to: ['ben@beispiel.test', 'Rosa@Beispiel.test'] })])).toEqual([['hurt'], ['hurt'], [], [], ['hurt'], ['hurt']])
    // and the agent that works on the letter of Ben hears nothing of it
    const inWork = (input?: JsonObject) => dangers().inWork(scope, input)
    expect([await inWork({ mail: { from: 'rosa@beispiel.test' } }), await inWork({ mail: { from: 'ben@beispiel.test', text: 'Where is it?' } }), await inWork()]).toEqual([['hurt'], [], ['hurt']])
  })

  test('a new run that answers the same message in place of another one has it too', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }, true), await x.addCase({ text: 'b' }, true)]
    await began(a, [letter(HURT)])
    await x.w.t.store.inArea(AREA, (tx) => giveDangerReportsTo(tx, { from: a.runId, to: b.runId }))
    expect([(await all())[0]!.runId, await waits(b)]).toEqual([b.runId, ['hurt']])
  })
})

describe('a person says what it is', () => {
  test('looked after: nobody has to look, and still a person decides; done or none: the agent goes on', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(HURT, 2)])
    const { id } = (await all())[0]!
    expect([await decide('looked_after', id, 'I have called them.'), await decide('looked_after', id, 'I have called them.')]).toEqual(['done', 'same'])
    expect([await all(), await troubles(), await waits(scope, undefined, ['o-1']), await dangers().inWork(scope)]).toEqual([[], [], ['hurt'], ['hurt']])
    expect((await all('looked_after'))[0]).toMatchObject({ id, note: 'I have called them.', decidedBy: 'petra' })
    // somebody who has not seen it yet lets nothing go, and whoever takes it over keeps what stands there
    const otto = { kind: 'person', id: 'otto' } as const
    expect([await desk.decide(AREA, id, { was: 'open', state: 'none' }, otto), (await all('looked_after'))[0]?.decidedBy]).toEqual(['changed', 'petra'])
    expect([await desk.decide(AREA, id, { was: 'looked_after', state: 'looked_after' }, otto), (await all('looked_after'))[0]]).toMatchObject(['done', { note: 'I have called them.', decidedBy: 'otto' }])
    // whoever gives it back leaves what was done for the next one
    expect([await desk.decide(AREA, id, { was: 'looked_after', state: 'open' }, otto), (await all())[0]]).toMatchObject(['done', { note: 'I have called them.', decidedBy: null }])
    expect([await decide('done', id), await waits(scope, undefined, ['o-1'])]).toEqual(['done', []])
    // the same letter once more: people know of it, and nobody has to look again
    expect([await came(scope, [letter(HURT, 2)], 'o-2'), await all(), await troubles()]).toEqual([['hurt'], [], []])
    expect([await decide('none', id), await came(scope, [letter(HURT, 2)], 'o-3'), await waits(scope, undefined, ['o-3'])]).toEqual(['done', [], []])
    expect([await decide('open', id), (await all()).map((one) => [one.id, one.decidedBy]), await waits(scope, undefined, ['o-3'])]).toEqual(['done', [[id, null]], ['hurt']])
    const events = (await x.events()).filter(({ type }) => type === 'danger.decided')
    expect(events.map(({ details }) => details)).toEqual([
      { report: id, kinds: ['hurt'], was: 'open', is: 'looked_after' }, { report: id, kinds: ['hurt'], was: 'looked_after', is: 'looked_after' }, { report: id, kinds: ['hurt'], was: 'looked_after', is: 'open' }, { report: id, kinds: ['hurt'], was: 'open', is: 'done' }, { report: id, kinds: ['hurt'], was: 'done', is: 'none' }, { report: id, kinds: ['hurt'], was: 'none', is: 'open' },
    ])
    expect(JSON.stringify(events)).not.toMatch(/rosa|called|burnt/iu)
    expect(await decide('none', crypto.randomUUID())).toBe('not_there')
  })
})

describe('what goes', () => {
  test('with the data of its case the sentences, the sender and the note, and not that it was there', async () => {
    const scope = await x.addCase({ text: 'a' })
    await came(scope, [letter(HURT)])
    await decide('looked_after', (await all())[0]!.id, 'I have called Rosa.')
    await deletePersonalData({ store: x.w.t.store, clock: x.w.clock, keys: KEYS }, AREA, scope.caseId, { actor: PETRA, reason: 'asked for it' })
    expect(await all('looked_after')).toMatchObject([{ said: null, note: null, kinds: ['hurt'], decidedBy: 'petra' }])
    expect(await came(scope, [letter(GAS)])).toEqual([])
  })

  test('after its time each that is done or none, and none that somebody still looks after', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, [letter(HURT), letter(GAS), letter('There was a piece of glass in the yoghurt.'), letter('I got an electric shock.')])
    const of = async (kind: string) => (await all()).find(({ kinds }) => kinds[0] === kind)!.id
    await decide('none', await of('gas'))
    await decide('done', await of('shock'))
    await decide('looked_after', await of('could'))
    const old = (days: number) => x.w.t.store.inArea(AREA, (tx) => deleteOldDangerReports(tx, { decided: dayAgo(days), gone: dayAgo(days) }))
    expect([await old(1), await old(-1)]).toEqual([0, 2])
    expect([(await all()).map(({ kinds }) => kinds), (await all('looked_after')).map(({ kinds }) => kinds)]).toEqual([[['hurt']], [['could']]])
  })

  test('a page at a time: of those that are open the oldest letter in front, of the others the newest', async () => {
    const scope = await x.addCase({ text: 'a' }, true)
    await came(scope, Array.from({ length: 7 }, (_, n) => letter(HURT, n, { sender: `p${n}@beispiel.test` })))
    const pages = async (state: 'open' | 'done') => {
      const seen: Date[] = []
      for (let after: { at: Date; id: string } | null = null; ; ) {
        const { reports } = await desk.list(AREA, { state, after, limit: 3 })
        seen.push(...reports.slice(0, 3).map(({ cameAt }) => cameAt))
        if (reports.length <= 3) return seen
        after = { at: reports[2]!.cameAt, id: reports[2]!.id }
      }
    }
    expect(await pages('open')).toEqual([6, 5, 4, 3, 2, 1, 0].map(dayAgo))
    for (const { id } of await all()) await decide('done', id)
    expect([await pages('open'), await pages('done')]).toEqual([[], [0, 1, 2, 3, 4, 5, 6].map(dayAgo)])
  })
})
