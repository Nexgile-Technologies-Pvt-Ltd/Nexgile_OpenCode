/** A customer sends one letter to two of our addresses (#2215, docs/agents/the-same-letter.md): one run has it, and later than two hours its agents hear of the one before. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { LettersBefore } from '../../came-again/index.ts'
import type { AppEntry, JsonObject, RunEvent } from '../../contracts/index.ts'
import { deletePersonalData, StoredRunRecord } from '../../record/index.ts'
import { cameAgainOf, deleteOldLettersIn, findRuns, LETTERS_KEPT_MS, listStartsToGive, putConnection, startOfRun } from '../../store/index.ts'
import { KEYS, StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const TEXT = 'Hello,\n\nthe lamp that I have bought from you last week is broken. Please send me a new one.\n\nKind regards\nAnna Weber'

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
  await area.inArea(async (tx) => {
    for (const name of ['service', 'info']) await putConnection(tx, { name, kind: 'app', settings: { app: 'google-workspace', sign_in: 'key' }, secret: null, forTests: false, by: 'olga', at: area.clock.now() })
  })
})

const INPUT = '{ order: "${output.mail}", note: "${output.text}" }'
const box = (name: string, more = ''): string => `- { id: ${name}, kind: app, connection: ${name}, start: mail-came, version: "4", input: ${INPUT}${more} }`
/** Two mailboxes of one workflow. */
const both = (more = '', rest: Partial<Parameters<typeof workflow>[0]> = {}) => ({
  ...workflow({ triggers: `${box('service', more)}\n  ${box('info', more)}\n  - { id: shop, kind: event, proof: signature${more} }\n  - { id: by-hand, kind: manual }`, ...rest }),
  'connections.yaml': ['connections:', ...['service', 'info'].map((name) => `  ${name}: { kind: app, app: google-workspace, title: ${name}, access: itself }`), ''].join('\n'),
})

let count = 0
interface Sent { minutes?: number; more?: JsonObject; program?: TestProgram; name?: string }
/** A mail that is written now, or so many minutes ago, and is read now. */
async function mail(to: 'service' | 'info', { minutes = 0, more = {}, program = area.program, name = `m-${(count += 1)}-of-the-mailbox` }: Sent = {}) {
  const at = new Date(area.clock.now().getTime() - minutes * MINUTE)
  const entry: AppEntry = { name, at, output: { mail: name, from: 'Anna Weber <anna@kunde.test>', to: [`${to}@lamps.test`], subject: 'Broken lamp', text: TEXT, older: [], files: [], isAutomatic: false, passesOn: false, at: at.toISOString(), ...more } }
  const { result, trouble } = await program.starts.startByApp({ areaId: area.id, trigger: `orders.returns.${to}`, entry })
  if (result.kind !== 'started') throw new Error(`Refused: ${result.message} ${trouble?.message}`)
  return result
}
const runOf = async (to: 'service' | 'info', sent?: Sent): Promise<string> => {
  const { runId, isNew } = await mail(to, sent)
  if (!isNew) throw new Error('No run began')
  return runId
}
const joins = (runId: string, cameAs = 1) => ({ kind: 'started', runId, isNew: false, cameAs }) as const
const stand = (runId: string) => area.inArea(async (tx) => { const { came, read, toRead } = (await cameAgainOf(tx, runId))!; return { came, read, toRead } })
const before = (runId: string) => area.inArea(async (tx) => (await startOfRun(tx, runId))!.letterBefore)
type Came = Extract<RunEvent, { type: 'case.came_again' }>
const record = () => new StoredRunRecord({ store: world.t.store, keys: KEYS, clock: area.clock })
const cameTo = async (runId: string) => (await record().read({ areaId: area.id, runId, after: 0, limit: 500 })).flatMap(({ event }) => (event.type === 'case.came_again' ? [event as Came] : []))

