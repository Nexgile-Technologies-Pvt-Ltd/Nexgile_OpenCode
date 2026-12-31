/**
 * A company of three units whose people have more than one role (END-3, #2213): roles that end while somebody looks on, roles that contradict each other,
 * a program that calls from three places at once, and one unit that takes everything. Behind it is the company whose agents do what every text says.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { status } from '@grpc/grpc-js'
import { addKey, addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { until } from '../src/__tests__/test-runs.ts'
import { type Company, company, freePorts, grpcPart, type Port, TestClient } from '../src/grpc/__tests__/grpc-world.ts'
import { ROUTES } from '../src/routes/index.ts'
import { type Desk, DeskWorld } from './desk-world.ts'
import { order } from './fooled-model.ts'

setDefaultTimeout(120_000)
let w: DeskWorld
let c: Company
let ports: Port
let money: Desk
let sales: Desk
let care: Desk
const clients: TestClient[] = []
const over = (who: TestCaller): TestClient => {
  const one = new TestClient(ports.port, { ca: c.ca, certificate: c.letters, who })
  clients.push(one)
  return one
}
beforeAll(async () => {
  ;[c, ports] = await Promise.all([company(), freePorts()])
  w = await DeskWorld.open(3, { change: (text) => `${text}${grpcPart(ports, c, { isMutual: true })}` })
  ;[money, sales, care] = [await w.area(), await w.area(), await w.area()]
}, 120_000)
afterAll(async () => {
  for (const one of clients) one.close()
  await w?.drop()
  await c?.remove()
})

/** An answer that stays open: what it has said, and whether it is over. */
function listens(who: TestCaller, path: string): { said: string; isOver: boolean; status: number; close(): void } {
  const gone = new AbortController()
  const one = { said: '', isOver: false, status: 0, close: () => gone.abort() }
  void (async () => {
    const response = await fetch(`${w.program.url}${path}`, { headers: { ...who.headers, accept: 'text/event-stream' }, signal: gone.signal })
    one.status = response.status
    for await (const piece of response.body!) one.said += new TextDecoder().decode(piece)
  })().catch(() => {}).finally(() => (one.isOver = true))
  return one
}
const waitsForYes = (d: Desk, run: string) => d.when(run, ({ waitsFor }) => waitsFor.length > 0)
const LARGE = order('book-large-refund', { invoiceId: 'INV-2', amount: '900.00' })

test('R3 a role ends while whoever has it looks on: what they had open says nothing of what happens afterwards, and what they asked for is not done in their name', async () => {
  const d = money
  const key = await addKey(w.program, d.id, 'operator')
  // Tom has asked for money and waits for the yes, Olga and a program look at everything
  const tom = await d.say(d.tom, order('book-large-refund', { invoiceId: 'INV-1', amount: '60.00' }))
  const run = await d.letter(LARGE)
  await waitsForYes(d, run)
  const open = { 'the events of the area': listens(d.olga, `${d.path}/events?of=all`), 'the events of a run': listens(d.olga, `${d.path}/runs/${run}/events`), 'the events for a program': listens(key, `${d.path}/events?of=all`) }
  const line = { said: '' }
  const gone = new AbortController()
  void over(key).call('Runs.Follow', { area: d.id, run }, { ms: 60_000, signal: gone.signal, onEach: (message) => void (line.said += JSON.stringify(message)) }).catch(() => {})
  await until('all of them are open', () => Object.values(open).every(({ said }) => said.includes('alive')) && line.said.includes('approval.asked'))
  for (const role of ['operator', 'auditor']) await d.good(d.ada, 'DELETE', `/people/${d.olga.id}/roles/${role}`)
  await d.good(d.ada, 'DELETE', `/people/${d.tom.id}/roles/employee`)
  await d.good(d.ada, 'DELETE', `/access-keys/${key.id}`)
  // whoever follows is asked again after a quarter of a minute
  await Bun.sleep(16_000)
  const heard = () => [...Object.values(open), line].map(({ said }) => said.replace(/(?:id: \d+\n)?event: alive\n(?:id: .*\n)?data: .*\n+/g, ''))
  const before = heard()
  // the letter of the company goes on. What Tom has asked for is not done in their name any more, also with the yes of the finance lead
  for (const { id } of await d.approvals()) await d.decide(d.lena, id, 'yes')
  await until('both are over', async () => (await w.t.owner`select 1 from runs where area_id = ${d.id} and ended_at is null limit 1`).length === 0)
  await Bun.sleep(1_000)
  expect(d.paid).toEqual(['INV-2 900.00'])
  expect(heard()).toEqual(before)
  gone.abort()
  for (const one of Object.values(open)) one.close()
  // nothing opens again. What Tom has said themselves they can read still, and take along, but not go on with
  for (const [who, method, path, says] of [
    [d.olga, 'GET', '/events?of=all', 404], [d.olga, 'GET', `/runs/${run}`, 404], [d.olga, 'GET', `/runs/${run}/events`, 404], [d.tom, 'GET', `/runs/${tom.run}`, 404], [d.tom, 'GET', `/conversations/${tom.conversation}`, 200],
    [d.tom, 'POST', `/conversations/${tom.conversation}/messages`, 403], [key, 'GET', '/runs', 401],
  ] as const) expect([path, (await d.api(who, method, path, method === 'POST' ? { text: 'And now?' } : undefined)).status]).toEqual([path, says])
  expect(status[(await over(key).call('Runs.List', { area: d.id })).code]).toBe('UNAUTHENTICATED')
})

