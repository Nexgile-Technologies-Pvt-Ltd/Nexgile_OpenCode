/**
 * Our agents ask the agent of another company (OPN-3), in the real program: over the routes, with the engine, the ledger, the follower and the
 * made-up freight agent, which refuses what the documents of A2A refuse.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { dayAhead } from '../../../../infra/dev/fake-apps/a2a/shipments.ts'
import { CALLS_PATH } from '../other-agents-part.ts'
import type { Program } from '../program.ts'
import { addPerson, NOBODY, type TestCaller } from './callers.ts'
import { type Api, apiOf, asksFreight, beginRun, eventsOf, type ParcelsWorld, parcelsWorld, runWhen } from './parcels-world.ts'

setDefaultTimeout(120_000)

let w: ParcelsWorld
let program: Program
let api: Api
/** Olga starts runs, Lena answers for shipping, Ada sees everything in the area, and Sam works in another one. */
let olga: TestCaller
let lena: TestCaller
let ada: TestCaller
let sam: TestCaller
let count = 0

beforeAll(async () => {
  w = await parcelsWorld({ settings: { call_back: true } })
  program = await w.start()
  await w.install(program)
  api = apiOf(program)
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  lena = await addPerson(program, 'Lena', { finance: ['shipping-lead'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'auditor'] })
  sam = await addPerson(program, 'Sam', { sales: ['administrator', 'operator', 'auditor'] })
}, 120_000)
afterAll(async () => {
  await w?.drop()
})
beforeEach(async () => {
  w.apps.reset()
  await w.apps.do('a2a', 'card', { sign_in: 'key' })
  w.model.script = asksFreight('88213')
})
afterEach(() => expect(w.t.lines.filter(({ level }) => level === 'error')).toEqual([]))

const questionId = () => `Q-${++count}`
const parcel = (question: string, number?: string) => beginRun(api, olga, 'parcel', { questionId: questionId(), question, ...(number && { number }) })
const look = (number: string) => beginRun(api, olga, 'look', { questionId: questionId(), number })
const today = new Date()
/** The other agent takes no day that is over, so a fixed one is right only until it comes. */
const weeksAhead = (weeks: number): string => dayAhead(today, 7 * weeks)
const move = (number = '88213', day = weeksAhead(1)) => beginRun(api, olga, 'move', { questionId: questionId(), number, day })
const typesOf = (events: ReadonlyArray<{ type: string }>, start: string) => events.filter(({ type }) => type.startsWith(start)).map(({ type }) => type)
const waitFor = async (runId: string, about: string) => (await runWhen(api, olga, runId, (run) => run.waitsFor.some((one: { about: string }) => one.about === about))).waitsFor.find((one: { about: string }) => one.about === about)
/** Lena says yes to what the run asks. */
const approve = async (runId: string) => expect((await api(lena, 'POST', `/approvals/${(await waitFor(runId, 'approval')).id}/decide`, { answer: 'yes' })).status).toBe(200)
const endRun = async (id: string) => expect((await api(olga, 'POST', '/stops', { covers: 'run', id, form: 'end', reason: 'Enough' })).status).toBe(201)
/** The last task that is an order. */
const orders = () => w.tasks().filter(({ asked }) => asked[0]!.words.startsWith('Please deliver'))
const ordered = () => orders().at(-1)!
/** The other company does it, and its agent says so. */
async function doneThere(number: string, day: string): Promise<void> {
  await w.apps.do('a2a', 'shipment', { number, day })
  await w.apps.do('a2a', 'go_on', { task: ordered().id, state: 'completed', text: `Shipment ${number} comes on ${day}.`, data: { number, day } })
}

