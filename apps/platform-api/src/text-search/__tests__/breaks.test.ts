import { describe, expect, test } from 'bun:test'
import { breakAngles, breakTags, TAG_BREAK, unbreakTags } from '../breaks.ts'

/** The breaks shown as `|`. */
const shown = (text: string) => breakTags(text).replaceAll(TAG_BREAK, '|')

describe('breaks', () => {
  test('tags, paths, addresses and names with a point', () => {
    for (const [text, broken] of [
      ['<DatePicker> List<Order> </b>', '<|DatePicker> List<|Order> <|/b>'],
      ['src/users/UserHandler.h', 'src/|users/|UserHandler.|h'],
      ['/api/v1/users', '/|api/|v1/|users'],
      ['https://example.com/orders?id=1', 'https://|example.|com/|orders?id=1'],
      ['C:\\src\\Rechnung.cs', 'C:\\|src\\|Rechnung.|cs'],
      ['Order.Total and foo.bar.baz', 'Order.|Total and foo.|bar.|baz'],
      ['.github/.env', '.github/|.env'],
      ['Größe.Einheit', 'Größe.|Einheit'],
    ] as const) expect([text, shown(text)]).toEqual([text, broken])
  })

  test('numbers, versions, dates in dots and the end of a sentence stay', () => {
    for (const text of ['1.5', 'v2.10', '24.12.2026', 'It ends. Then it starts', 'and / or', '1.000,00 €', 'e.g', '…']) expect([text, text === 'e.g' ? 'e.|g' : text]).toEqual([text, shown(text)])
  })

  test('a break of the text itself goes first, and reading drops every one', () => {
    expect(shown(`a${TAG_BREAK}b/c`)).toBe('ab/|c')
    expect(unbreakTags(breakTags('a/b.c <x>'))).toBe('a/b.c <x>')
    expect(breakAngles('a/b.c <x>')).toBe(`a/b.c <${TAG_BREAK}x>`)
  })
})
