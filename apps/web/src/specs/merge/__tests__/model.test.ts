/** RPL-8: the address of the page, who may change a row, what a form sends, and the words for what the API refuses. */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { AnswerMergeProposalsBody, ChooseMergeRowsBody, MERGE_SHOWS, PRODUCT_MERGE_LIMITS, PRODUCT_MERGE_REFUSALS, UpdateMergeRowBody } from '@nexgile/platform-client'
import { askToCompareShown, MERGE_AGENT_FLAGS } from '../ask-agent'
import { bothChanged } from '../../edit-version'
import { changeFields, choiceFields, chooseBody, chosenFields, mayChange, mergeProblem, mergeSearch, nameOfSide, pickOf, promisesLost, readMergeQuery, reasonFault, refOf, rowChange, rowFaults, rowFields, rowForm, SHOW_KEYS, showsOf, sidesInAll, wholeNumber } from '../model'
import { basket, feature, ID, merge, promise, row, sideOf, taken } from './fixtures'

const refused = (code: string, details?: object) => Object.assign(new Error('x'), { code, details })
const has = (key: string) => key in en || `${key}_other` in en

describe('the address', () => {
  test('names the merge, its view, its filter and its words, and comes back the same', () => {
    const query = { merge: ID.merge, view: 'target', show: 'promised', q: 'cart & more' } as const
    expect(readMergeQuery(mergeSearch(query))).toEqual(query)
    expect(mergeSearch({})).toBe('')
    expect(mergeSearch({ q: '  ' })).toBe('')
  })
  test('what the API would refuse is left out', () => {
    expect(readMergeQuery('?merge=1&view=rows&show=everything&q=')).toEqual({ merge: null, view: null, show: null, q: '' })
    expect(readMergeQuery(`?merge=${ID.merge.toUpperCase()}`).merge).toBe(ID.merge)
    expect([...readMergeQuery(`?q=${'😀'.repeat(300)}`).q]).toHaveLength(200)
  })
})

describe('the rows', () => {
  test('a filter for a third product is only offered when there is one', () => {
    expect(showsOf(merge())).not.toContain('c')
    expect(showsOf(merge({ sides: [sideOf('a'), sideOf('b'), { ...sideOf('b'), side: 'c' }] }))).toEqual([...MERGE_SHOWS])
    for (const key of Object.values(SHOW_KEYS)) expect(has(key)).toBe(true)
  })
  test('a product is named with the part of it that is brought in', () => {
    expect(nameOfSide(merge({ sides: [sideOf('a', { folder: 'Orders' }), sideOf('b')] }), 'a')).toBe('Shop Nord: Orders')
    expect(nameOfSide(merge(), 'b')).toBe('Shop Süd')
    expect(nameOfSide(merge(), 'c')).toBe('C')
  })
  test('are changed by who edits the target and reads each product, until the feature is made', () => {
    expect(mayChange(row(), merge())).toBe(true)
    expect(mayChange(row({ mayRead: false }), merge())).toBe(false)
    expect(mayChange(row(), merge({ mayEdit: false }))).toBe(false)
    const made = { at: '2026-12-20T09:00:00.000Z', document: { id: ID.made, name: 'cart', title: 'Cart' } }
    expect(mayChange(row({ made }), merge())).toBe(false)
    // a drop that the lists know, or a feature that was deleted again
    expect(mayChange(row({ made: { ...made, document: null } }), merge())).toBe(true)
  })
  test('only a product that every ticked row has can be taken for all', () => {
    expect(sidesInAll([row(), row({ features: [basket()] })], merge())).toEqual(['b'])
    expect(sidesInAll([row({ features: [feature()] }), row({ features: [basket()] })], merge())).toEqual([])
  })
  test('what a contract promises is named when it is not taken', () => {
    const rows = [row({ features: [feature({ promises: [promise()] }), basket({ morePromises: 1 })] })]
    expect(promisesLost(rows, null)).toEqual([])
    expect(promisesLost(rows, 'side:a').map((x) => x.feature.id)).toEqual([ID.cartB])
    expect(promisesLost(rows, 'drop')).toHaveLength(2)
    expect(promisesLost([row()], 'drop')).toEqual([])
  })
})

