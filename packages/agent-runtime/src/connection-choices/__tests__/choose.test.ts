/** Which account a run works with (TOL-2, #2151): what a start gets, what it is told when it gets nothing, and what a request can say in a header. */
import { describe, expect, test } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { packageOf, workflow } from '../../triggers/testing/index.ts'
import {
  byTitle, type Chooser, choicesInHeader, choicesOfStart, choicesSchema, choicesToSee, choose, chooseBelow, type ConnectionChoices, isSameChoice, keysOf, mayChoose, openChoices, placeOfChoices, problemsOfSaid, saysWrong, usualFor, withChosen,
} from '../index.ts'

const read = (id: string, connection: string) => ({ [`ontology/reads/${id}.yaml`]: `id: ${id}\ntitle: Read\nconnection: ${connection}\ncall: { method: GET, path: /x }\ninput: { type: object, properties: { order: { type: string, maxLength: 9 } } }\noutput: { type: object, properties: { state: { type: string, maxLength: 9 } }, required: [state] }\nstate: approved\nsource: { kind: code, ref: shop }\nowner: role:shop-lead\nvalid: { from: 2026-01-01, until: null }\n` })
const step = (id: string, steps: string) => ({ [`workflows/${id}.yaml`]: workflow({ id })[`workflows/${id}.yaml`]!.replace(/^steps:$/m, `steps:\n${steps}`) })
/** `returns` reads the shop. `books` reads the ledger. `both` starts `returns` and reads the ledger. `none` calls nothing. */
const found = readPackage(packageOf({
  'connections.yaml': 'connections:\n  shop: { kind: http, access: itself }\n  ledger: { kind: http, access: itself }\n  spare: { kind: http, access: itself }\n',
  ...read('get-order', 'shop'), ...read('get-booking', 'ledger'),
  ...step('returns', '  - { id: order, title: Order, kind: read, read: get-order, with: {} }'),
  ...step('books', '  - { id: booking, title: Booking, kind: read, read: get-booking, with: {} }'),
  ...step('both', '  - { id: inner, title: Inner, kind: workflow, workflow: returns, with: { order: "1" } }\n  - { id: booking, title: Booking, kind: read, read: get-booking, with: {} }'),
  ...workflow({ id: 'none' }),
}))
if (found.package.model === null) throw new Error(JSON.stringify(found))
const model = found.package.model as AgentPackage

const ALL: ConnectionChoices = {
  orders_shop: { title: 'Shop', usual: 'north', starts: { 'orders.returns.by-hand': 'south' }, choices: { north: { title: 'North', connection: 'shop-north' }, south: { connection: 'shop-south' }, west: { connection: 'shop-west', for: { roles: ['head'], keys: ['key-1'] } } } },
  orders_ledger: { choices: { de: { connection: 'ledger-de' }, at: { connection: 'ledger-at' } } },
  // the same name in another package is another thing
  other_shop: { usual: 'x', choices: { x: { connection: 'shop-x' } } },
}
const of = (id: string) => ({ part: 'workflows' as const, id })
const anybody: Chooser = { roles: ['operator'], keys: [] }
const head: Chooser = { roles: ['head'], keys: [] }
const start = (id: string, named?: Record<string, string>, chooser: Chooser = anybody, by?: string) => choose(ALL, model, of(id), named, chooser, by)

