/** What Instagram needs to know of a picture before a person is asked (APP-2, #2147). The rest is tested against its made-up copy, in packages/agent-runtime. */
import { expect, test } from 'bun:test'
import { sizeOfJpg } from '../instagram.ts'

const FRAME = [0xff, 0xc0, 0, 17, 8, 0, 16, 0, 32, 3, 1, 1, 1]

test('a JPG says itself how large it is, also behind what a camera has written into it', () => {
  for (const before of [[], [0xff, 0xe1, 0, 4, 1, 2], [0xff, 0xff], [0xff, 0xc4, 0, 3, 9]].map((one) => (one.length === 2 ? [0xff] : one))) expect(sizeOfJpg(new Uint8Array([0xff, 0xd8, ...before, ...FRAME]))).toEqual({ height: 16, width: 32 })
})
test('bytes that are no JPG have no size', () => {
  for (const wrong of [[0x89, 0xd8, ...FRAME], [0xff, 0xd9, ...FRAME], [0xff, 0xd8, 0, ...FRAME.slice(1)], [0xff, 0xd8], []]) expect(sizeOfJpg(new Uint8Array(wrong))).toBeNull()
})
