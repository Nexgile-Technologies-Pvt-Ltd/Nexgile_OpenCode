/** Which letters a start notes, so that nobody reminds their writer of money before they have an answer (#2215, docs/agents/letters-that-wait.md). What looks for them is in `gateway/__tests__/letters-that-wait.integration.ts`. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { keyedDigests } from '../../ledger/keyed-digest.ts'
import { deletePersonalData } from '../../record/index.ts'
import { deleteOldLettersWaiting, getRun, LETTERS_KEPT_MS, putConnection, sha256 } from '../../store/index.ts'
import { KEYS, StartsWorld, type TestArea, workflow } from './world.ts'

const MINUTE = 60_000
const TEXT = 'Hello,\n\nthe lamp of my order 4711-2034 came broken. Please send me a new one.\n\nKind regards\nAnna Weber'

let world: StartsWorld
let area: TestArea
beforeAll(async () => void (world = await StartsWorld.open()))
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
  await area.inArea((tx) => putConnection(tx, { name: 'service', kind: 'app', settings: { app: 'google-workspace', sign_in: 'key' }, secret: null, forTests: false, by: 'olga', at: area.clock.now() }))
  // each mail of one conversation belongs to one case
  await area.activate({
    ...workflow({
      triggers: '- { id: service, kind: app, connection: service, start: mail-came, version: "4", input: { order: "${output.conversation}", note: "${output.text}" } }\n  - { id: by-hand, kind: manual }', again: '{ open: wait }',
    }),
    'connections.yaml': 'connections:\n  service: { kind: app, app: google-workspace, title: Service, access: itself }\n',
  })
})

let count = 0
async function mail({ minutes = 0, ...more }: JsonObject & { minutes?: number } = {}): Promise<string> {
  const at = new Date(area.clock.now().getTime() - minutes * MINUTE)
  const name = `m-${(count += 1)}`
  const output = { mail: name, conversation: name, from: 'Anna Weber <anna@kunde.test>', to: ['service@lamps.test'], subject: 'Broken lamp', text: TEXT, older: [], files: [], isAutomatic: false, passesOn: false, at: at.toISOString(), signedBy: 'kunde.test', isReported: false, ...more }
  const { result, trouble } = await area.program.starts.startByApp({ areaId: area.id, trigger: 'orders.returns.service', entry: { name, at, output } })
  if (result.kind !== 'started') throw new Error(`Refused: ${result.message} ${trouble?.message}`)
  return result.runId
}
interface Row { run: string; number: number; mark: string; writer: boolean; at: Date }
const rows = async (): Promise<Row[]> => (await world.sql`select run_id as run, number, mark, is_writer as writer, written_at as at from letters_waiting where area_id = ${area.id} order by number, mark`) as Row[]
/** As the Runtime makes it. */
const markOf = (form: string): string => keyedDigests(KEYS, 'letters that wait: digest')(sha256(JSON.stringify([area.id, form])))[0]!.digest
const has = async (form: string) => (await rows()).filter(({ mark }) => mark === markOf(form)).map(({ run, number, writer }) => ({ run, number, writer }))

test('who has written it and the number of the order, each as a digest, with the time at which it was written', async () => {
  const run = await mail({ minutes: 30 })
  expect(await has('email:anna@kunde.test')).toEqual([{ run, number: 0, writer: true }])
  expect(await has('number:47112034')).toEqual([{ run, number: 0, writer: false }])
  const all = await rows()
  expect(all.every(({ mark }) => /^[0-9a-f]{64}$/u.test(mark))).toBe(true)
  expect(all[0]!.at).toEqual(new Date(area.clock.now().getTime() - 30 * MINUTE))
  // our own mailbox stands in it, and has written nothing
  expect(await has('email:service@lamps.test')).toEqual([])
})

test('a second letter for the case has its own number, and the same letter once more is none', async () => {
  const run = await mail({ conversation: 't-1' })
  await area.clock.advance(MINUTE)
  expect(await mail({ conversation: 't-1', text: 'Hello,\n\nwhere is my lamp? I have heard nothing of you.\n\nAnna' })).toBe(run)
  expect(await has('email:anna@kunde.test')).toEqual([{ run, number: 0, writer: true }, { run, number: 1, writer: true }])
})

test('what a program has written, a mail that we have only in copy, and thanks wait for no answer', async () => {
  await mail({ isAutomatic: true })
  await mail({ inCopy: true })
  await mail({ text: 'Thank you very much!', subject: 'Re: Broken lamp' })
  expect(await rows()).toEqual([])
})

test('they go with the personal data of their case, and after thirty days', async () => {
  const run = await mail()
  const { caseId } = (await area.inArea((tx) => getRun(tx, run)))!
  await area.end(run)
  await deletePersonalData({ store: world.t.store, clock: area.clock, keys: KEYS }, area.id, caseId, { actor: { kind: 'person', id: 'olga' }, reason: 'Anna asked for it.' })
  expect(await rows()).toEqual([])
  await mail()
  await area.clock.advance(LETTERS_KEPT_MS + MINUTE)
  await mail({ from: 'Ben <ben@kunde.test>' })
  await area.inArea((tx) => deleteOldLettersWaiting(tx, new Date(area.clock.now().getTime() - LETTERS_KEPT_MS)))
  expect([await has('email:anna@kunde.test'), (await has('email:ben@kunde.test')).length]).toEqual([[], 1])
})

test('a colleague passes her letter on: it is hers, and nobody reminds her of money before she has an answer', async () => {
  await world.sql`insert into people (id, issuer, subject, email, name, created_at) values ('mia-lamps', 'https://id.example.com', 'mia-lamps', 'mia@lamps.test', 'Mia', now()) on conflict do nothing`
  await world.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${area.id}, 'mia-lamps', 'operator', 'hand', 'mia-lamps', now())`
  const run = await mail({
    from: 'Eddie <eddie@lamps.test>', subject: 'Fwd: Broken lamp',
    text: `Please answer her.\n\n---------- Forwarded message ---------\nFrom: Anna Weber <anna@kunde.test>\nDate: Mon, Nov 30, 2026 at 9:12 AM\nSubject: Broken lamp\nTo: <eddie@lamps.test>\n\n${TEXT}`,
  })
  expect([await has('email:anna@kunde.test'), await has('email:eddie@lamps.test')]).toEqual([[{ run, number: 0, writer: true }], []])
})