describe('a start', () => {
  test('chooses only what its workflow comes to, also through a workflow that it starts', () => {
    const names = (id: string) => [...choicesOfStart(ALL, model, of(id)).keys()].sort()
    expect(['returns', 'books', 'both', 'none'].map(names)).toEqual([['shop'], ['ledger'], ['ledger', 'shop'], []])
  })

  test('gets what it names, else what the setting says for this start, else the usual one', () => {
    expect(start('returns', { shop: 'south' })).toEqual({ connections: { shop: { key: 'south', connection: 'shop-south' } } })
    expect(start('returns')).toEqual({ connections: { shop: { key: 'north', connection: 'shop-north' } } })
    expect(start('returns', undefined, anybody, 'orders.returns.by-hand')).toEqual({ connections: { shop: { key: 'south', connection: 'shop-south' } } })
    expect(start('returns', { shop: 'north' }, anybody, 'orders.returns.by-hand')).toEqual({ connections: { shop: { key: 'north', connection: 'shop-north' } } })
    expect(start('both', { ledger: 'de' })).toEqual({ connections: { ledger: { key: 'de', connection: 'ledger-de' }, shop: { key: 'north', connection: 'shop-north' } } })
    // where there is nothing to choose, the run says nothing: as before
    expect(start('none')).toEqual({ connections: null })
    expect(choose({}, model, of('returns'), undefined, anybody)).toEqual({ connections: null })
  })

  test('without a usual one has to say it', () => {
    expect(start('books')).toEqual({ wrong: [{ connection: 'ledger', message: 'It is not said, and this area has no usual one. You may use "at", "de".' }] })
  })

  test('hears the same for a choice that is not there and one that is for others, and never the name of that one', () => {
    const [gone, others] = [start('returns', { shop: 'gone' }), start('returns', { shop: 'west' })]
    expect(gone).toEqual(others)
    expect(others).toEqual({ wrong: [{ connection: 'shop', message: 'This choice is not there for you. You may use "north", "south".' }] })
    expect(start('returns', { shop: 'west' }, head)).toEqual({ connections: { shop: { key: 'west', connection: 'shop-west' } } })
    expect(start('returns', { shop: 'west' }, { roles: [], keys: ['key-1'] })).toEqual({ connections: { shop: { key: 'west', connection: 'shop-west' } } })
    // an administrator has written it into a schedule
    expect(start('returns', { shop: 'west' }, 'area')).toEqual({ connections: { shop: { key: 'west', connection: 'shop-west' } } })
  })

  test('hears who can help when there is no choice for this caller, and when the usual one is for others', () => {
    const only: ConnectionChoices = { orders_shop: { usual: 'west', choices: { west: { connection: 'shop-west', for: { roles: ['head'] } } } } }
    expect(choose(only, model, of('returns'), undefined, anybody)).toEqual({ wrong: [{ connection: 'shop', message: 'It is not said, and the usual one is not there for you. You may use none of the choices. Ask an administrator of the area.' }] })
  })

  test('that names something else is told so without a word of what it sent', () => {
    const odd = '<b>secret</b>'
    for (const named of [{ [odd]: 'x' }, { ledger: 'de' }, { constructor: 'x' }, { __proto__x: 'y' }] as unknown as Array<Record<string, string>>) {
      const { wrong } = start('returns', named) as { wrong: Array<{ connection: string | null; message: string }> }
      expect(wrong[0]).toEqual({ connection: null, message: 'Only "shop" can be chosen for this start.' })
    }
    expect(start('none', { shop: 'north' })).toEqual({ wrong: [{ connection: null, message: 'There is nothing to choose for this start. Leave "connections" out.' }] })
    expect(saysWrong((start('returns', { shop: 'constructor' }) as { wrong: never[] }).wrong)).toBe('"shop": This choice is not there for you. You may use "north", "south".')
  })

  test('with a thousand choices names twenty of them', () => {
    const many: ConnectionChoices = { orders_shop: { choices: Object.fromEntries(Array.from({ length: 1_000 }, (_, n) => [`c${String(n).padStart(4, '0')}`, { connection: `shop-${n}` }])) } }
    const { wrong } = choose(many, model, of('returns'), undefined, anybody) as { wrong: Array<{ message: string }> }
    expect(wrong[0]!.message).toEndWith('"c0019" and 980 more.')
    expect(choose(many, model, of('returns'), { shop: 'c0999' }, anybody)).toEqual({ connections: { shop: { key: 'c0999', connection: 'shop-999' } } })
  })
})

describe('what comes after the start', () => {
  const chosen = { shop: { key: 'old', connection: 'shop-old' } }
  test('a run inside another one works with the same, also when the choice is gone meanwhile, and with another one only when its step says so', () => {
    expect(chooseBelow(ALL, model, of('returns'), chosen, undefined, 'area')).toEqual({ connections: chosen })
    expect(chooseBelow(ALL, model, of('returns'), null, {}, 'area')).toEqual({ connections: null })
    expect(chooseBelow(ALL, model, of('both'), chosen, { ledger: 'at' }, 'area')).toEqual({ connections: { ...chosen, ledger: { key: 'at', connection: 'ledger-at' } } })
    expect(chooseBelow(ALL, model, of('returns'), chosen, { shop: 'gone' }, 'area')).toEqual({ wrong: [{ connection: 'shop', message: 'What is said for this start is none of the choices.' }] })
  })

  test('a start of an open case has to name what its run works with, or nothing', () => {
    expect([isSameChoice({ shop: 'old' }, chosen), isSameChoice({}, chosen), isSameChoice({ shop: 'north' }, chosen), isSameChoice({ ledger: 'de' }, chosen), isSameChoice({ shop: 'old' }, null)]).toEqual([true, true, false, false, false])
    expect([keysOf(chosen), keysOf(null)]).toEqual([{ shop: 'old' }, {}])
  })

  test('a choice gives no right: a name to which the agent has no access stays without one', () => {
    const accounts = new Map([['shop', 'shop']])
    expect([...withChosen(accounts, { ...chosen, ledger: { key: 'de', connection: 'ledger-de' } })]).toEqual([['shop', 'shop-old']])
    expect(withChosen(accounts, null)).toBe(accounts)
    expect([...withChosen(new Map(), chosen)]).toEqual([])
  })

  test('a try of a draft gets the usual ones, and nothing where there is none', () => {
    expect(usualFor(ALL, model, of('both'))).toEqual({ shop: { key: 'north', connection: 'shop-north' } })
    expect([usualFor(ALL, model, of('books')), usualFor(undefined, model, of('returns'))]).toEqual([null, null])
  })
})

