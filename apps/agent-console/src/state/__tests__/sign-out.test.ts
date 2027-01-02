/** What a browser keeps of one person, and that the next one at the same computer finds nothing of it. */
import { expect, test } from 'bun:test'
import { forgetInTab, onlyFor } from '../sign-out.ts'
import { addressAt } from './address-at.ts'

function kept(all: Record<string, string>) {
  const map = new Map(Object.entries(all))
  return {
    map,
    storage: {
      get length() { return map.size },
      key: (at: number) => [...map.keys()][at] ?? null,
      getItem: (name: string) => map.get(name) ?? null,
      setItem: (name: string, value: string) => void map.set(name, value),
      removeItem: (name: string) => void map.delete(name),
    },
  }
}
function browser() {
  const tab = kept({ 'nexgile-console.sending.finance': '[["Notice Miller.pdf/12/1/","f-1"]]', 'nexgile-console.adding.p-1.finance.rules': '[]', 'nexgile.base-for.finance.rules': 'r-1', 'of another program': 'stays' })
  const all = kept({ 'nexgile-console.area': 'finance', 'nexgile-console.lastAreas': 'finance hr', 'nexgile-console.language': 'de', 'nexgile-console.useColumns': 'cost' })
  return { tab: () => tab.storage, all: () => all.storage, has: () => [[...tab.map.keys()], [...all.map.keys()]].map((names) => names.filter((name) => name !== 'nexgile-console.who')) }
}
const ALL_OF_TAB = ['nexgile-console.sending.finance', 'nexgile-console.adding.p-1.finance.rules', 'nexgile.base-for.finance.rules', 'of another program']
const [OF_ALL, OF_COMPUTER] = [['nexgile-console.area', 'nexgile-console.lastAreas', 'nexgile-console.language', 'nexgile-console.useColumns'], ['nexgile-console.language', 'nexgile-console.useColumns']]

test('with the sign-out the tab forgets the names of files. Who comes back goes on in the last area, and somebody else begins anew', () => {
  const here = browser()
  onlyFor('p-1', here)
  expect(here.has()).toEqual([ALL_OF_TAB, OF_ALL])
  forgetInTab(here)
  expect(here.has()).toEqual([['of another program'], OF_ALL])
  onlyFor('p-1', here)
  expect(here.has()[1]).toEqual(OF_ALL)
  onlyFor('p-2', here)
  expect(here.has()).toEqual([['of another program'], OF_COMPUTER])
})

test('somebody else after a session that ended by itself: nobody has signed out, and the tab forgets it too', () => {
  const here = browser()
  onlyFor('p-1', here)
  // in another tab: what all tabs share is of the new one already, and this tab still holds what the first one left
  const other = { ...browser(), all: here.all }
  onlyFor('p-2', other)
  onlyFor('p-2', here)
  expect(here.has()).toEqual([['of another program'], OF_COMPUTER])
})

test('a browser that forbids to keep anything has nothing to forget', () => {
  const no = { tab: () => { throw new Error('forbidden') }, all: () => { throw new Error('forbidden') } }
  expect(() => (onlyFor('p-1', no), forgetInTab(no))).not.toThrow()
})

test('"Back" to a page of whoever had the tab before does not show what they looked for there', () => {
  const address = addressAt('areas/finance/work')
  address.isFor('p-1')
  address.keep('find a talk', 'complaint')
  expect(address.kept('find a talk')).toBe('complaint')
  address.isFor('p-2')
  expect(address.kept('find a talk')).toBeUndefined()
  address.keep('down', 20)
  expect([address.kept('find a talk'), address.kept('down')]).toEqual([undefined, 20])
  address.isFor('p-1')
  expect(address.kept('find a talk')).toBeUndefined()
})