describe('one letter to two addresses, within two hours', () => {
  test('begins one run, and the second one stands with it: nobody has to read it, and no run waits', async () => {
    await area.activate(both('', { again: '{ open: wait }' }))
    const first = await runOf('service')
    await area.clock.advance(20 * MINUTE)
    const second = await mail('info', { name: 'm-of-the-other-mailbox-1' })
    expect(second).toEqual(joins(first))
    expect(await area.runs()).toBe(1)
    expect([await stand(first), await area.inArea((tx) => findRuns(tx, { has: 'came_again', limit: 5 }))]).toEqual([{ came: 1, read: 0, toRead: 0 }, []])
    expect(await cameTo(first)).toEqual([{
      type: 'case.came_again', v: 3, number: 1, start: 'orders.returns.info', startedBy: { kind: 'event', id: 'orders.returns.info' }, input: { order: 'm-of-the-other-mailbox-1', note: TEXT }, changed: ['order'], waits: false,
    }])
    // whoever asks the mailbox again gets the same answer, and nothing stands there twice
    expect(await mail('info', { name: 'm-of-the-other-mailbox-1', minutes: 1 })).toEqual({ kind: 'started', runId: first, isNew: false })
    expect([await stand(first), await area.troubles()]).toEqual([{ came: 1, read: 0, toRead: 0 }, []])
  })

  test('also when the run is over by then, and when the other mailbox was read two days later: the time counts at which it was written', async () => {
    await area.activate(both())
    const first = await runOf('service')
    await area.end(first)
    await area.clock.advance(48 * HOUR)
    expect(await mail('info', { minutes: 48 * 60 - 30 })).toEqual(joins(first))
    expect(await area.runs()).toBe(1)
  })

  test('the form of the website and a mail', async () => {
    await area.activate(both())
    const form = { order: 'by the form', note: TEXT, email: 'anna@kunde.test' }
    const first = await runOf('service')
    // the form asks for an order, and the mail does not say one: that is more than the letter that is here, and it can be another order
    const result = await area.event(area.signed(form))
    expect(result).toMatchObject({ kind: 'started', isNew: true })
    expect(await before((result as { runId: string }).runId)).toBeNull()
    expect(await area.runs()).toBe(2)
    await area.end(first)
    // the package says that the number is one that each letter gets, and says nothing
    await area.activate(both('', { again: '{ ignore: [order] }', more: '    email: { type: string, maxLength: 200 }\n' }))
    const more = { from: 'ben@kunde.test' }
    const mailed = await runOf('service', { more })
    expect(await area.event(area.signed({ order: 'by the form 2', note: TEXT, email: 'ben@kunde.test' }))).toMatchObject(joins(mailed))
    expect(await area.runs()).toBe(3)
  })

  test('one of them, passed on by a colleague: without a word of theirs it is the same letter, and with one somebody reads it', async () => {
    await world.sql`insert into people (id, issuer, subject, email, name, created_at) values ('mia-lamps', 'https://id.example.com', 'mia-lamps', 'mia@lamps.test', 'Mia', now()) on conflict do nothing`
    await world.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${area.id}, 'mia-lamps', 'operator', 'hand', 'mia-lamps', now())`
    await area.activate(both())
    const first = await runOf('service')
    const passed = (note: string, writer = 'Anna Weber <anna@kunde.test>'): JsonObject => ({
      from: 'Eddie <eddie@lamps.test>', subject: 'Fwd: Broken lamp', text: `${note}---------- Forwarded message ---------\nFrom: ${writer}\nDate: Mon, Nov 30, 2026 at 9:12 AM\nSubject: Broken lamp\nTo: <eddie@lamps.test>\n\n${TEXT}`,
    })
    await area.clock.advance(20 * MINUTE)
    expect(await mail('info', { more: passed('') })).toEqual(joins(first))
    expect((await mail('info', { more: passed('She is right. Please send her two.\n\n') })).isNew).toBe(true)
    expect((await mail('info', { more: passed('', 'Ben Weber <ben@kunde.test>') })).isNew).toBe(true)
    expect(await area.runs()).toBe(3)
  })

  test('two programs get it at the same moment, each from its mailbox: one run, every time', async () => {
    await area.activate(both())
    const other = area.newProgram()
    for (let round = 0; round < 12; round += 1) {
      const more = { from: `anna${round}@kunde.test` }
      const [a, b] = await Promise.all([mail('service', { more }), mail('info', { more, program: other })])
      expect([a.isNew, b.isNew].toSorted()).toEqual([false, true])
      expect(a.runId).toBe(b.runId)
      expect([a.cameAs, b.cameAs].filter((one) => one !== undefined)).toEqual([1])
    }
    expect(await area.runs()).toBe(12)
  })

  test('the other mailbox stands only in its copy: one run has it, and when that one is read first, a run begins with what is written to us', async () => {
    await area.activate(both())
    const ours = await runOf('service', { more: { from: 'dora@kunde.test', inCopy: false } })
    expect(await mail('info', { more: { from: 'dora@kunde.test', inCopy: true } })).toEqual(joins(ours))
    // whoever works with this one leaves what it asks for, because it is written to somebody else
    const copy = await runOf('info', { more: { from: 'eva@kunde.test', inCopy: true } })
    expect(await runOf('service', { more: { from: 'eva@kunde.test', inCopy: false } })).not.toBe(copy)
  })

  test('somebody presses "Send" on the form three times: one run has it. Later than two minutes a run begins, and it hears of the one before', async () => {
    await area.activate(both('', { again: '{ ignore: [order] }', more: '    email: { type: string, maxLength: 200 }\n' }))
    let press = 0
    const send = (more: JsonObject = {}) => area.event(area.signed({ order: `press ${(press += 1)}`, note: TEXT, email: 'hal@kunde.test', ...more })) as Promise<{ runId: string; isNew: boolean; cameAs?: number }>
    const first = await send()
    await area.clock.advance(20_000)
    expect(await send()).toMatchObject(joins(first.runId))
    await area.clock.advance(30_000)
    expect(await send()).toMatchObject(joins(first.runId, 2))
    expect((await send({ note: TEXT.replace('a new one', 'two new ones') })).isNew).toBe(true)
    await area.clock.advance(3 * MINUTE)
    const later = await send()
    expect([later.isNew, (await before(later.runId))?.runId]).toEqual([true, first.runId])
  })

  test('the form of the website writes to both of them: it is the letter of whoever has filled it in, and not one of a program', async () => {
    await area.activate(both())
    const form = (email: string) => ({ from: 'Lamps <noreply@website.test>', isAutomatic: true, text: `Name: Anna Weber\nEmail: ${email}\n\n${TEXT}` })
    const first = await runOf('service', { more: form('fay@kunde.test') })
    expect(await mail('info', { more: form('fay@kunde.test') })).toEqual(joins(first))
    expect((await mail('info', { more: form('gus@kunde.test') })).isNew).toBe(true)
  })

  test('a flood of the same letter over both ways, all at once: each of them gets its answer, and none of them is turned away', async () => {
    await area.activate(both())
    const other = area.newProgram()
    const answers = await Promise.all(Array.from({ length: 30 }, (_, index) => mail(index % 2 ? 'service' : 'info', { program: index % 3 ? other : area.program })))
    const runs = answers.filter(({ isNew }) => isNew).map(({ runId }) => runId)
    expect(await area.runs()).toBe(runs.length)
    // what comes over one way twice is no letter to two addresses, so there are at least as many runs as pairs, and no run has two of the same way
    expect(runs.length).toBeGreaterThanOrEqual(15)
    for (const runId of runs) expect(answers.filter((one) => one.runId === runId).length).toBeLessThanOrEqual(2)
  })

  test('a letter that says anything else begins a run, and so does one of somebody else', async () => {
    await area.activate(both())
    await runOf('service')
    for (const more of [{ text: TEXT.replace('a new one', 'my money') }, { subject: 'Order 4711' }, { files: [{ file: 'f-1', name: 'lamp.jpg', size: 10 }] }, { from: 'ben@kunde.test' }, { isAutomatic: true }, { text: 'Please call me.' }] as JsonObject[]) expect([more, (await mail('info', { more })).isNew]).toEqual([more, true])
    expect(await area.runs()).toBe(7)
  })

  test('over the same way a second time: a run begins, as with everything that a program sends again and again, and its agents hear of the one before', async () => {
    await area.activate(both())
    const first = await runOf('service')
    const written = area.clock.now()
    await area.clock.advance(5 * MINUTE)
    const second = await runOf('service')
    expect(await before(second)).toEqual({ runId: first, at: written })
    // and now each of the two has come over this way, so nobody knows to which of them the other mailbox belongs: to the newest that has not had it
    expect(await mail('info')).toEqual(joins(second))
    expect(await mail('info')).toEqual(joins(first))
    expect((await mail('info')).isNew).toBe(true)
  })

  test('when the first run came to nothing, the second letter begins one', async () => {
    await area.activate(both())
    for (const [index, state] of (['failed', 'canceled', 'overdue'] as const).entries()) {
      const more = { from: `anna${index}@kunde.test` }
      const first = await runOf('service', { more })
      await area.end(first, state)
      const second = await runOf('info', { more })
      expect((await before(second))?.runId).toBe(first)
    }
  })

  test('"same_letter: begin": each one begins a run, and its agents hear of the other', async () => {
    await area.activate(both(', same_letter: begin'))
    const first = await runOf('service')
    const second = await runOf('info')
    expect([(await before(first)), (await before(second))?.runId]).toEqual([null, first])
  })

  test('a case with the key of the letter: it is the same letter there too, and nobody has to read it', async () => {
    await area.activate(both('', { key: '${input.note}', again: '{ open: wait }' }))
    const first = await runOf('service')
    expect(await mail('info')).toEqual(joins(first))
    expect([(await cameTo(first)).map(({ v }) => v), await stand(first)]).toEqual([[3], { came: 1, read: 0, toRead: 0 }])
  })

  test('the person who types it in begins a run, and a new letter of the case is known again as well', async () => {
    await area.activate(both('', { key: '${input.order}' }))
    const first = await runOf('service', { name: 'case-1-of-anna' })
    expect(await area.start({ order: 'x', note: TEXT }, { by: { kind: 'person', id: 'mia' } })).toMatchObject({ isNew: true })
    // her second letter in the same talk, to both addresses
    const text = `${TEXT}\n\nAnd please send it to my neighbour.`
    const entry = (name: string, to: string): AppEntry => ({ name, at: area.clock.now(), output: { mail: to === 'service' ? 'case-1-of-anna' : 'other-key-of-info', from: 'anna@kunde.test', to: [`${to}@lamps.test`], subject: 'Broken lamp', text, older: [], files: [] } })
    const come = async (name: string, to: string) => (await area.program.starts.startByApp({ areaId: area.id, trigger: `orders.returns.${to}`, entry: entry(name, to) })).result
    expect(await come('second-1', 'service')).toEqual(joins(first))
    expect(await come('second-2', 'info')).toEqual(joins(first, 2))
    expect([(await cameTo(first)).map(({ v }) => v), await stand(first)]).toEqual([[1, 3], { came: 2, read: 0, toRead: 1 }])
  })
})

describe('later than two hours', () => {
  test('a run begins, and it knows with which run the same letter began before', async () => {
    await area.activate(both())
    const first = await runOf('service')
    const written = area.clock.now()
    await area.clock.advance(3 * HOUR)
    const letterBefore = { runId: first, at: written }
    const second = await runOf('info')
    expect([await before(first), await before(second)]).toEqual([null, letterBefore])
    expect(area.program.given.map((one) => one.letterBefore ?? null)).toEqual([null, { runId: first, at: written.toISOString() }])
    // the program that gives a run to the engine after a fall says it too
    area.program.isAway = true
    const third = await runOf('info', { minutes: -1 })
    expect((await area.inArea((tx) => listStartsToGive(tx, { runIds: [third] }))).map((one) => one.letterBefore)).toEqual([{ runId: second, at: area.clock.now() }])
  })

  test('what became of it is asked when the agent begins', async () => {
    await area.activate(both())
    const first = await runOf('service')
    const at = area.clock.now().toISOString()
    const letters = new LettersBefore({ store: world.t.store })
    expect(await letters.of(area.id, { runId: first, at })).toEqual({ at, state: 'open', endedAt: null, did: [] })
    await area.clock.advance(HOUR)
    await area.end(first)
    expect(await letters.of(area.id, { runId: first, at })).toEqual({ at, state: 'done', endedAt: area.clock.now().toISOString(), did: [] })
    expect(await letters.of(area.id, { runId: 'nobody', at })).toBeNull()
  })

  test('after thirty days, and after the data of its case is deleted, nobody knows it again', async () => {
    await area.activate(both())
    const first = await runOf('service')
    await area.end(first)
    const rows = async () => (await world.sql`select print, beside, way from letters_in where area_id = ${area.id}`) as Array<{ print: string; beside: string[]; way: string }>
    const [row] = await rows()
    expect([row!.print, row!.way, ...row!.beside].filter((one) => !/^[0-9a-f]{64}$/.test(one))).toEqual([])
    const { caseId } = (await area.inArea((tx) => cameAgainOf(tx, first)))!
    await deletePersonalData({ store: world.t.store, clock: area.clock, keys: KEYS }, area.id, caseId, { actor: { kind: 'person', id: 'olga' }, reason: 'Anna asked for it.' })
    expect(await rows()).toEqual([])
    const second = await runOf('info')
    expect(await before(second)).toBeNull()
    await area.clock.advance(LETTERS_KEPT_MS + HOUR)
    expect(await before(await runOf('info'))).toBeNull()
    await area.inArea((tx) => deleteOldLettersIn(tx, new Date(area.clock.now().getTime() - LETTERS_KEPT_MS)))
    expect(await rows()).toHaveLength(1)
  })
})
