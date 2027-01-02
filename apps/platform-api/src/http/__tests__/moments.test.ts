/** Moments in cursors (#2538). */
import { expect, test } from 'bun:test'
import { isMoment } from '../moments.ts'

test('a moment has microseconds, or milliseconds as an earlier release wrote it', () => {
  for (const said of ['2026-12-02T14:05:00.123456Z', '2026-12-02T14:05:00.123Z', '2028-02-29T23:59:59.999999Z', '0001-01-01T00:00:00.000000Z']) expect({ said, is: isMoment(said) }).toEqual({ said, is: true })
})

test('nothing else is one, also what the database would refuse or read as another day', () => {
  const not = [
    undefined, null, 5, '', 'yesterday', '2026-12-02', '2026-12-02T14:05:00Z', '2026-12-02T14:05:00.1234Z', '2026-12-02T14:05:00.1234567Z', '2026-12-02T14:05:00.123456+02:00', '2026-12-02 14:05:00.123456Z',
    '2026-02-30T00:00:00.000000Z', '2026-13-01T00:00:00.000000Z', '2026-12-02T24:00:00.000000Z', '2026-12-02T23:59:60.000000Z', '0000-01-01T00:00:00.000000Z', '+12026-12-02T14:05:00.123Z', '2026-12-02T14:05:00.123456Z\u0000', '2026-12-02T14:05:00.123456Z\n',
  ]
  for (const said of not) expect({ said, is: isMoment(said) }).toEqual({ said, is: false })
})
