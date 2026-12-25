/**
 * What the customer's own systems get when somebody went back to this version (#1533): the events that the newer one wrote hold nothing up,
 * whatever is in them, and what comes after them comes as always.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type Clock, RUN_EVENTS, type RunScope } from '../../contracts/index.ts'
import { finished, type RecordWorld, recordWorld, step } from '../../record/__tests__/db.ts'
import { type NewerVersion, newerVersion } from '../../record/testing/index.ts'
import { countUnsent, listEventCounts, putReceivers, type ReceiverName } from '../../store/index.ts'
import { eventCounter, Follower, type Receiver, recordStream, traces } from '../index.ts'
import { startReceiver, type TestReceiver } from '../testing/index.ts'

let w: RecordWorld
let newer: NewerVersion
let receiver: TestReceiver
let run: RunScope
beforeAll(async () => {
  w = await recordWorld()
  newer = await newerVersion({ store: w.t.store, sql: w.sql, keys: w.keys, clock: w.clock })
})
afterAll(() => w?.drop())
beforeEach(async () => {
  receiver = startReceiver()
  run = await w.newRun()
})
afterEach(() => receiver.stop())

const TYPES = Object.keys(RUN_EVENTS)
/** Every type of today in a form of tomorrow that has nothing of what is in it today, a type of tomorrow, and events of today around them. */
async function wrote(): Promise<number> {
  await w.record.append(step(run, 'read'))
  for (const type of TYPES) await newer.write(run, { type, v: 99, fields: { made: 'other' }, personal: { words: 'Ada Example' } })
  await newer.write(run, { type: 'weather.asked', v: 1, fields: { town: 'Exampletown' }, more: 'on a train' })
  w.clock.at += 1000
  await w.record.append(finished(run, 'read', 'done'))
  return TYPES.length + 3
}
const target = () => ({ url: receiver.url, headers: {}, tls: {} })
async function send(name: ReceiverName, make: (salt: Uint8Array) => Receiver): Promise<number> {
  const put = (names: ReceiverName[]) => w.t.store.asAdministrator((tx) => putReceivers(tx, names, w.clock.now()))
  await put([])
  const { salt } = (await put([name])).get(name)!
  const count = await wrote()
  const failed: unknown[] = []
  const note = (err: unknown) => void failed.push(err)
  const follower = new Follower({ store: w.t.store, clock: w.clock as unknown as Clock, program: 'program-1', receiver: make(salt), onAway: note, onBack: () => {}, onGivenUp: note, onError: note })
  expect(await follower.sendAll()).toBe(true)
  expect(failed).toEqual([])
  expect(await w.t.store.asAdministrator(countUnsent)).toMatchObject([{ receiver: name, events: 0 }])
  return count
}

test('the stream of the record has every event, as it was written', async () => {
  const count = await send('record', () => recordStream({ store: w.t.store, to: { kind: 'https', target: target() }, keys: w.keys }))
  const lines = receiver.lines().filter((line) => line.kind === 'run-event')
  expect(lines.map(({ number }) => number)).toEqual(Array.from({ length: count }, (_, at) => at + 1))
  expect(lines.map(({ formNotKnown }) => formNotKnown ?? false)).toEqual([false, ...Array.from({ length: count - 2 }, () => true), false])
  expect(lines[1]!.event).toEqual({ type: TYPES[0]!, v: 99, made: 'other', words: 'Ada Example' })
  expect(lines.at(-2)!.event).toEqual({ type: 'weather.asked', v: 1, town: 'Exampletown' })
  expect(lines.at(-1)!.event).toMatchObject({ type: 'step.finished', output: 'done' })
})

test('without the keys, the stream says that the personal data of these events was left out', async () => {
  await send('record', () => recordStream({ store: w.t.store, to: { kind: 'https', target: target() }, keys: null }))
  const lines = receiver.lines().filter((line) => line.formNotKnown === true)
  expect(JSON.stringify(lines)).not.toContain('Ada')
  expect(lines.filter(({ personalData }) => personalData === 'left out')).toHaveLength(TYPES.length)
})

test('the traces and the numbers have what this version knows', async () => {
  await send('traces', (salt) => traces({ store: w.t.store, target: target(), service: { version: '1.2.3', instance: 'program-1' }, keys: w.keys, salt, onRefused: () => {} }))
  const spans = receiver.lines().flatMap((body) => body.resourceSpans[0].scopeSpans[0].spans as Array<{ name: string; startTimeUnixNano: string; endTimeUnixNano: string }>)
  const last = spans.at(-1)!
  expect([last.name, Number(BigInt(last.endTimeUnixNano) - BigInt(last.startTimeUnixNano)) / 1e6]).toEqual(['step read', 1000])
  expect(JSON.stringify(spans)).not.toContain('Ada')

  run = await w.newRun()
  await send('metrics', () => eventCounter(w.t.store))
  const counts = await w.t.store.inArea('finance', (tx) => listEventCounts(tx))
  expect(counts.length).toBeGreaterThan(0)
  expect(counts.every(({ value }) => Number.isFinite(value))).toBe(true)
})
