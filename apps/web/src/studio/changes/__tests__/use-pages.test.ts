import { describe, expect, test } from 'bun:test'
import { withFirst, type PageOf } from '../use-pages'

/** `9 8 7+`: these ids, and older ones that are not here. */
const part = (words: string): PageOf<{ id: string }> => ({ items: words.replace('+', '').split(' ').filter(Boolean).map((id) => ({ id })), more: words.endsWith('+') })
const joined = (now: string | null, first: string) => withFirst(now === null ? null : part(now), part(first))

describe('a list of which the first part is read again and again (#1663)', () => {
  test('the first time, and as long as nobody has asked for older ones, it is the first part', () => {
    expect(joined(null, '9 8 7+')).toEqual(part('9 8 7+'))
    expect(joined('9 8 7+', '9 8 7+')).toEqual(part('9 8 7+'))
    expect(joined('9 8 7+', 'a 9 8+')).toEqual(part('a 9 8 7+'))
  })
  test('older ones stay when new ones come, and none is there twice or missing', () => {
    expect(joined('9 8 7 6 5 4+', '9 8 7+')).toEqual(part('9 8 7 6 5 4+'))
    expect(joined('9 8 7 6 5 4+', 'b a 9+')).toEqual(part('b a 9 8 7 6 5 4+'))
    expect(joined('9 8 7 6 5 4', 'b a 9+')).toEqual(part('b a 9 8 7 6 5 4'))
  })
  test('one that is gone from the first part is gone', () => {
    expect(joined('9 8 7 6 5 4+', '9 7 6+')).toEqual(part('9 7 6 5 4+'))
    expect(joined('9 8 7 6 5 4+', '9 8')).toEqual(part('9 8'))
    expect(joined('9 8 7+', '')).toEqual(part(''))
  })
  test('when more came than one part has, nobody knows what stands between, and the list begins again', () => {
    expect(joined('9 8 7 6 5 4+', 'd c b+')).toEqual(part('d c b+'))
  })
  test('what is newer in the first part is shown, such as the state of a try', () => {
    const now = { items: [{ id: '2', state: 'running' }, { id: '1', state: 'done' }], more: true }
    expect(withFirst(now, { items: [{ id: '2', state: 'done' }], more: true })).toEqual({ items: [{ id: '2', state: 'done' }, { id: '1', state: 'done' }], more: true })
  })
})
