/** "Thank you!" comes for a case that has its run, or as the first letter of a new one (#2215, docs/agents/only-thanks.md): it is kept, and it holds up nobody. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AppEntry, JsonObject, RunEvent } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { cameAgainOf, countCameAgain, findRuns, listOpenStops, putConnection, readCameAgain } from '../../store/index.ts'
import { listStarts } from '../list.ts'
import type { EventResult } from '../event-door.ts'
import { BY_SHOP, KEYS, StartsWorld, type TestArea, workflow } from './world.ts'

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
})

const said = (result: EventResult) => (result.kind === 'not_proven' ? 'not_proven' : result.kind === 'refused' ? result.reason : result.isNew ? 'new' : (result.cameAs ?? 'same'))
const comes = async (input: JsonObject) => said(await area.event(area.signed(input)))
const begun = async (input: JsonObject): Promise<string> => {
  const result = await area.event(area.signed(input))
  if (result.kind !== 'started' || !result.isNew) throw new Error(`No run began: ${JSON.stringify(result)}`)
  return result.runId
}
const stand = (runId: string) => area.inArea(async (tx) => { const { came, read, toRead } = (await cameAgainOf(tx, runId))!; return { came, read, toRead } })
const unread = (): Promise<string[]> => area.inArea(async (tx) => (await findRuns(tx, { has: 'came_again', limit: 50 })).sort())
const stops = async (): Promise<number> => (await area.inArea(listOpenStops)).length
type Came = Extract<RunEvent, { type: 'case.came_again' }>
const cameTo = async (runId: string) =>
  (await new StoredRunRecord({ store: world.t.store, keys: KEYS, clock: area.clock }).read({ areaId: area.id, runId, after: 0, limit: 500 })).flatMap(({ event }) => (event.type === 'case.came_again' ? [event as Came] : []))

const ORDER = { order: 'A-17', pieces: 2, note: 'Please send me two more.' }
const THANKS = { order: 'A-17', note: 'Vielen Dank!\n\nAnna Meier' }

describe('a thank-you for a case that has its run', () => {
  test('is kept with the run, and nobody has to read it', async () => {
    await area.activate(workflow({ triggers: BY_SHOP }))
    const runId = await begun(ORDER)
    expect(await comes(THANKS)).toBe(1)
    expect(await cameTo(runId)).toEqual([{ type: 'case.came_again', v: 2, number: 1, start: 'orders.returns.shop', startedBy: { kind: 'event', id: 'orders.returns.shop' }, input: THANKS, changed: ['note', 'pieces'], waits: false }])
    expect([await stand(runId), await unread(), await area.runs()]).toEqual([{ came: 1, read: 0, toRead: 0 }, [], 1])
    await area.end(runId)
    expect([await comes(THANKS), await unread()]).toEqual(['same', []])
  })

  test('takes nothing back: what was there before it has to be read as ever, and the same as that is nothing new', async () => {
    await area.activate(workflow({ triggers: BY_SHOP }))
    const runId = await begun(ORDER)
    expect(await comes({ ...ORDER, pieces: 3 })).toBe(1)
    expect([await comes(THANKS), await comes({ ...THANKS, note: 'Thanks!' })]).toEqual([2, 3])
    expect([await stand(runId), await unread()]).toEqual([{ came: 3, read: 0, toRead: 1 }, [runId]])
    expect([await comes({ ...THANKS, note: 'Thanks!' }), await comes({ ...ORDER, pieces: 3 })]).toEqual(['same', 'same'])
    // whoever has read the one before it has read all that there is to read
    const { caseId } = (await area.inArea((tx) => cameAgainOf(tx, runId)))!
    expect(await area.inArea((tx) => readCameAgain(tx, caseId, 1))).toBe(true)
    expect(await unread()).toEqual([])
    expect(await comes({ ...ORDER, pieces: 4 })).toBe(4)
    expect([await stand(runId), await unread()]).toEqual([{ came: 4, read: 1, toRead: 4 }, [runId]])
  })

  test('is one also below the warning that the mail server writes above each letter from outside', async () => {
    const WARNING = 'ACHTUNG: Diese E-Mail kommt von außerhalb Ihrer Organisation. Klicken Sie nicht auf Links, wenn Sie den Absender nicht kennen.'
    await area.activate(workflow({ triggers: BY_SHOP }))
    const runId = await begun(ORDER)
    expect([await comes({ ...THANKS, note: `${WARNING}\n\n${THANKS.note}` }), await stand(runId), await unread()]).toEqual([1, { came: 1, read: 0, toRead: 0 }, []])
    // the warning takes nothing away from a letter that asks for something
    expect([await comes({ ...THANKS, note: `${WARNING}\n\nDanke, und noch zwei, bitte.` }), await unread()]).toEqual([2, [runId]])
  })

  test('👍 is one below a letter of ours that asks for nothing, and below a question it has to be read (docs/agents/only-a-sign.md)', async () => {
    await area.activate(workflow({ triggers: BY_SHOP }))
    const runId = await begun(ORDER)
    expect([await comes({ ...THANKS, note: 'Liked “We have sent two new ones.”' }), await stand(runId), await unread()]).toEqual([1, { came: 1, read: 0, toRead: 0 }, []])
    expect([await comes({ ...THANKS, note: 'Liked “Shall we send two new ones?”' }), await unread()]).toEqual([2, [runId]])
  })

  test('with more in it than thanks is a letter like any other', async () => {
    await area.activate(workflow({ triggers: BY_SHOP, again: '{ open: wait }' }))
    const runId = await begun(ORDER)
    expect(await comes({ ...THANKS, note: 'Thank you! Make it three, please.' })).toBe(1)
    expect([await stand(runId), await unread(), await stops()]).toEqual([{ came: 1, read: 0, toRead: 1 }, [runId], 1])
  })

  test('"wait": the run goes on', async () => {
    await area.activate(workflow({ triggers: BY_SHOP, again: '{ open: wait }' }))
    const runId = await begun(ORDER)
    expect([await comes(THANKS), await stops()]).toEqual([1, 0])
    expect([await comes({ ...ORDER, pieces: 3 }), await stops(), (await cameTo(runId)).map(({ waits }) => waits)]).toEqual([2, 1, [false, true]])
  })

  test('"begin": no new run begins with it, and the next letter begins one', async () => {
    await area.activate(workflow({ triggers: BY_SHOP, again: '{ over: begin }' }))
    const first = await begun(ORDER)
    expect([await comes({ ...ORDER, pieces: 3 }), await comes(THANKS)]).toEqual([1, 2])
    await area.end(first)
    expect([await comes({ ...THANKS, note: 'Thanks a lot!' }), await area.runs(), await stand(first)]).toEqual([3, 1, { came: 3, read: 0, toRead: 1 }])
    const second = await begun({ ...ORDER, note: 'And now one more.' })
    // the numbers begin anew, and the thanks of the run before are none of this one
    expect([await stand(second), await comes({ ...ORDER, pieces: 5 }), await comes({ ...ORDER, pieces: 6 }), await comes({ ...ORDER, pieces: 7 })]).toEqual([{ came: 0, read: 0, toRead: 0 }, 1, 2, 3])
    expect(await stand(second)).toEqual({ came: 3, read: 0, toRead: 3 })
  })

  test('"nothing": it does not stand there either', async () => {
    await area.activate(workflow({ triggers: BY_SHOP, again: '{ open: nothing, over: nothing }' }))
    const runId = await begun(ORDER)
    expect([await comes(THANKS), await cameTo(runId)]).toEqual(['same', []])
  })

  test('that a person of the company enters has a reason: it is read like the rest', async () => {
    await area.activate(workflow({ triggers: BY_SHOP, again: '{ over: begin }' }))
    const runId = await begun(ORDER)
    expect(said(await area.start(THANKS, { by: { kind: 'person', id: 'mia' } }))).toBe(1)
    expect(await stand(runId)).toEqual({ came: 1, read: 0, toRead: 1 })
    await area.end(runId)
    expect(said(await area.start({ ...THANKS, note: 'Danke' }, { by: { kind: 'person', id: 'mia' } }))).toBe('new')
  })

  test('40 at once, among them one that asks for something: that one has to be read, whenever it came', async () => {
    await area.activate(workflow({ triggers: BY_SHOP, again: '{ open: wait }' }))
    const runId = await begun(ORDER)
    const all = await Promise.all(Array.from({ length: 40 }, (_, index) => comes(index === 20 ? { ...ORDER, pieces: 9 } : { ...THANKS, note: `Thank you${'!'.repeat(index + 1)}` })))
    expect(all.filter((one) => typeof one !== 'number')).toEqual([])
    const asks = all[20] as number
    expect([await stand(runId), await unread(), await stops()]).toEqual([{ came: 40, read: 0, toRead: asks }, [runId], 1])
    expect((await cameTo(runId)).filter(({ v }) => v === 1).map(({ number }) => number)).toEqual([asks])
  })

  test('a program of the version before counts beside this one: what it writes has to be read', async () => {
    await area.activate(workflow({ triggers: BY_SHOP }))
    const runId = await begun(ORDER)
    expect(await comes(THANKS)).toBe(1)
    await world.sql`update cases set came_again = came_again + 1 where area_id = ${area.id}`
    expect(await stand(runId)).toEqual({ came: 2, read: 0, toRead: 2 })
    // and after it, a thank-you counts from there
    const { caseId } = (await area.inArea((tx) => cameAgainOf(tx, runId)))!
    expect([await area.inArea((tx) => countCameAgain(tx, caseId, true)), await stand(runId)]).toEqual([3, { came: 3, read: 0, toRead: 2 }])
  })
})

const startsHere = async () => (await listStarts(world.t.store, area.id)).map(({ name, thanks }) => [name, thanks])
const LEFT_OUT = { kind: 'refused', reason: 'only_thanks', message: 'This says nothing but thanks, and the workflow begins no run with it.' } as const

describe('a thank-you with which a run would begin', () => {
  test('begins one, like any other letter, when the package says nothing', async () => {
    await area.activate(workflow({ triggers: BY_SHOP }))
    expect([await comes(THANKS), await startsHere()]).toEqual(['new', [['by-hand', null], ['shop', null]]])
  })

  const LEAVES_OUT = BY_SHOP.replace('proof: signature', 'proof: signature, thanks: nothing')

  test('begins none when the package says so: it is counted once, nobody is told, and the next letter begins one', async () => {
    await area.activate(workflow({ triggers: LEAVES_OUT }))
    const event = area.signed(THANKS)
    expect(await Promise.all([area.event(event), area.event(event), area.event(event)])).toEqual([LEFT_OUT, LEFT_OUT, LEFT_OUT])
    expect([await area.runs(), await area.troubles(), await startsHere()]).toEqual([0, [], [['by-hand', null], ['shop', { letters: 1, lastAt: area.clock.now() }]]])
    await area.clock.advance(60_000)
    expect([await comes({ ...THANKS, order: 'A-18' }), await comes({ ...THANKS, note: 'Thank you! And when does it come?' })]).toEqual(['only_thanks', 'new'])
    expect((await startsHere())[1]).toEqual(['shop', { letters: 2, lastAt: area.clock.now() }])
    // for its run it is one more letter now, and it is kept there
    expect(await comes(THANKS)).toBe(1)
  })

  test('that somebody enters by hand begins one', async () => {
    await area.activate(workflow({ triggers: LEAVES_OUT }))
    expect(said(await area.start(THANKS, { by: { kind: 'person', id: 'mia' } }))).toBe('new')
  })

  test('the count stays when a new release comes, and is not shown where such a letter begins a run again', async () => {
    await area.activate(workflow({ triggers: LEAVES_OUT }))
    await comes(THANKS)
    const counted = ['shop', { letters: 1, lastAt: area.clock.now() }]
    await area.activate(workflow({ triggers: LEAVES_OUT, keep: '9d' }))
    expect((await startsHere())[1]).toEqual(counted)
    await area.activate(workflow({ triggers: BY_SHOP }))
    expect([(await startsHere())[1], await comes(THANKS)]).toEqual([['shop', null], 'new'])
  })

  test('from a mailbox: the whole mail counts, also what the workflow does not take', async () => {
    await area.inArea((tx) => putConnection(tx, { name: 'mailbox', kind: 'app', settings: { app: 'google-workspace', sign_in: 'key' }, secret: null, forTests: false, by: 'olga', at: area.clock.now() }))
    await area.activate({
      ...workflow({ triggers: '- { id: came, kind: app, connection: mailbox, start: mail-came, version: "4", input: { order: "${output.mail}", note: "${output.text}" }, thanks: nothing }' }),
      'connections.yaml': 'connections:\n  mailbox: { kind: app, app: google-workspace, title: Mailbox, access: itself }\n',
    })
    const mail = async (name: string, more: JsonObject = {}): Promise<unknown> => {
      const output = { mail: name, from: 'anna@example.test', subject: 'Re: Your order', text: 'Thank you so much!\n\nAnna', older: [{ head: null, text: 'It is on its way.' }], files: [], isAutomatic: false, passesOn: false, ...more }
      const entry: AppEntry = { name, at: area.clock.now(), output }
      const before = await area.program.starts.newOf(area.id, 'orders.returns.came', [entry])
      const { result, trouble } = await area.program.starts.startByApp({ areaId: area.id, trigger: 'orders.returns.came', entry })
      // whoever asks the mailbox again in a minute knows it, whether a run began or not
      return [before.length, said(result), trouble, (await area.program.starts.newOf(area.id, 'orders.returns.came', [entry])).length]
    }
    expect(await mail('m-1')).toEqual([1, 'only_thanks', null, 0])
    expect(await mail('m-1')).toEqual([0, 'only_thanks', null, 0])
    expect(await mail('m-2', { files: [{ file: 'f-1', name: 'damage.jpg' }] })).toEqual([1, 'new', null, 0])
    expect(await mail('m-3', { older: [{ head: null, text: 'Shall we cancel the rest?' }] })).toEqual([1, 'new', null, 0])
    expect(await mail('m-5', { text: '👍' })).toEqual([1, 'only_thanks', null, 0])
    expect(await mail('m-6', { text: '👍', older: [{ head: null, text: 'Shall we cancel the rest?' }] })).toEqual([1, 'new', null, 0])
    expect(await mail('m-7', { text: '👍', older: [] })).toEqual([1, 'new', null, 0])
    expect(await mail('m-4', { subject: 'Cancel my order' })).toEqual([1, 'new', null, 0])
    expect([await startsHere(), await area.troubles()]).toEqual([[['came', { letters: 2, lastAt: area.clock.now() }]], []])
  })
})
