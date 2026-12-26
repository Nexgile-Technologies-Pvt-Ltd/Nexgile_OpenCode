/** RPL-8: what the page shows: the products with their sums, a row for editors and readers, what the agent proposes, and the target's tree. */
import { describe, expect, test } from 'bun:test'
import { createElement, type ComponentProps } from 'react'
import type { ProductMergeRow } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { Progress, Row, Sides, Tree } from '../parts'
import { AT, basket, EVIL, feature, ID, merge, promise, row, sideOf, taken, tree } from './fixtures'

const nothing = () => {}
const acts = { onTick: nothing, onChoose: nothing, onOpenAgain: nothing, onEdit: nothing, onSplit: nothing, onAnswer: nothing }
const show = (r: ProductMergeRow, over: Partial<ComponentProps<typeof Row>> = {}) => render(createElement(Row, { merge: merge(), row: r, orgSlug: 'acme', projectKey: 'ONE', ticked: false, busy: false, acts, ...over }))
const BUTTONS = ['data-merge-choose', 'data-merge-open-again', 'data-merge-edit', 'data-merge-split', 'data-merge-tick']
const buttons = (html: string) => BUTTONS.filter((b) => html.includes(`${b}=`))

describe('the products', () => {
  const sides = (over = {}) => render(createElement(Sides, { merge: merge(over), orgSlug: 'acme', projectKey: 'ONE' }))
  test('each says what becomes of its features, and the parts add up', () => {
    const html = sides()
    const parts = [...html.matchAll(/data-merge-part="\w+">(\d+)</g)].map((m) => Number(m[1]))
    expect(parts).toHaveLength(10)
    expect(parts.slice(0, 5).reduce((a, b) => a + b)).toBe(40)
    expect(textOf(html)).toContain('40 features')
    expect(html).toContain(`href="/o/acme/specs/ONE/parity?plan=${ID.planA}"`)
    expect(html).not.toContain('data-merge-side-note')
  })
  test('a project that is gone, a deleted part, and one the person cannot read are said', () => {
    const text = (over: object) => textOf(sides({ sides: [sideOf('a', over), sideOf('b')] }))
    expect(text({ state: 'project_gone', project: null })).toContain('This project was deleted.')
    expect(text({ state: 'folder_gone', folder: 'Orders' })).toContain('was deleted')
    expect(text({ mayRead: false, project: { id: ID.shopA, key: null } })).toContain('You cannot read this project')
    expect(text({ parity: { kept: 0, changed: 0, dropped: 1, open: 39, waiting: 2, notDropped: 0 } })).toContain('The drop of 2 features waits for a second person')
    expect(text({ parity: { kept: 0, changed: 0, dropped: 1, open: 39, waiting: 0, notDropped: 1 } })).toContain('1 feature is not dropped: a second person did not agree')
  })
  test('how many rows have a choice; none has an empty bar', () => {
    expect(textOf(render(createElement(Progress, { counts: merge().counts })))).toContain('41 of 55 rows have a choice')
    expect(render(createElement(Progress, { counts: { ...merge().counts, rows: 0, open: 0 } }))).toContain('width:0%')
  })
})

