/** One sender with very many starts (`../senders.ts`): nobody else waits behind them, and above the limit of the package a person looks first. The test moves the clock. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AppEntry } from '../../contracts/index.ts'
import { deleteOldRounds, listAreaEvents, listLines, putConnection } from '../../store/index.ts'
import { listStarts } from '../list.ts'
import { SenderDesk } from '../sender-desk.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

const [MINUTE, HOUR] = [60_000, 3_600_000]
const SAID = { by: 'olga', reason: 'The camera is repaired.' }
const FROM = '    email: { type: string, maxLength: 200 }\n'

let world: StartsWorld
let area: TestArea
let desk: SenderDesk
let woken = 0
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
  woken = 0
  desk = new SenderDesk({
    store: world.t.store, clock: area.clock, onWaits: () => void woken++,
    cancel: async ({ runId }) => ((await area.run(runId)).endedAt === null ? (await area.end(runId, 'canceled'), true) : false),
  })
})
// a keeper looks after every area, so nothing of one test may wait for the next one
afterEach(async () => {
  await world.sql`update starts set given_at = now() where given_at is null`
  await world.sql`update areas set closed_at = now() where id = ${area.id}`
})

const shop = (limit: string, from = 'from: "${input.email}", ') => workflow({ triggers: `- { id: from-shop, kind: api, ${from}limit: ${limit} }\n  - { id: by-hand, kind: manual }`, more: FROM })
let number = 0
/** Something comes from this sender, a second after what came before. */
async function comes(email?: string): Promise<string> {
  await area.clock.advance(1000)
  return area.started({ order: `O-${++number}`, ...(email !== undefined && { email }) })
}
async function come(email: string, count: number): Promise<string[]> {
  const runs: string[] = []
  for (let i = 0; i < count; i++) runs.push(await comes(email))
  return runs
}
const givenTo = ({ given }: TestProgram): string[] => given.map(({ scope }) => scope.runId)
/** One run after the other begins and ends. Gives them in this order. */
async function inTurn(): Promise<string[]> {
  const before = givenTo(area.program).length
  for (let seen = -1; seen !== givenTo(area.program).length; ) {
    seen = givenTo(area.program).length
    await area.pass(200)
    for (const run of givenTo(area.program)) if ((await area.run(run)).endedAt === null) await area.end(run)
  }
  return givenTo(area.program).slice(before)
}
const held = async () => (await listStarts(world.t.store, area.id)).find(({ name }) => name === 'from-shop')!.held
const entries = async () => (await area.troubles()).filter(({ code }) => code === 'start.one_sender')

describe('the line', () => {
  test('takes one of each sender first, so nobody waits behind the many of another one', async () => {
    await area.activate(shop('{ at_once: 1 }'))
    const camera = await come('camera@warehouse.test', 6)
    const [anna, ben] = [await comes('anna@example.test'), await comes('ben@example.test')]
    const again = await comes('anna@example.test')
    expect(await inTurn()).toEqual([camera[0]!, anna, ben, camera[1]!, again, ...camera.slice(2)])
  })

  test('takes the many of one sender in their order, and at once when nobody else waits', async () => {
    await area.activate(shop('{ at_once: 4 }'))
    const camera = await come('camera@warehouse.test', 4)
    expect(await area.program.keeper.round()).toEqual({ letIn: 4, given: 4, waiting: 0 })
    expect(givenTo(area.program)).toEqual(camera)
  })

  test('lets nobody wait for ever: each further one stands an hour further back, and no more', async () => {
    await area.activate(shop('{ at_once: 1 }'))
    const camera = await come('camera@warehouse.test', 4)
    await area.clock.advance(90 * MINUTE)
    const later = [await comes('anna@example.test'), await comes('ben@example.test')]
    // the second one of the camera came as if an hour later, and that was before Anna
    expect(await inTurn()).toEqual([camera[0]!, camera[1]!, ...later, camera[2]!, camera[3]!])
  })

  test('knows a sender however they are written, and no two that are not the same', async () => {
    await area.activate(shop('{ at_once: 1 }'))
    const camera = [await comes('camera@warehouse.test'), await comes('Camera 4 <CAMERA@Warehouse.test>'), await comes(' camera@warehouse.test ')]
    const other = await comes('camera2@warehouse.test')
    expect(await inTurn()).toEqual([camera[0]!, other, camera[1]!, camera[2]!])
  })

  test('stays as it was where nobody knows the sender, and for one that the package does not ask for', async () => {
    await area.activate(shop('{ at_once: 1 }'))
    const nobody = [await comes(), await comes(), await comes()]
    expect(await inTurn()).toEqual(nobody)
    await area.activate(shop('{ at_once: 1 }', ''))
    const all = [...(await come('camera@warehouse.test', 2)), await comes('anna@example.test')]
    expect(await inTurn()).toEqual(all)
    expect((await world.sql`select 1 from start_rounds where area_id = ${area.id} and from_whom is not null`)).toHaveLength(0)
  })
})

