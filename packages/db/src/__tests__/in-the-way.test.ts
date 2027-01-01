import { expect, test } from 'bun:test'
import { namesOf, type Holder } from '../in-the-way.ts'

const holder = (more: Partial<Holder> = {}): Holder => ({ pid: 4711, program: 'pg_dump', login: 'backup', since: new Date('2027-01-01T02:00:04.123Z'), transaction: '7/12', ...more })

test('whoever is in the way has a name that an operator can look for', () => {
  expect(namesOf([])).toBe('')
  expect(namesOf([holder()])).toBe('"pg_dump" (process 4711, login backup, since 2027-01-01T02:00:04Z)')
  expect(namesOf([holder({ program: null, login: null, since: null })])).toBe('a program without a name (process 4711)')
  expect(namesOf([holder({ pid: 0, program: null, login: null, since: null, transaction: null })])).toBe('a prepared transaction that nobody ended (pg_prepared_xacts)')
  // a name that somebody else has given stays one line
  expect(namesOf([holder({ program: 'a "b"\nc', since: null })])).toBe('"a \\"b\\"\\nc" (process 4711, login backup)')
  expect(namesOf([1, 2, 3, 4, 5].map((pid) => holder({ pid, login: null, since: null })))).toBe('"pg_dump" (process 1), "pg_dump" (process 2), "pg_dump" (process 3), 2 more')
})
