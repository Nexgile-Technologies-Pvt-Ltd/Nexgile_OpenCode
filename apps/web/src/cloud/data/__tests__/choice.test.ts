/** WIS-4: what somebody chooses about a database before it is saved. */
import { describe, expect, test } from 'bun:test'
import type { DataHidden } from '@nexgile/platform-client'
import { changesIn, chosenBy, isTrusted, shownOf, withAnswer, withNewName, withoutRule, withRule, withSchema, withShown, withTable, withTrust, type Choice } from '../choice'

const EMPTY: Choice = { seen: { schemas: [], tables: [] }, hidden: [], trustedViews: [] }
const CUSTOMERS = { schema: 'sales', name: 'customers' }
const ORDERS = { schema: 'sales', name: 'orders' }
const rule = (column: string, shown: DataHidden['shown'] = 'nothing', schema: string | null = null, table: string | null = null): DataHidden => ({ schema, table, column, shown })

describe('schemas and tables', () => {
  test('a table is chosen by itself, or with its schema, which takes the place of its single tables', () => {
    const one = withTable(EMPTY, CUSTOMERS, true)
    expect([chosenBy(one, CUSTOMERS), chosenBy(one, ORDERS)]).toEqual(['table', null])
    const all = withSchema(one, 'sales', true)
    expect(all.seen).toEqual({ schemas: ['sales'], tables: [] })
    expect(chosenBy(all, ORDERS)).toBe('schema')
    expect(withSchema(all, 'sales', false).seen).toEqual({ schemas: [], tables: [] })
    expect(withSchema(all, 'sales', true).seen.schemas).toEqual(['sales'])
  })

  test('taking one table out leaves the others, and names count with their capitals', () => {
    const two = withTable(withTable(EMPTY, CUSTOMERS, true), ORDERS, true)
    expect(withTable(two, CUSTOMERS, false).seen.tables).toEqual([ORDERS])
    expect(chosenBy(two, { schema: 'SALES', name: 'orders' })).toBeNull()
  })
})

describe('hidden columns', () => {
  test('a rule for one table counts more than one for every table, and nothing more than a part', () => {
    const choice = { ...EMPTY, hidden: [rule('email'), rule('EMAIL', 'behind_at', 'sales', 'customers')] }
    expect(shownOf(choice, CUSTOMERS, 'Email')).toBe('behind_at')
    expect(shownOf(choice, ORDERS, 'email')).toBe('nothing')
    expect(shownOf(choice, ORDERS, 'total')).toBeUndefined()
    expect(shownOf({ hidden: [rule('email', 'all', 'sales', 'customers'), rule('email')] }, CUSTOMERS, 'email')).toBe('all')
  })

  test('an answer that the wider rules give already makes no rule of its own', () => {
    const hidden = withShown(EMPTY, CUSTOMERS, 'phone', 'last_four')
    expect(hidden.hidden).toEqual([rule('phone', 'last_four', 'sales', 'customers')])
    expect(withShown(hidden, CUSTOMERS, 'phone', 'all').hidden).toEqual([])
    const everywhere = withRule(EMPTY, rule('email'))
    expect(withShown(everywhere, CUSTOMERS, 'email', 'all').hidden).toEqual([rule('email'), rule('email', 'all', 'sales', 'customers')])
    expect(withShown(everywhere, CUSTOMERS, 'email', 'nothing').hidden).toEqual([rule('email')])
  })

  test('a column that the database makes of a hidden one is shown only by a rule that says so', () => {
    expect(withShown(EMPTY, CUSTOMERS, 'email_lower', 'all', 'nothing').hidden).toEqual([rule('email_lower', 'all', 'sales', 'customers')])
    expect(withShown(EMPTY, CUSTOMERS, 'email_lower', 'nothing', 'nothing').hidden).toEqual([])
  })

  test('a rule is there once, whatever its capitals are, and its answer changes in its place', () => {
    const two = withRule(withRule(EMPTY, rule('email')), rule('phone'))
    expect(withRule(two, rule('Email', 'whether')).hidden).toEqual([rule('phone'), rule('Email', 'whether')])
    expect(withAnswer(two, rule('email'), 'behind_at').hidden).toEqual([rule('email', 'behind_at'), rule('phone')])
    expect(withoutRule(two, rule('email')).hidden).toEqual([rule('phone')])
  })
})

describe('a hidden column that is gone', () => {
  const own = { ...EMPTY, hidden: [rule('email', 'behind_at', 'sales', 'customers'), rule('email')] }
  test('its rule goes on under the new name, and the one for every table stays', () => {
    expect(withNewName(own, CUSTOMERS, 'EMAIL', 'mail', ['sales']).hidden).toEqual([rule('mail', 'behind_at', 'sales', 'customers'), rule('email')])
    expect(withNewName(own, CUSTOMERS, 'email', null, ['sales']).hidden).toEqual([rule('email')])
  })
  test('a rule for the tables of one name in every schema goes on for the other schemas', () => {
    const wide = { ...EMPTY, hidden: [rule('email', 'nothing', null, 'customers')] }
    const hidden = [rule('email', 'nothing', 'old', 'customers'), rule('mail', 'nothing', 'sales', 'customers')]
    expect(withNewName(wide, CUSTOMERS, 'email', 'mail', ['old', 'sales']).hidden).toEqual(hidden)
    expect(withNewName(wide, CUSTOMERS, 'email', null, ['old', 'sales']).hidden).toEqual(hidden.slice(0, 1))
  })
})

test('a view is allowed as it was when somebody looked at it', () => {
  const allowed = withTrust(EMPTY, CUSTOMERS, 'one', true)
  expect([isTrusted(allowed, CUSTOMERS, 'one'), isTrusted(allowed, CUSTOMERS, 'two')]).toEqual([true, false])
  expect(withTrust(allowed, CUSTOMERS, 'two', true).trustedViews).toEqual([{ ...CUSTOMERS, mark: 'two' }])
  expect(withTrust(allowed, CUSTOMERS, 'one', false).trustedViews).toEqual([])
})

test('only what is another than before is a change, whatever its order is', () => {
  const before = { seen: { schemas: ['a', 'b'], tables: [CUSTOMERS, ORDERS] }, hidden: [rule('email'), rule('phone')], trustedViews: [] }
  expect(changesIn({ seen: { schemas: ['b', 'a'], tables: [ORDERS, CUSTOMERS] }, hidden: [rule('phone'), rule('email')], trustedViews: [] }, before)).toEqual([])
  expect(changesIn(withTrust(withRule(withSchema(before, 'a', false), rule('email', 'whether')), CUSTOMERS, 'm', true), before)).toEqual(['seen', 'hidden', 'views'])
})
