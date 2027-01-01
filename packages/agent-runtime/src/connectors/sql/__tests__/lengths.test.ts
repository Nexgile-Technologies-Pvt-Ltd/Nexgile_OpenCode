import { expect, test } from 'bun:test'
import { lengthsOf } from '../lengths.ts'

const message = (sign: string, size: number): Buffer => {
  const all = Buffer.alloc(5 + size, 0xff)
  all.write(sign, 0, 'latin1')
  all.writeUInt32BE(size + 4, 1)
  return all
}
const MB = 1024 * 1024
const problemOf = (isIn: boolean, ...parts: Buffer[]): string | null => {
  const look = lengthsOf(() => isIn)
  try {
    for (const part of parts) look(part)
    return null
  } catch (error) {
    return (error as { code: string }).code
  }
}

test('messages that lie one behind the other, cut at every place', () => {
  const all = Buffer.concat([message('R', 4), message('S', 0), message('D', 300), message('Z', 1)])
  const isLong = Buffer.concat([all, message('D', 5).fill(0xff, 1, 5)])
  for (let at = 0; at <= all.length; at++) expect(problemOf(true, all.subarray(0, at), all.subarray(at))).toBeNull()
  for (let at = 0; at <= isLong.length; at++) expect(problemOf(true, isLong.subarray(0, at), isLong.subarray(at))).toBe('too_large')
  expect(problemOf(true, ...Array.from(all, (byte) => Buffer.of(byte)))).toBeNull()
})

test('before the account is in, nothing is long, and a length below four is none of PostgreSQL', () => {
  expect(problemOf(false, message('R', MB))).toBeNull()
  expect(problemOf(false, message('R', MB + 1).subarray(0, 5))).toBe('not_reachable')
  expect(problemOf(true, message('D', MB + 1).subarray(0, 5))).toBeNull()
  expect(problemOf(true, message('D', 64 * MB + 1).subarray(0, 5))).toBe('too_large')
  for (const isIn of [true, false]) expect(problemOf(isIn, Buffer.alloc(5))).toBe('not_reachable')
})
