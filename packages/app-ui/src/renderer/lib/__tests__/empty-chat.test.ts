import { describe, expect, it } from 'bun:test'
import { discardsWhenLeft, holdsDraft } from '../empty-chat'

describe('leaving an empty chat', () => {
  const createdHere = new Set(['mine'])

  it('deletes only the window\'s own chat where several people share the workspace', () => {
    expect(discardsWhenLeft('mine', { shared: true, createdHere })).toBe(true)
    expect(discardsWhenLeft('of-a-colleague', { shared: true, createdHere })).toBe(false)
  })

  it('deletes every empty chat on the desktop, also one from before the last start', () => {
    expect(discardsWhenLeft('from-yesterday', { shared: false, createdHere })).toBe(true)
  })

  it('keeps a chat whose box holds words, or only files', () => {
    expect(holdsDraft('  \n', [])).toBe(false)
    expect(holdsDraft('hello', [])).toBe(true)
    expect(holdsDraft('', [{ name: 'prices.csv' }])).toBe(true)
  })
})