describe('an agent of ours', () => {
  test('asks, answers what it is asked back, and goes on with the answer and the file that came', async () => {
    const runId = await parcel('Where is my parcel? Send me the delivery note too.')
    expect(await runWhen(api, olga, runId)).toMatchObject({ state: 'done', error: null })
    const events = await eventsOf(api, ada, runId)
    expect(events.filter(({ type }) => type.startsWith('other_agent.')).map(({ type, turn, text, state, files }) => [type, turn, text, state ?? null, files ?? null])).toEqual([
      ['other_agent.told', 1, 'Where is my parcel? Send me the delivery note too.', null, null],
      ['other_agent.answered', 1, 'Which shipment is it? Please give me the number: five digits, on the label.', 'input_required', []],
      ['other_agent.told', 2, '88213', null, null],
      ['other_agent.answered', 2, expect.stringMatching(/^Shipment 88213 is in Linz, on the way\. It comes on \d{4}-\d\d-\d\d\.$/), 'completed', ['delivery-note-88213.pdf']],
    ])
    // both texts belong to one task over there
    expect(w.tasks().map(({ state, asked }) => [state, asked.map(({ words }) => words)])).toEqual([['TASK_STATE_COMPLETED', ['Where is my parcel? Send me the delivery note too.', '88213']]])
    const came = events.find(({ type }) => type === 'file.came')
    expect(came).toMatchObject({ connection: 'freight', name: 'delivery-note-88213.pdf', mediaType: 'application/pdf', field: 'ask-freight.files.1' })
    const { body } = await api(ada, 'GET', `/runs/${runId}/files`)
    expect(body.files).toEqual([expect.objectContaining({ id: came.file, name: 'delivery-note-88213.pdf' })])
    // the model has heard a number of the file, and never its bytes
    expect(JSON.stringify(events.filter(({ type }) => type === 'action.done'))).toContain(came.file)
  })
})

describe('what takes longer than a call', () => {
  test('an order waits for days without a line to the other agent, says what it waits for, and goes on as soon as that one calls', async () => {
    await w.next('never_finished')
    const runId = await move()
    await approve(runId)
    expect(await waitFor(runId, 'agent')).toMatchObject({ name: 'Freight agent', key: 'freight', role: null, people: [], since: expect.any(String), until: expect.any(String) })
    await until(async () => ordered().lines === 0)
    expect(w.tasks()).toMatchObject([{ state: 'TASK_STATE_WORKING', call_backs: [{ url: expect.stringMatching(new RegExp(`${CALLS_PATH}/finance\\.[0-9a-f-]{36}$`)) }] }])
    // the follower has looked and will look again in minutes, so that whoever goes on at once was called
    await w.t.owner`update a2a_talks set look_at = now() + interval '1 hour' where state = 'at_work'`
    await doneThere('88213', weeksAhead(1))
    expect(await runWhen(api, olga, runId, undefined, 15_000)).toMatchObject({ state: 'done', error: null, waitsFor: [] })
    expect(orders()).toHaveLength(1)
    const events = await eventsOf(api, ada, runId)
    expect(events.filter(({ type, skill, state }) => type === 'action.done' || skill === 'change-delivery-day' || state === 'completed').map(({ type }) => type)).toEqual(['other_agent.told', 'other_agent.answered', 'other_agent.answered', 'action.done'])
  })

  test('a word of the other agent alone is no proof: what the shipment does not show has not happened', async () => {
    await w.next('never_finished')
    const runId = await move('88214', weeksAhead(2))
    await approve(runId)
    await waitFor(runId, 'agent')
    await w.apps.do('a2a', 'go_on', { task: ordered().id, state: 'completed', text: 'Moved, trust me.', data: { number: '88214', day: weeksAhead(2) } })
    await until(async () => typesOf(await eventsOf(api, ada, runId), 'other_agent.answered').length > 1)
    expect(typesOf(await eventsOf(api, ada, runId), 'action.done')).toEqual([])
    await endRun(runId)
  })

  test('the program stops and starts again: the task is found again, and nothing is asked twice', async () => {
    await w.next('never_finished')
    const runId = await move('88215', weeksAhead(3))
    await approve(runId)
    await waitFor(runId, 'agent')
    await program.stop()
    // the other agent calls while nobody is there
    await doneThere('88215', weeksAhead(3))
    program = await w.start()
    api = apiOf(program)
    expect(await runWhen(api, olga, runId)).toMatchObject({ state: 'done' })
    expect(orders()).toHaveLength(1)
  })
})

