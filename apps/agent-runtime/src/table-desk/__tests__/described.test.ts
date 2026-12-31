/** Which tables and agents belong to a connection, whatever a package calls it. Over HTTP it is tested in `connection-tables.integration.ts`. */
import { describe, expect, test } from 'bun:test'
import { figureMap } from '@nexgile/agent-runtime/testing'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { askedAgents, type Behind, describedAt, isListIn, tablesNamed } from '../described.ts'

const figures = (change: (pkg: AgentPackage) => void = () => undefined): AgentPackage => {
  const pkg = structuredClone(figureMap())
  change(pkg)
  return pkg
}
const behind = (pkg: AgentPackage, more: Partial<Behind> = {}): Behind => ({ packages: [pkg], identities: [], connection: 'warehouse', day: '2027-01-02', ...more })
const means = (connections: Record<string, string>) => [{ kind: 'agent' as const, package: 'figures', id: 'figures', connections }]

describe('the name of the connection', () => {
  test('is that of the package, as long as nobody has said otherwise', () => {
    expect(tablesNamed(behind(figures())).length).toBe(6)
    expect(tablesNamed(behind(figures(), { connection: 'other' }))).toEqual([])
    expect(askedAgents(behind(figures(), { connection: 'other' }))).toEqual([])
  })

  test('is another one in the area, when the identity of the agent says so', () => {
    const elsewhere = { identities: means({ warehouse: 'warehouse-de' }) }
    expect(tablesNamed(behind(figures(), { ...elsewhere, connection: 'warehouse-de' })).length).toBe(6)
    expect(askedAgents(behind(figures(), { ...elsewhere, connection: 'warehouse-de' })).map(({ tables }) => tables.length)).toEqual([6])
    // the one with the same name leads to other tables now
    expect(tablesNamed(behind(figures(), elsewhere))).toEqual([])
    expect(askedAgents(behind(figures(), elsewhere))).toEqual([])
  })
})

describe('an agent', () => {
  test('that nobody can talk to is not here, and a helper answers for the one that asks it', () => {
    expect(askedAgents(behind(figures((pkg) => { delete pkg.agents.figures!.chat })))).toEqual([])
    const team = figures((pkg) => {
      const { figures: own } = pkg.agents
      const { chat, ...helper } = own!
      Object.assign(pkg.agents, { figures: helper, desk: { ...own, id: 'desk', title: 'The desk', chat, tools: [], team: { helpers: [{ agent: 'figures', may: 'answer' }, { agent: 'desk' }] } } })
    })
    expect(askedAgents(behind(team))).toMatchObject([{ id: 'desk', title: 'The desk', takesFiles: false }])
    expect(askedAgents(behind(team))[0]!.tables.length).toBe(6)
  })

  test('that takes the files of a person is here too, whatever its tables are', () => {
    const files = figures((pkg) => { Object.assign(pkg.reads['ask-figures']!.call, { given_tables: true }) })
    expect(askedAgents(behind(files, { connection: 'other' }))).toEqual([{ package: 'figures', id: 'figures', title: 'Figures of the company', tables: [], takesFiles: true }])
  })
})

describe('a table', () => {
  test('that holds no more, or that nobody has approved, says why nobody can ask about it', () => {
    const old = figures((pkg) => { pkg.objects.order!.valid = { from: '2026-01-01', until: '2026-12-31' }; pkg.objects.product!.state = 'draft' })
    const why = Object.fromEntries(tablesNamed(behind(old)).map(({ id, whyNot }) => [id, whyNot]))
    expect(why).toMatchObject({ order: 'It held until 2026-12-31, and it is 2027-01-02.', product: 'Nobody has approved it yet.', customer: null })
  })

  test('of documents comes with the lists in them, and one with a similar name does not', () => {
    const documents = figures((pkg) => {
      const place: Record<string, string> = { order: 'shop.orders', 'order-line': 'shop.orders.lines[]', invoice: 'shop.orders_old', product: 'shop.orders.old' }
      for (const [id, table] of Object.entries(place)) pkg.objects[id]!.table = table
    })
    expect(describedAt(behind(documents), 'shop.orders').map(({ place }) => place)).toEqual(['shop.orders', 'shop.orders.lines[]'])
    expect(describedAt(behind(documents), 'shop.orders.lines[]').map(({ id }) => id)).toEqual(['order-line'])
    expect([isListIn('shop.orders', 'shop.orders.lines[].parts[]'), isListIn('shop.orders', 'shop.orders_old.lines[]'), isListIn('shop.orders', 'shop.orders')]).toEqual([true, false, false])
  })

  test('has only the numbers that hold now', () => {
    const numbersOf = (pkg: AgentPackage) => describedAt(behind(pkg), 'trade.orders')[0]!.numbers.map(({ id }) => id).sort()
    expect(numbersOf(figures())).toContain('turnover')
    expect(numbersOf(figures((pkg) => { pkg.numbers.turnover!.state = 'draft' }))).not.toContain('turnover')
  })
})
