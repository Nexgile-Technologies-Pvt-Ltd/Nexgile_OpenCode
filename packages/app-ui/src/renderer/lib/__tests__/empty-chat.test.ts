import { describe, expect, it } from 'bun:test'
import { awaitDictation, awaitsDictation, discardsWhenLeft, holdsDraft } from '../empty-chat'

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

  it('keeps a chat whose dictated words are still being transcribed, until the last of them are there', () => {
    const first = awaitDictation('dictated')
    const second = awaitDictation('dictated')
    expect(awaitsDictation('dictated')).toBe(true)
    expect(awaitsDictation('another')).toBe(false)
    first()
    first()
    expect(awaitsDictation('dictated')).toBe(true)
    second()
    expect(awaitsDictation('dictated')).toBe(false)
  })
})