describe('a choice', () => {
  test('is sent as the API takes it', () => {
    const rows = [row(), row({ id: ID.other, version: 5 })]
    expect(ChooseMergeRowsBody.parse(chooseBody(rows, 'side:b', '  Better. ', ID.olivia))).toEqual({ rows: rows.map(refOf), choice: 'side', side: 'b', reason: 'Better.', ownerId: ID.olivia })
    expect(ChooseMergeRowsBody.parse(chooseBody([row()], 'drop', 'Nobody uses it.', ''))).toEqual({ rows: [{ id: ID.row, version: 2 }], choice: 'drop', reason: 'Nobody uses it.' })
    expect(AnswerMergeProposalsBody.safeParse({ rows: rows.map(refOf), answer: 'accept' }).success).toBe(true)
  })
  test('what somebody else chose since the dialog was opened is not written over without a word', () => {
    const [opened, mine] = [row(), { pick: 'drop' as const, reason: ' Nobody uses it. ', owner: ID.me }]
    const changed = (live: Parameters<typeof choiceFields>[0], was = opened, chosen: Parameters<typeof chosenFields>[1] = mine) => bothChanged(choiceFields(was), choiceFields(live), chosenFields(was, chosen))
    expect(changed(opened)).toBe(false)
    expect(changed(row({ version: 3, newName: 'Basket', features: [basket(), feature({ customers: 12 })] }))).toBe(false)
    expect(changed(row({ version: 3, choice: taken() }))).toBe(true)
    // the same choice in the same words
    expect(changed(row({ version: 3, choice: taken({ kind: 'drop', side: null, reason: 'Nobody uses it.', owner: { id: ID.me, name: null } }) }))).toBe(false)
    // another feature stands in the row now
    expect(changed(row({ version: 3, features: [feature()] }))).toBe(true)
    // to take a choice back: that one, and not the next
    const chosen = row({ choice: taken() })
    expect(changed(chosen, chosen, null)).toBe(false)
    expect(changed(row({ version: 3 }), chosen, null)).toBe(false)
    expect(changed(row({ version: 3, choice: taken({ side: 'b', reason: 'It is ours.' }) }), chosen, null)).toBe(true)
  })
  test('is read back into the form', () => {
    expect([pickOf(null), pickOf(taken()), pickOf(taken({ kind: 'new', side: null }))]).toEqual([null, 'side:a', 'new'])
  })
  test('needs a reason of at most 1,000 characters', () => {
    expect(reasonFault('  ')?.key).toBe('specs.productMerge.choose.reasonMissing')
    expect(reasonFault('x'.repeat(PRODUCT_MERGE_LIMITS.reasonChars))).toBeNull()
    expect(reasonFault('x'.repeat(PRODUCT_MERGE_LIMITS.reasonChars + 1))?.values).toEqual({ max: '1,000' })
  })
})