describe('more from one sender than the package allows', () => {
  test('waits until a person has looked, everybody else goes on, and what was there is counted anew afterwards', async () => {
    await area.activate(shop('{ per_sender: 3 }'))
    const camera = await come('camera@warehouse.test', 5)
    const anna = await comes('anna@example.test')
    await area.pass(MINUTE)
    expect(givenTo(area.program).toSorted()).toEqual([...camera.slice(0, 3), anna].toSorted())
    expect(await held()).toEqual([{ runId: camera[4]!, runs: 2, since: expect.any(Date) }])
    expect((await listStarts(world.t.store, area.id)).find(({ name }) => name === 'from-shop')).toMatchObject({ line: null, limit: { perSender: 3 } })
    expect(await area.inArea(listLines)).toMatchObject([{ waiting: 0, held: 2 }])
    expect(await entries()).toEqual([{ code: 'start.one_sender', about: { trigger: 'orders.returns.from-shop' }, message: expect.stringContaining('3 times within an hour'), times: 2 }])

    expect(await desk.goOn(area.id, { triggerId: 'orders.returns.from-shop', runId: camera[3]! }, SAID)).toBe(2)
    expect(woken).toBe(1)
    await area.pass(1000)
    expect(givenTo(area.program).slice(4)).toEqual(camera.slice(3))
    expect([await held(), await entries()]).toEqual([[], []])
    // twice the same answer does nothing
    expect(await desk.goOn(area.id, { triggerId: 'orders.returns.from-shop', runId: camera[3]! }, SAID)).toBe(0)
    const next = await come('camera@warehouse.test', 4)
    await area.pass(1000)
    expect(givenTo(area.program).slice(6)).toEqual(next.slice(0, 3))
    expect(await area.inArea((tx) => listAreaEvents(tx, { limit: 50 }))).toContainEqual(expect.objectContaining({ type: 'start.sender_goes_on', details: { trigger: 'orders.returns.from-shop', run: camera[3]!, runs: 2, why: SAID.reason } }))
  })

  test('can be canceled together, and what else comes this fast is held as before', async () => {
    await area.activate(shop('{ per_sender: 2 }'))
    const camera = await come('camera@warehouse.test', 14)
    const other = await come('printer@office.test', 3)
    expect((await held()).map(({ runs }) => runs)).toEqual([12, 1])
    expect(await desk.cancel(area.id, { triggerId: 'orders.returns.from-shop', runId: camera[13]! }, SAID)).toEqual({ ended: 12, left: 0 })
    expect(await held()).toEqual([{ runId: other[2]!, runs: 1, since: expect.any(Date) }])
    expect(await entries()).toHaveLength(1)
    await area.pass(1000)
    expect(givenTo(area.program).toSorted()).toEqual([...camera.slice(0, 2), ...other.slice(0, 2)].toSorted())
    const more = await comes('camera@warehouse.test')
    expect(await held()).toContainEqual({ runId: more, runs: 1, since: expect.any(Date) })
    // an hour without any: it goes on by itself again
    await area.clock.advance(HOUR + MINUTE)
    const calm = await comes('camera@warehouse.test')
    await area.pass(1000)
    expect(givenTo(area.program)).toContain(calm)
    expect(givenTo(area.program)).not.toContain(more)
  })

  test('is exact when very many come in the same moment', async () => {
    await area.activate(shop('{ per_sender: 5 }'))
    await Promise.all(Array.from({ length: 30 }, (_, n) => area.started({ order: `S-${n}`, email: 'camera@warehouse.test' })))
    await area.pass(1000)
    expect(givenTo(area.program)).toHaveLength(5)
    expect((await held()).map(({ runs }) => runs)).toEqual([25])
  })

  test('ends as overdue when nobody has looked until its time is over', async () => {
    await area.activate(shop('{ per_sender: 1, at_once: 1 }'))
    const [first, second] = await come('camera@warehouse.test', 2)
    await area.pass(1000)
    await area.end(first!)
    await area.clock.advance(25 * HOUR)
    await area.pass(1000)
    // the engine gets it only to end it
    expect(givenTo(area.program)).toEqual([first!, second!])
    expect(await held()).toEqual([])
  })

  test('does not count what somebody tries, and forgets everybody after a day', async () => {
    await area.activate(shop('{ per_sender: 1 }'))
    await comes('camera@warehouse.test')
    await area.start({ order: 'T-1', email: 'camera@warehouse.test' }, { isTrial: true })
    expect(await held()).toEqual([])
    const kept = JSON.stringify(await world.sql`select r.*, s.held_from, s.place_at from start_rounds r join starts s on s.area_id = r.area_id and s.run_id = r.run_id where r.area_id = ${area.id}`)
    expect(kept).toContain('from_whom')
    expect(kept).not.toContain('camera')
    await area.inArea((tx) => deleteOldRounds(tx, new Date(area.clock.now().getTime() + 1)))
    expect(await world.sql`select 1 from start_rounds where area_id = ${area.id}`).toHaveLength(0)
  })

  test('knows by itself who has sent an email', async () => {
    await area.inArea((tx) => putConnection(tx, { name: 'mailbox', kind: 'app', settings: { app: 'google-workspace', sign_in: 'key' }, secret: null, forTests: false, by: 'olga', at: area.clock.now() }))
    await area.activate({
      ...workflow({ triggers: '- { id: came, kind: app, connection: mailbox, start: mail-came, version: "3", input: { order: "${output.mail}" }, limit: { per_sender: 2 } }' }),
      'connections.yaml': 'connections:\n  mailbox: { kind: app, app: google-workspace, title: Mailbox, access: itself }\n',
    })
    const mail = async (from: string): Promise<string> => {
      await area.clock.advance(1000)
      const name = `mail-${++number}`
      const entry: AppEntry = { name, at: area.clock.now(), output: { mail: name, from, isAutomatic: false } }
      const { result } = await area.program.starts.startByApp({ areaId: area.id, trigger: 'orders.returns.came', entry })
      if (result.kind !== 'started') throw new Error(JSON.stringify(result))
      return result.runId
    }
    const camera = [await mail('camera@warehouse.test'), await mail('camera@warehouse.test'), await mail('camera@warehouse.test')]
    const anna = await mail('anna@example.test')
    await area.pass(1000)
    expect(givenTo(area.program).toSorted()).toEqual([camera[0]!, camera[1]!, anna].toSorted())
    expect((await listStarts(world.t.store, area.id))[0]!.held).toEqual([{ runId: camera[2]!, runs: 1, since: expect.any(Date) }])
  })

  const forwarded = (from: string, words: string): string => `Please answer.\n\n---------- Forwarded message ---------\nFrom: <${from}>\nDate: Mon, Nov 30, 2026 at 9:12 AM\nSubject: My lamp\nTo: <eddie@shop.test>\n\n${words}`
  test.each([
    ['uses the form of a website', 'noreply@shop.test', (from: string, words: string) => `E-Mail: ${from}\n${words}`],
    ['has written what one colleague passes on', 'eddie@shop.test', forwarded],
  ])('takes everybody who %s for themselves, also where the package says who has sent it', async (_, sender, written) => {
    await world.sql`insert into people (id, issuer, subject, email, name, created_at) values ('mia-shop', 'https://id.example.com', 'mia-shop', 'mia@shop.test', 'Mia', now()) on conflict do nothing`
    await world.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${area.id}, 'mia-shop', 'operator', 'hand', 'mia-shop', now())`
    const mail = async (trigger: string, text: string): Promise<string> => {
      await area.clock.advance(1000)
      const name = `mail-${++number}`
      const entry: AppEntry = { name, at: area.clock.now(), output: { mail: name, from: sender, isAutomatic: false, text } }
      const { result } = await area.program.starts.startByApp({ areaId: area.id, trigger, entry })
      if (result.kind !== 'started') throw new Error(JSON.stringify(result))
      return result.runId
    }
    await area.inArea((tx) => putConnection(tx, { name: 'mailbox', kind: 'app', settings: { app: 'google-workspace', sign_in: 'key' }, secret: null, forTests: false, by: 'olga', at: area.clock.now() }))
    const triggers = ['', 'from: "${input.email}", '].map((from, at) => `- { id: came-${at}, kind: app, connection: mailbox, start: mail-came, version: "3", input: { order: "\${output.mail}", email: "\${output.from}", text: "\${output.text}" }, ${from}limit: { per_sender: 2 } }`.replace('"${input', '"${input'))
    await area.activate({ ...workflow({ triggers: triggers.join('\n  '), more: `${FROM}    text: { type: string, maxLength: 5000 }\n` }), 'connections.yaml': 'connections:\n  mailbox: { kind: app, app: google-workspace, title: Mailbox, access: itself }\n' })
    // the same words over both starts would be one letter
    for (const [trigger, thing] of [['orders.returns.came-0', 'lamp'], ['orders.returns.came-1', 'table']] as const) {
      const people = ['anna@example.test', 'ben@example.test', 'cleo@example.test', 'dora@example.test']
      const all: string[] = []
      for (const one of people) all.push(await mail(trigger, written(one, `Where is my ${thing}?`)))
      const again = [await mail(trigger, written('anna@example.test', `And the ${thing}?`)), await mail(trigger, written('anna@example.test', `And now the ${thing}?`))]
      await area.pass(1000)
      expect(givenTo(area.program).filter((run) => [...all, ...again].includes(run)).toSorted()).toEqual([...all, again[0]!].toSorted())
      expect((await listStarts(world.t.store, area.id)).flatMap(({ held }) => held.map(({ runId }) => runId))).toContain(again[1]!)
    }
  })

  test('holds in an area with budgets too', async () => {
    area.budgets = { all: { for: 'area', per: 'day', money: '100.00', atEnd: 'wait' } }
    await area.activate(shop('{ per_sender: 2 }'))
    const camera = await come('camera@warehouse.test', 4)
    await area.pass(1000)
    expect(givenTo(area.program)).toEqual(camera.slice(0, 2))
    await desk.goOn(area.id, { triggerId: 'orders.returns.from-shop', runId: camera[2]! }, SAID)
    await area.pass(1000)
    expect(givenTo(area.program)).toEqual(camera)
  })
})