describe('what an administrator writes for a start at which nobody is', () => {
  const said = (id: string, keys: Record<string, string[]>, by?: string) => problemsOfSaid(ALL, model, of(id), Object.fromEntries(Object.entries(keys).map(([name, list]) => [name, list.map((key, at) => ({ path: ['keys', at], key }))])), by).map(({ path, message }) => `${path.join('.')} ${message}`)
  test('is right, or each thing that is wrong stands at its place with every choice that there is', () => {
    expect([said('returns', { shop: ['north', 'west'] }), said('returns', {}), said('both', { ledger: ['de'] })]).toEqual([[], [], []])
    expect(said('returns', { shop: ['north', 'gone'] })).toEqual(['connections.shop.keys.1 is none of the choices: "north", "south", "west"'])
    expect(said('books', {})).toEqual(['connections.ledger is needed: this area has several connections as "ledger" and no usual one. Say which: "at", "de"'])
    expect(said('returns', { ledger: ['de'] })).toEqual(['connections.ledger is nothing to choose for this workflow. It has "shop"'])
  })
  test('nothing is missing for a start that the setting names', () => {
    const named: ConnectionChoices = { orders_shop: { starts: { 'orders.returns.by-hand': 'north' }, choices: { north: { connection: 'shop-north' } } } }
    expect(problemsOfSaid(named, model, of('returns'), {}, 'orders.returns.by-hand')).toEqual([])
    expect(problemsOfSaid(named, model, of('returns'), {}, 'orders.returns.from-shop')).toHaveLength(1)
  })
})

describe('the setting', () => {
  const problems = (value: unknown) => choicesSchema.safeParse(value).error?.issues.map(({ path, message }) => `${path.join('.')} ${message}`) ?? []
  test('names a usual one and starts only out of its choices, and has at least one', () => {
    expect(problems({ choices: {} })).toEqual(['choices has nothing to choose. Take the whole setting away in place of this'])
    expect(problems({ usual: 'x', starts: { 'a.b.c': 'y' }, choices: { z: { connection: 'c' } } })).toEqual(['usual is none of the choices', 'starts.a.b.c is none of the choices'])
    expect(problems({ choices: { z: { connection: 'c', for: {} } } })).toEqual(['choices.z.for names nobody. Leave it out, and everybody who may start the workflow can choose it'])
    expect(problems({ choices: { 'Not a key': { connection: 'c' } } })).toHaveLength(1)
    // an address or a key of a system has no place here
    for (const more of [{ url: 'https://other.example' }, { secret: 'x' }]) expect(problems({ choices: { z: { connection: 'c', ...more } } })).toHaveLength(1)
  })
  test('has at most a thousand', () => {
    const many = (count: number) => ({ choices: Object.fromEntries(Array.from({ length: count }, (_, n) => [`c${n}`, { connection: 'c' }])) })
    expect([problems(many(1_000)), problems(many(1_001))]).toEqual([[], ['choices has more than 1,000']])
  })
  test('shows a caller which ones are for them, by title, and the usual one only when it is', () => {
    const [shop] = choicesToSee(choicesOfStart(ALL, model, of('returns')), anybody)
    expect(shop).toMatchObject({ name: 'shop', title: 'Shop', usual: 'north', choices: [{ key: 'north', title: 'North', isForYou: true }, { key: 'south', title: 'south', isForYou: true }, { key: 'west', isForYou: false, for: { roles: ['head'], keys: ['key-1'] } }] })
    expect(openChoices(ALL.orders_shop!, anybody).map(({ key }) => key)).toEqual(['north', 'south'])
    expect([mayChoose({}, anybody), mayChoose({ for: { roles: ['head'] } }, anybody), mayChoose({ for: { roles: ['head'] } }, 'area')]).toEqual([true, false, true])
    expect(placeOfChoices('orders_shop')).toEqual({ package: 'orders', connection: 'shop' })
    const titles = ['Shop 10', 'shop 2', 'Ärzte', 'Shop 2', 'Zürich'].map((title, at) => ({ key: `k${at}`, title }))
    expect(titles.toSorted(byTitle).map(({ key }) => key)).toEqual(['k2', 'k1', 'k3', 'k0', 'k4'])
  })
})

describe('the header Nexgile-Connections', () => {
  test('names connections and their choices', () => {
    expect(choicesInHeader(' supplier = south ,ledger=de')).toEqual({ supplier: 'south', ledger: 'de' })
    expect([choicesInHeader(null), choicesInHeader(' ')]).toEqual([undefined, undefined])
  })
  test('says nothing else: not two for one name, no address, no other sign', () => {
    for (const odd of ['supplier', 'supplier=', '=south', 'supplier=south,', 'supplier=south,supplier=north', 'supplier=https://x.example', 'supplier="south"', 'Supplier=south', 'supplier=south;ledger=de', Array.from({ length: 51 }, (_, n) => `a${n}=b`).join()]) expect([odd, choicesInHeader(odd)]).toEqual([odd, null])
  })
})