describe('the facts', () => {
  test('a number is read as people write it', () => {
    for (const text of ['1200', '1,200', '1.200', '1 200', '1’200', ' 1200 ', '1\u202f200']) expect([text, wholeNumber(text)]).toEqual([text, 1200])
    expect(wholeNumber('0')).toBe(0)
    expect(wholeNumber('1,234,567')).toBe(1_234_567)
    for (const text of ['', '-1', '1.5', '1,2', '12e3', 'many', '1,2000', '٣']) expect([text, wholeNumber(text)]).toEqual([text, null])
  })
  test('only what was changed is sent, so that what somebody else typed stays', () => {
    const opened = row({ newName: 'Cart', features: [feature({ customers: 1200, since: 2014, risk: 'low', cost: '3 weeks' }), basket()] })
    const form = rowForm(opened)
    expect(rowChange(opened, form, opened)).toBeNull()
    form.features[ID.cartA] = { customers: '1,300', since: '', risk: '', cost: ' 3 weeks ' }
    form.features[ID.cartB] = { customers: '', since: '', risk: 'high', cost: '' }
    form.name = ' '
    form.difference = ' Only one keeps the goods. '
    const body = rowChange(opened, form, { ...opened, version: 7 })!
    expect(body).toEqual({ version: 7, newName: null, difference: 'Only one keeps the goods.', features: [{ id: ID.cartA, customers: 1300, since: null, risk: null }, { id: ID.cartB, risk: 'high' }] })
    expect(UpdateMergeRowBody.safeParse(body).success).toBe(true)
    // the basket got a row of its own meanwhile
    expect(rowChange(opened, form, row({ version: 8, features: [feature()] }))).toMatchObject({ version: 8, features: [{ id: ID.cartA }] })
  })
  test('one that somebody else typed since is told from one that only this person typed', () => {
    const opened = row({ features: [feature({ customers: 1200 }), basket()] })
    const form = rowForm(opened)
    form.features[ID.cartA]!.customers = '1300'
    const body = changeFields(rowChange(opened, form, opened)!)
    expect(body).toEqual({ [`customers:${ID.cartA}`]: 1300 })
    const live = (over: Parameters<typeof feature>[0], rest: Parameters<typeof row>[0] = {}) => rowFields(row({ version: 3, features: [feature(over), basket()], ...rest }))
    expect(bothChanged(rowFields(opened), live({ customers: 1200, risk: 'high' }, { newName: 'Basket' }), body)).toBe(false)
    expect(bothChanged(rowFields(opened), live({ customers: 50 }), body)).toBe(true)
    expect(bothChanged(rowFields(opened), live({ customers: 1300 }), body)).toBe(false)
  })
  test('a wrong one is named by its field, in the order of the form', () => {
    const form = rowForm(row())
    form.name = 'x'.repeat(201)
    form.difference = 'x'.repeat(1001)
    form.features[ID.cartA] = { customers: 'many', since: '14', risk: '', cost: 'x'.repeat(101) }
    form.features[ID.cartB] = { customers: '1000000001', since: '1949', risk: '', cost: '' }
    expect([...rowFaults(form).keys()]).toEqual(['name', `customers:${ID.cartA}`, `since:${ID.cartA}`, `cost:${ID.cartA}`, `customers:${ID.cartB}`, `since:${ID.cartB}`, 'difference'])
    expect(rowFaults(rowForm(row({ features: [feature({ customers: 1e9, since: 1950 })] }))).size).toBe(0)
    // "since" a year that has not come yet
    const later = rowForm(row({ features: [feature({ since: 2027 })] }))
    expect([...rowFaults(later, 2026).values()]).toEqual([{ key: 'specs.productMerge.row.sinceAhead' }])
    expect(rowFaults(later, 2027).size).toBe(0)
  })
})

describe('what goes wrong', () => {
  test('each refusal has its own sentence', () => {
    const keys = PRODUCT_MERGE_REFUSALS.map((reason) => mergeProblem(refused('conflict', { reason })).key)
    expect(new Set(keys).size).toBe(PRODUCT_MERGE_REFUSALS.length)
    for (const key of keys) expect(has(key)).toBe(true)
    expect(mergeProblem(refused('forbidden', { reason: 'old_side_hidden' })).key).toBe('specs.productMerge.errors.sideHidden')
    expect(mergeProblem(refused('conflict', { reason: 'parity_sides_overlap' })).key).toBe('specs.productMerge.errors.targetOverlap')
  })
  test('a change of somebody else, the switch, and an owner without a role', () => {
    expect(mergeProblem(refused('version_conflict'))).toEqual({ key: 'specs.productMerge.errors.changed', stale: true })
    expect(mergeProblem(refused('feature_disabled'))).toEqual({ key: 'specs.productMerge.off', stale: true })
    expect(mergeProblem(refused('validation_failed', [{ path: 'body.ownerId', message: 'x' }])).key).toBe('specs.productMerge.errors.ownerWithoutRole')
  })
  test('each limit names what is full', () => {
    expect(mergeProblem(refused('limit_reached', { limit: 'product_merges_per_project', max: 5 }))).toEqual({ key: 'specs.productMerge.errors.tooMany', values: { max: '5' } })
    expect(mergeProblem(refused('limit_reached', { limit: 'documents_per_project', max: 2000 }))).toEqual({ key: 'specs.productMerge.errors.noRoom', values: { max: '2,000' } })
    expect(mergeProblem(refused('limit_reached', { limit: 'parity_plans_per_project', max: 20 })).key).toBe('specs.parity.errors.tooManyPlans')
  })
  test('anything else is said as the other pages do', () => {
    expect(mergeProblem(new Error('offline')).key).not.toStartWith('specs.productMerge.')
  })
})

test('the agent is offered to who may choose everywhere, while a row is open and each switch is on', () => {
  const on = () => true
  expect(askToCompareShown('o', merge(), on)).toBe(true)
  expect(askToCompareShown('o', merge({ mayMake: false }), on)).toBe(false)
  expect(askToCompareShown('o', merge({ counts: { ...merge().counts, open: 0 } }), on)).toBe(false)
  for (const off of MERGE_AGENT_FLAGS) expect(askToCompareShown('o', merge(), (_, key) => key !== off)).toBe(false)
})
