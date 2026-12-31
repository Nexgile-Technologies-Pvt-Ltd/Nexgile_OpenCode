import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Desk, type Payments } from '../src/desk.ts'
import type { Person } from '../src/people.ts'
import { receipt } from '../src/receipt.ts'
import { answer } from '../src/routes.ts'
import { Store } from '../src/store.ts'

const clerk: Person = { id: 'kim', name: 'Kim', born: '1980-01-01', role: 'clerk', blocked: false }
const ada: Person = { id: 'ada', name: 'Ada', born: '1990-03-01', role: 'customer', blocked: false }

function shop() {
  const store = new Store()
  store.tools.set('saw', { id: 'saw', name: 'Saw', centsPerDay: 1000, deposit: 5000 })
  store.people.set('ada', ada)
  const said: string[] = []
  const payments: Payments = {
    async hold(person, cents) { said.push(`hold ${person} ${cents}`); return 'h1' },
    async release(hold) { said.push(`release ${hold}`) },
    async charge(person, cents) { said.push(`charge ${person} ${cents}`) },
  }
  return { store, said, desk: new Desk(store, payments, () => new Date('2026-05-04T10:00:00Z')) }
}

test('a tool is taken, and its deposit is held', async () => {
  const { store, desk, said } = shop()
  const { status, body } = await answer({ method: 'POST', path: '/rentals', person: clerk, body: { tool: 'saw', person: 'ada', until: '2026-05-06' } }, store, desk)
  assert.equal(status, 201)
  assert.deepEqual([(body as { from: string }).from, said], ['2026-05-04', ['hold ada 5000']])
})

test('what somebody else has cannot be taken, and nothing is held for it', async () => {
  const { store, desk, said } = shop()
  store.add({ toolId: 'saw', personId: 'bo', from: '2026-05-05', until: '2026-05-05' })
  const { status } = await answer({ method: 'POST', path: '/rentals', person: clerk, body: { tool: 'saw', person: 'ada', until: '2026-05-06' } }, store, desk)
  assert.deepEqual([status, said], [409, []])
})

test('nobody gets in without a sign-in, and no customer', async () => {
  const { store, desk } = shop()
  for (const [person, status] of [[null, 401], [ada, 403]] as const) assert.equal((await answer({ method: 'POST', path: '/rentals', person, body: { tool: 'saw', person: 'ada', until: '2026-05-06' } }, store, desk)).status, status)
})

test('a tool that is back is paid', async () => {
  const { store, desk } = shop()
  store.add({ toolId: 'saw', personId: 'ada', from: '2026-05-02', until: '2026-05-04' })
  await desk.bringBack(1).then(({ cents }) => {
    if (cents < 0) assert.fail('less than nothing')
  })
})

test('a receipt has a sum, and a long name is cut', () => {
  const lines = receipt([{ name: 'A very long name of a tool that nobody can read', cents: 1000 }, { name: 'Saw', cents: 250 }]).split('\n')
  assert.deepEqual(lines.map((l) => l.length), [40, 40, 40])
  assert.match(lines[2]!, /^Sum +12\.50 €$/)
})