describe('a row', () => {
  test('shows both features with what is known of them, where they are and who is promised them', () => {
    const html = show(row({ features: [feature({ above: ['Orders', 'Buying'], customers: 1200, since: 2014, risk: 'high', cost: '3 weeks', promises: [promise()], morePromises: 2 }), basket()] }))
    const text = textOf(html)
    for (const words of ['Orders › Buying ›', '1,200 customers', 'since 2014', 'risk: high', 'cost: 3 weeks', '3 rules', 'Contract with Lidl, 4.2', 'The cart keeps its goods for 30 days.', '2 more clauses of contracts', 'No choice yet']) expect(text).toContain(words)
    expect(html).toContain('href="/o/acme/specs/NORD/features/cart"')
    expect(html).toContain('href="/o/acme/specs/SUED/features/basket"')
    expect(html).toContain('/o/acme/specs/NORD/demands?')
    expect(buttons(html)).toEqual(['data-merge-choose', 'data-merge-edit', 'data-merge-split', 'data-merge-tick'])
  })
  test('a product that the person cannot read has names and no links, and nothing can be changed', () => {
    const hidden = merge({ sides: [sideOf('a'), sideOf('b', { mayRead: false, project: { id: ID.shopB, key: null } })] })
    const html = show(row({ mayRead: false, features: [feature(), basket({ document: null, rules: null, promises: [promise()] })] }), { merge: hidden })
    expect(html).not.toContain('/SUED/')
    expect(textOf(html)).toContain('Basket')
    expect(buttons(html)).toEqual([])
    expect(html).toContain('data-merge-hidden')
  })
  test('a drop that nobody agreed to is said, with the way to the list that knows why', () => {
    const asked = (state: 'open' | 'dropped', waiting: boolean, over = {}) => show(row({ choice: taken({ kind: 'drop', side: null }), made: { at: AT, document: null }, features: [basket({ parity: { state, waiting } })], ...over }))
    const html = asked('open', false)
    expect(textOf(html)).toContain('Not dropped: a second person did not agree, or it was opened again (Basket).')
    expect(html).toContain(`href="/o/acme/specs/ONE/parity?plan=${ID.planB}"`)
    // it still waits, it is dropped, or nobody was asked yet
    for (const other of [asked('open', true), asked('dropped', false), asked('open', false, { made: null })]) expect(other).not.toContain('data-merge-row-not-dropped')
  })
  test('a reader reads the choice with its reason, and changes nothing', () => {
    const chosen = row({ choice: taken(), touched: { customers: 1200, unknown: 1 } })
    const html = show(chosen, { merge: merge({ mayEdit: false, mayMake: false }) })
    const text = textOf(html)
    for (const words of ['Take from Shop Nord', 'It is faster.', 'Olivia Owner', '1,200 customers use what is not taken.', 'For 1 feature that is not taken nobody has said how many use it.']) expect(text).toContain(words)
    expect(html).not.toContain('<button')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('data-merge-hidden')
    expect(buttons(show(chosen))).toContain('data-merge-open-again')
  })
  test('once its feature is made only the facts can be typed', () => {
    const html = show(row({ choice: taken(), made: { at: AT, document: { id: ID.made, name: 'cart', title: 'Cart' } } }))
    expect(buttons(html)).toEqual(['data-merge-edit'])
    expect(html).toContain('href="/o/acme/specs/ONE/features/cart"')
  })
  test('a row of one feature cannot be split; a deleted feature is said', () => {
    const html = show(row({ features: [feature({ gone: true, document: null })] }))
    expect(html).not.toContain('data-merge-split')
    expect(textOf(html)).toContain('(deleted)')
  })
  test('the difference stands with its rules, and says when they changed since', () => {
    const difference = { text: 'Shop Nord keeps the goods for 30 days.\nShop Süd does not.', from: 'agent' as const, by: null, at: AT, outOfDate: true, rules: [{ side: 'a' as const, ruleId: ID.rule, featureId: ID.cartA, ref: 'CART-3', text: 'Goods stay 30 days.', code: 'src/cart.ts:12' }] }
    const html = show(row({ difference }))
    for (const words of ['Difference: Shop Nord keeps', 'CART-3', 'src/cart.ts:12', '1 rule it rests on', 'changed since this was written']) expect(textOf(html)).toContain(words)
    expect(show(row({ difference: { ...difference, outOfDate: false, rules: [] } }))).not.toContain('data-merge-out-of-date')
  })
  test('what the agent proposes is answered by who may change the row', () => {
    const same = row({ proposal: { difference: null, rules: [], same: { row: ID.other, version: 1, name: 'Shopping basket', sides: ['b'] } } })
    expect(textOf(show(same))).toContain('The agent says that this is the same as “Shopping basket” (Shop Süd).')
    expect(textOf(show(same))).toContain('Make them one row')
    const says = row({ proposal: { difference: 'Only one keeps the goods.', rules: [], same: null } })
    expect(textOf(show(says))).toContain('Only one keeps the goods.')
    expect(show(says)).toContain('data-merge-accept')
    expect(show(says, { merge: merge({ mayEdit: false }) })).not.toContain('data-merge-accept')
    expect(show({ ...says, mayRead: false })).not.toContain('data-merge-accept')
  })
  test('text of people and of the agent is text', () => {
    const html = show(row({ name: EVIL, features: [feature({ title: EVIL, above: [EVIL], cost: EVIL, promises: [promise({ list: EVIL, text: EVIL })] })], choice: taken({ reason: EVIL, owner: { id: ID.me, name: EVIL } }), proposal: { difference: EVIL, rules: [], same: null } }))
    expect(html).not.toContain('<img')
  })
})

describe('the new product', () => {
  const show = (over = {}) => render(createElement(Tree, { merge: merge(), tree: tree(over), orgSlug: 'acme', projectKey: 'ONE' }))
  test('each feature stands below its parent, with where it comes from and whether it is there', () => {
    const html = show()
    expect([...html.matchAll(/data-merge-node="(\d)"/g)].map((m) => m[1])).toEqual(['1', '2'])
    expect(html).toContain('href="/o/acme/specs/ONE/features/orders"')
    expect(textOf(html)).toContain('not added yet')
    expect(html).toContain('aria-label="Build new"')
    expect(html).not.toContain('data-merge-open')
  })
  test('the rows without a choice are listed by name, and how many more there are', () => {
    const text = textOf(show({ open: { total: 3, rows: [{ row: ID.row, name: 'Vouchers' }, { row: ID.other, name: EVIL }] } }))
    for (const words of ['3 rows without a choice are not in it', 'Vouchers', 'and 1 more']) expect(text).toContain(words)
    expect(show({ open: { total: 1, rows: [{ row: ID.other, name: EVIL }] } })).not.toContain('<img')
  })
  test('variants that came along with the old texts are named, with the way to the list of this project', () => {
    expect(show()).not.toContain('data-merge-variants')
    const html = show({ variants: ['mb', 'DE-<b>'] })
    expect(textOf(html)).toContain('Some rules name variants that this project does not have: mb, DE-<b>.')
    expect(html).toContain('href="/o/acme/specs/ONE/settings/variants"')
    expect(textOf(show({ variants: ['mb'] }))).toContain('Some rules name a variant that this project does not have: mb.')
  })
  test('without a choice there is no tree yet', () => expect(textOf(show({ nodes: [] }))).toContain('No choice makes a feature yet.'))
})
