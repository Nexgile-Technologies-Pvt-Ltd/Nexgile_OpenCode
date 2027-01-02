/** The note that somebody is changing while another person, or an agent, changes the list. */
import { describe, expect, test } from 'bun:test'
import { noteInNewer } from '../note-list'

const list = (...texts: string[]) => texts.map(text => ({ id: `id:${text}`, text }))
const find = (before: string[], after: string[], text: string) => noteInNewer(list(...before), list(...after), `id:${text}`, note => note.text)?.text ?? null

describe('the same note in a newer list', () => {
  test('unchanged, wherever it stands now', () => {
    expect(find(['a', 'b'], ['x', 'b', 'a'], 'b')).toBe('b')
  })
  test('changed by somebody else: the unknown one at its place', () => {
    expect(find(['We ship on Fridays', 'b'], ['We ship on Mondays', 'b'], 'We ship on Fridays')).toBe('We ship on Mondays')
    expect(find(['a', 'b', 'We ship on Fridays'], ['b', 'We ship daily', 'new'], 'We ship on Fridays')).toBe('We ship daily')
  })
  test('deleted: the one below it is not it', () => {
    expect(find(['a', 'We ship', 'c'], ['a', 'c'], 'We ship')).toBeNull()
    expect(find(['We ship'], [], 'We ship')).toBeNull()
  })
  test('deleted, and an agent wrote another one at the end: that is not it either', () => {
    expect(find(['a', 'We ship on Fridays'], ['a', 'Lamps come from Graz'], 'We ship on Fridays')).toBeNull()
  })
})
