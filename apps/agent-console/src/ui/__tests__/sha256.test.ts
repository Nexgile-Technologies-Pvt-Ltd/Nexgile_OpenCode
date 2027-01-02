import { expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { sha256Of } from '../sha256.ts'

test('it is the digest that the Runtime counts, at each length around the end of a block and of a large file', async () => {
  for (const length of [...Array.from({ length: 131 }, (_, at) => at), 65_536, 65_537, 3_000_001]) {
    const bytes = new Uint8Array(randomBytes(length))
    expect([length, await sha256Of(bytes)]).toEqual([length, createHash('sha256').update(bytes).digest('hex')])
  }
})
