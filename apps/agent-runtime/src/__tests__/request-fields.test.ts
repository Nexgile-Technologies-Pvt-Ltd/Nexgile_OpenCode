import { describe, expect, test } from 'bun:test'
import type { z } from 'zod'
import { Cursor, cursorOf, Day, Id, Name, Search } from '../http/fields.ts'

const takes = (schema: z.ZodType, values: readonly string[]) => values.filter((value) => schema.safeParse(value).success)

describe('what a request can have in a field', () => {
  test('an id, a name and a search have nothing that nobody can see, and no half of a character', () => {
    for (const schema of [Id, Name, Search]) {
      expect(takes(schema, ['refund', 'Größe 漢字', '👩🚀', "o'neil; --"])).toHaveLength(4)
      expect(takes(schema, ['', 'a\0b', 'a\nb', '\u007f', 'a\ud83d', '\udc00a', '\udc00\ud83d'])).toEqual([])
    }
  })

  test('the name of a person is taken as they write it in Persian or Hindi, and not with a sign that came along with a copy', () => {
    const names = ['\u0639\u0644\u06cc\u200c\u0631\u0636\u0627', '\u0915\u094d\u200d\u0937', '👩‍💻 Team']
    expect(takes(Name, names)).toEqual(names)
    expect(takes(Name, ['Mara\u200b', 'Ma\u200dra', '\u202eMara', 'Ma\u00adra', '\ufeffMara\u2060'])).toEqual([])
  })

  test('a day is one of the calendar, in a year that the database has', () => {
    const right = ['0001-01-01', '2024-02-29', '2026-12-25', '9999-12-31']
    expect(takes(Day, [...right, '0000-01-01', '0000-12-31', '2026-02-29', '2026-02-30', '2026-13-01', '2026-00-10', '26-01-01', '2026-1-1', '+10000-01-01', '2026-12-25T00:00:00Z', ' 2026-12-25', ''])).toEqual(right)
  })

  test('a cursor is one that a list can have given', () => {
    const at = new Date('2026-12-25T08:00:00.123Z')
    expect(Cursor.parse(cursorOf(at, 'run'))).toEqual({ at, id: 'run' })
    expect(takes(Cursor, ['', '~', 'x~y', `${at.toISOString()}~`, `${at.toISOString()}~a\0`, `${at.toISOString()}~a\ud83d`, '+275760-09-13T00:00:00.000Z~x', '0000-01-01T00:00:00.000Z~x', '-000001-01-01T00:00:00.000Z~x'])).toEqual([])
  })
})