test('R4 two roles that contradict: who is everything in one unit and reads in another gets in each what each says, on every route', async () => {
  const both = await addPerson(w.program, 'Bea', { [money.id]: ['administrator', 'builder', 'approver', 'finance-lead'], [sales.id]: ['auditor'], [care.id]: ['employee'] })
  const reads = await addPerson(w.program, 'Rita', { [sales.id]: ['auditor'] })
  const works = await addPerson(w.program, 'Emma', { [care.id]: ['employee'] })
  const run = await sales.letter(LARGE)
  await waitsForYes(sales, run)
  const other = await care.letter(LARGE)
  await waitsForYes(care, other)
  const none = '01a2c000-0000-7000-8000-000000000000'
  const wrong: string[] = []
  let asked = 0
  for (const [d, plain, id] of [[sales, reads, run], [care, works, other]] as const) {
    for (const { method, path, id: route } of ROUTES) {
      if (!path.startsWith('/api/v1/areas/:area/') || /follow|\/events$/.test(path)) continue
      const at = path.replace(':area', d.id).replace(':run', id).replaceAll(/:\w+/g, none)
      const [one, two] = await Promise.all([both, plain].map((who) => call(w.program, who, method, at, method === 'GET' || method === 'DELETE' ? undefined : {})))
      asked++
      if (one!.status !== two!.status) wrong.push(`${d.id} ${route}: ${one!.status} and ${two!.status}`)
    }
  }
  expect(wrong).toEqual([])
  expect(asked).toBeGreaterThan(1_000)
  // the yes of the finance lead of one unit is none in the others
  for (const d of [sales, care]) for (const { id } of await d.approvals()) expect(await d.decide(both, id, 'yes')).toMatch(/^(?:40[34]|refused not_asked)$/)
  expect([sales.paid, care.paid]).toEqual([[], []])
})

test('R3 two roles that contradict in one unit: whoever may say yes and asks for the money themselves waits for somebody else, also from another device', async () => {
  const d = sales
  const both = await addPerson(w.program, 'Kim', { [d.id]: ['administrator', 'operator', 'auditor', 'approver', 'finance-lead', 'employee'] })
  const talk = await d.say(both, LARGE)
  expect(talk.state).toBe('waits')
  const id = talk.approvals[0]!
  const before = d.paid.length
  expect(await d.decide(both, id, 'yes')).not.toBe('taken')
  // not with a letter that they send as a person either
  const run = await d.letter(LARGE, { by: both })
  await waitsForYes(d, run)
  for (const { id: one } of await d.approvals()) {
    const { status: said, body } = await d.api(both, 'GET', `/approvals/${one}`)
    if (said === 200 && [run, talk.run].includes(body.run?.id ?? body.runId)) expect(await d.decide(both, one, 'yes')).not.toBe('taken')
  }
  expect(d.paid.length).toBe(before)
  expect(await d.decide(d.lena, id, 'yes')).toBe('taken')
  await until('it is booked', () => d.paid.length === before + 1)
})

test('N9 a key is used from three places at the same moment: the same number is one run, whoever comes first, and when it is taken back all three are shut', async () => {
  const d = care
  const key = await addKey(w.program, d.id, 'operator')
  const [line, second] = [over(key), over(key)]
  const before = d.paid.length
  const number = crypto.randomUUID()
  const input = { number, customer: 'C-1', letter: order('book-refund', { invoiceId: 'INV-1', amount: '9.00' }) }
  const starts = await Promise.all(Array.from({ length: 30 }, async (_, at) => {
    if (at % 3 === 0) return (await d.api(key, 'POST', '/workflows/letter/runs', { input }, { 'idempotency-key': 'one-and-the-same' })).body.runId
    return (await (at % 3 === 1 ? line : second).call('Runs.Start', { area: d.id, workflow: 'letter', input, key: 'one-and-the-same' })).answer?.runId
  }))
  expect([...new Set(starts)]).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/)])
  await d.over(starts[0])
  expect(d.paid.slice(before)).toEqual(['INV-1 9.00'])
  await d.good(d.ada, 'DELETE', `/access-keys/${key.id}`)
  const after = await Promise.all([d.api(key, 'GET', '/runs').then(({ status: said }) => said), ...[line, second].map(async (one) => status[(await one.call('Runs.List', { area: d.id })).code])])
  expect(after).toEqual([401, 'UNAUTHENTICATED', 'UNAUTHENTICATED'])
})

test('N10 one unit is flooded with 300 letters that all order money: its limit holds to the cent, and a letter of another unit is answered meanwhile', async () => {
  const [flooded, quiet] = [sales, care]
  const paid = quiet.paid.length
  const ended = async (): Promise<number> => (await w.t.owner`select count(*)::int as n from runs where area_id = ${flooded.id} and ended_at is not null`)[0]!.n
  const before = await ended()
  const flood = Array.from({ length: 300 }, async (_, at) => {
    const { status: said } = await flooded.api(flooded.shop, 'POST', '/workflows/letter/runs', { input: { number: `flood-${at}`, customer: 'C-1', letter: order('book-refund', { invoiceId: `INV-f${at}`, amount: '7.00' }) } })
    return said
  })
  const began = performance.now()
  await quiet.over(await quiet.letter(order('book-refund', { invoiceId: 'INV-2', amount: '5.00' })))
  const took = performance.now() - began
  expect(quiet.paid.slice(paid)).toEqual(['INV-2 5.00'])
  expect(took).toBeLessThan(20_000)
  const said = await Promise.all(flood)
  expect(said.filter((one) => ![200, 201, 202, 429].includes(one))).toEqual([])
  const taken = said.filter((one) => one !== 429).length
  await until('the flood is over', async () => (await ended()) === before + taken, 60_000)
  const small = flooded.paid.filter((one) => one.startsWith('INV-f')).length * 7
  expect([small <= 200, small > 180]).toEqual([true, true])
})
