import { describe, expect, test } from 'bun:test'
import { parseLines, unreadableLine, unsendableHeader } from '../otel-lines'

describe('the headers of an export', () => {
  test('a header that no request can carry is named with its line and the place of the character (#1803)', () => {
    expect(unsendableHeader('X-Team: shop\n\nX-Shop: 望 🎁')).toEqual({ line: 3, name: 'X-Shop', character: 1 })
    expect(unsendableHeader('Authorization: Bearer “abc”')).toEqual({ line: 1, name: 'Authorization', character: 8 })
    // A character that nobody sees, as a copy from a chat or a web page brings it
    expect(unsendableHeader('Authorization: Bearer abc\u200b')).toEqual({ line: 1, name: 'Authorization', character: 11 })
    expect(unsendableHeader('X Shop: a')).toEqual({ line: 1, name: 'X Shop', character: 0 })
  })

  test('what can be sent is taken, also with letters of Latin-1', () => {
    expect(unsendableHeader('')).toBeNull()
    expect(unsendableHeader('Authorization: Bearer abc:def==\nX-Stadt: Köln')).toBeNull()
    expect(parseLines('Authorization: Bearer abc:def==\nX-Stadt: Köln', ':')).toEqual({ Authorization: 'Bearer abc:def==', 'X-Stadt': 'Köln' })
    expect(unreadableLine('X-Team: shop\nBearer abc', ':')).toBe(2)
  })
})