describe('a person stops', () => {
  test('a run that waits: the other agent hears that nobody waits any more', async () => {
    await w.next('never_finished')
    const runId = await move('88216', weeksAhead(6))
    await approve(runId)
    await waitFor(runId, 'agent')
    await endRun(runId)
    expect(await runWhen(api, olga, runId)).toMatchObject({ state: 'canceled' })
    await until(async () => ordered().state === 'TASK_STATE_CANCELED')
  })

  test('the connection: nothing leaves over it, also not the question how a task stands, until it is let go', async () => {
    await w.next('never_finished')
    const runId = await move('88213', weeksAhead(7))
    await approve(runId)
    await waitFor(runId, 'agent')
    const { body: { stop } } = await api(olga, 'POST', '/stops', { covers: 'connection', id: 'freight', form: 'pause', reason: 'They have a leak' })
    const calls = () => w.apps.log.filter(({ service }) => service === 'a2a').length
    await doneThere('88213', weeksAhead(7))
    await Bun.sleep(3_000)
    const before = calls()
    const other = await look('88213')
    await Bun.sleep(3_000)
    expect(calls()).toBe(before)
    expect((await api(olga, 'GET', `/runs/${other}`)).body.state).not.toBe('done')
    expect((await api(olga, 'DELETE', `/stops/${stop.stopId}`, { reason: 'It is closed' })).status).toBeLessThan(300)
    await w.t.owner`update a2a_talks set look_at = now() where state = 'at_work'`
    for (const id of [runId, other]) expect(await runWhen(api, olga, id)).toMatchObject({ state: 'done' })
  })
})

describe('the address at which the other agent calls', () => {
  const post = (address: string, headers: Record<string, string> = {}, body: string | null = '{}') => fetch(`${program.url}${CALLS_PATH}/${address}`, { method: 'POST', headers: { 'content-type': 'application/a2a+json', ...headers }, body })

  test('hears only whoever has the word of a task, says the same to everybody else, and reads nothing', async () => {
    await w.next('never_finished')
    const runId = await move('88213', weeksAhead(4))
    await approve(runId)
    await waitFor(runId, 'agent')
    const [{ id: talk }] = (await w.t.owner`select id from a2a_talks where run_id = ${runId}`) as [{ id: string }]
    const word = 'a'.repeat(64)
    // the made-up agent keeps the word to itself, so the test takes a word that it knows
    await w.t.owner`update a2a_talks set call_back_digest = ${new Bun.CryptoHasher('sha256').update(word).digest('hex')}, look_at = now() + interval '1 hour' where id = ${talk}`
    const refused = await Promise.all([
      post(`finance.${talk}`), post(`finance.${talk}`, { 'x-a2a-notification-token': 'b'.repeat(64) }), post(`finance.${crypto.randomUUID()}`, { 'x-a2a-notification-token': word }),
      post(`sales.${talk}`, { 'x-a2a-notification-token': word }), post(`nowhere.${talk}`, { 'x-a2a-notification-token': word }), post('%00', { 'x-a2a-notification-token': word }), post(talk, { 'x-a2a-notification-token': word }),
    ])
    const said = await Promise.all(refused.map(async (answer) => [answer.status, ((await answer.json()) as { error: { code: string; message: string } }).error.message]))
    expect(said).toEqual(Array.from({ length: 7 }, () => [401, 'Nobody here waits for this task, or the word that belongs to it is another one.']))
    const lookAt = async () => ((await w.t.owner`select look_at > now() + interval '30 minutes' as later from a2a_talks where id = ${talk}`) as [{ later: boolean }])[0].later
    expect(await lookAt()).toBe(true)
    // it lies in what it sends: only the other agent itself is asked, and there the task is still at work
    const lies = JSON.stringify({ task: { id: 'x', status: { state: 'TASK_STATE_COMPLETED' } } })
    expect((await post(`finance.${talk}`, { 'x-a2a-notification-token': word }, lies)).status).toBe(204)
    expect(await lookAt()).toBe(false)
    await Bun.sleep(1_000)
    expect(await waitFor(runId, 'agent')).toBeDefined()
    // the same word as the credentials of version 0.3, twice, and with a body that is none of ours to read
    const both = await Promise.all([post(`finance.${talk}`, { authorization: `Bearer ${word}` }, 'no JSON'), post(`finance.${talk}`, { authorization: `Bearer ${word}` }, 'x'.repeat(2_000_000))])
    expect(both.map(({ status }) => status)).toEqual([204, 204])
    await doneThere('88213', weeksAhead(4))
    await runWhen(api, olga, runId)
    // nobody waits any more
    expect((await post(`finance.${talk}`, { 'x-a2a-notification-token': word })).status).toBe(401)
  })
})

