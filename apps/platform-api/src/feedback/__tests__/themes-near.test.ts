/** #2520: of many open themes the agent gets those that say most of what the new items say. */
import { expect, test } from 'bun:test'
import { themesNear } from '../group-feedback-kind.ts'

const themes = [
  { title: 'Colours', description: null },
  { title: 'Paying by invoice', description: 'Companies want a bill' },
  { title: 'The basket forgets', description: 'After signing in it is empty' },
  { title: 'Opening hours', description: null },
]
const item = (title: string, excerpt = '') => ({ title, excerpt })

test('as many as there is room for: all of them, in their order', () => {
  expect(themesNear(themes, [item('Anything')], 4)).toEqual(themes)
  expect(themesNear([], [item('Anything')], 4)).toEqual([])
})

test('more than there is room for: those that share most with any of the items, then the first ones', () => {
  expect(themesNear(themes, [item('Empty basket', 'I signed in and the basket was empty')], 1).map((t) => t.title)).toEqual(['The basket forgets'])
  expect(themesNear(themes, [item('Invoice'), item('My basket is gone')], 2).map((t) => t.title).sort()).toEqual(['Paying by invoice', 'The basket forgets'])
  // nothing in common: the ones that changed last stay, as before
  expect(themesNear(themes, [item('Xylophone')], 2).map((t) => t.title)).toEqual(['Colours', 'Paying by invoice'])
  expect(themesNear(themes, [], 2)).toHaveLength(2)
})

test('a word that only one theme has says more than one that all have', () => {
  const same = Array.from({ length: 30 }, (_, i) => ({ title: `The shop, part ${i}`, description: 'The shop is slow' }))
  const rare = { title: 'Vouchers', description: null }
  expect(themesNear([...same, rare], [item('The voucher', 'The shop does not take it')], 1)).toEqual([rare])
})
