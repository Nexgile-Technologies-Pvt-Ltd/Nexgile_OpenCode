import { expect, test } from 'bun:test'
import { sha256 } from '../../store/objects.ts'
import { lookInto } from '../look.ts'

const text = 'order;amount\nA-1;12.50\n'
const given = () => new TextEncoder().encode(text)
const look = async (pieces: Uint8Array[], areCopies?: boolean) => {
  const found = await lookInto(
    { id: 'f-1', name: 'orders.csv', said: null, places: { size: text.length, read: async (from, to) => given().subarray(from, to) }, bytes: async function* () { yield* pieces }, ...(areCopies && { areCopies }) },
    null,
    () => new Date('2026-12-31T09:00:00Z'),
  )
  expect([found.state, found.digest]).toEqual(['ready', sha256(given())])
}

test('whoever had a file looked at still has its bytes, and what was read only for the look is given back', async () => {
  const own = given()
  await look([own])
  expect(new TextDecoder().decode(own)).toBe(text)
  const copies = [given().slice(0, 5), given().slice(5)]
  await look(copies, true)
  expect(copies.map(({ length }) => length)).toEqual([0, 0])
})