describe('a question of the other agent about an order', () => {
  test('comes to a person, and their answer goes back into the same task', async () => {
    await w.next('asks')
    const runId = await move('88215', weeksAhead(5))
    await approve(runId)
    const { id, ...who } = await waitFor(runId, 'question')
    expect(who).toMatchObject({ role: 'operator' })
    const { body: question } = await api(olga, 'GET', `/questions/${id}`)
    expect(structuredClone(question)).toMatchObject({ title: 'The system "freight" asks something back', text: expect.stringContaining('nobody here has checked them'), you: { may: true } })
    expect(JSON.stringify(question)).toContain('To which country does the shipment go?')
    // whoever leads the shipping is not asked, and somebody of another area hears nothing of it
    expect((await api(lena, 'POST', `/questions/${id}/answer`, { answer: { answer: 'At the door' } })).status).toBe(404)
    expect((await api(sam, 'GET', `/questions/${id}`)).status).toBe(404)
    const { body } = await api(olga, 'POST', `/questions/${id}/answer`, { answer: { answer: 'Austria' } })
    expect(body).toMatchObject({ outcome: 'taken', problem: null })
    expect(await runWhen(api, olga, runId)).toMatchObject({ state: 'done' })
    expect(orders()).toHaveLength(1)
    expect(ordered().asked.map(({ words }) => words)).toEqual([expect.stringContaining('88215'), 'Austria'])
  })
})

describe('a card that says something else than what was approved', () => {
  test('stops the skill in every run until the owner has read the new text and confirmed it', async () => {
    await w.apps.do('a2a', 'card', { version: '3.2', description: 'Now it also sells insurance.' })
    // an order reads the card anew each time, a question at most a minute later
    const order = await move('88213', weeksAhead(8))
    await approve(order)
    expect(await runWhen(api, olga, order)).toMatchObject({ state: 'failed', error: { code: 'tool_changed', step: 'order' } })
    const before = w.tasks().length
    const runId = await look('88213')
    expect(await runWhen(api, olga, runId)).toMatchObject({ state: 'failed', error: { code: 'tool_changed', step: 'see' } })
    expect(w.tasks()).toHaveLength(before)
    const { body: { changes } } = await api(ada, 'GET', '/tool-changes')
    expect(changes).toContainEqual(expect.objectContaining({ package: 'parcels', entry: { kind: 'read', id: 'get-shipment' }, what: 'changed', thing: 'skill', tool: 'find-shipment', connection: 'freight', owner: 'shipping-lead', mayConfirm: false }))
    const path = '/tool-changes/parcels/read/get-shipment'
    const { body: change } = await api(lena, 'GET', path)
    expect(structuredClone(change)).toMatchObject({ mayConfirm: true, after: { title: 'Find a shipment', output: expect.stringContaining('Now it also sells insurance.') } })
    expect(change.after.output).toContain('"version": "3.2"')
    // whoever is not its owner cannot, and nobody confirms a text that they have not read
    expect((await api(ada, 'POST', `${path}/confirm`, { digest: change.digest })).status).toBe(403)
    expect((await api(sam, 'GET', path)).status).toBe(404)
    expect((await api(lena, 'POST', `${path}/confirm`, { digest: `sha256:${'0'.repeat(64)}` })).status).toBe(409)
    expect((await api(lena, 'POST', `${path}/confirm`, { digest: change.digest })).status).toBe(204)
    const again = await look('88213')
    expect(await runWhen(api, olga, again)).toMatchObject({ state: 'done' })
    // what was approved holds again when the card goes back
    await w.apps.do('a2a', 'card', { version: '3.1' })
  })
})

test('nobody of another area sees anything of it, and nobody at all without a sign-in', async () => {
  const runId = await look('88213')
  await runWhen(api, olga, runId)
  for (const path of [`/runs/${runId}`, `/runs/${runId}/events`, '/tool-changes']) {
    expect((await api(sam, 'GET', path)).status).toBe(404)
    expect((await api(NOBODY, 'GET', path)).status).toBe(401)
  }
})

async function until(holds: () => Promise<boolean>): Promise<void> {
  for (const last = Date.now() + 30_000; !(await holds()); await Bun.sleep(100)) if (Date.now() > last) throw new Error('It did not come')
}
