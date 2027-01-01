/** What the relay and the Runtime of the agents share (SRC-10, STU-12): the signature, the code and the body. relay/__tests__/signatures.test.ts has each way to sign wrongly. */
import { expect, test } from 'bun:test'
import { generateKeyPairSync, sign } from 'node:crypto'
import { PAIRING_CODE, STUDIO_LINK_HEADERS, studioLinkSignedText } from '@nexgile/agent-spec/studio-link'
import { RELAY_CODE, relaySignedText } from '@nexgile/platform-client'
import { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { readJson, signedBytes } from '../body.ts'
import { hashOfCode, newPairingCode } from '../pairing.ts'
import { digestOf, problemOf, signedBy } from '../signatures.ts'

test('a request that the relay signed is none of a Runtime with the same key, and the other way round', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const of = { method: 'POST', path: '/x', time: '1800000000000', nonce: 'abcdefghijklmnop', digest: digestOf('{}') }
  const check = (signed: string, read: string) => problemOf({ text: read, signature: sign(null, Buffer.from(signed), privateKey).toString('base64url'), publicKey: (publicKey.export({ format: 'jwk' }) as { x: string }).x, time: of.time, now: Number(of.time), clockMs: 1000 })
  expect(check(relaySignedText(of), relaySignedText(of))).toBeNull()
  expect(check(studioLinkSignedText(of), studioLinkSignedText(of))).toBeNull()
  expect(check(relaySignedText(of), studioLinkSignedText(of))).toBe('signature_invalid')
  expect(check(studioLinkSignedText(of), relaySignedText(of))).toBe('signature_invalid')
})

test('what a request says of itself: all five headers in their form, or nothing', () => {
  const good = { id: '01934f5e-7a1b-7c3d-8e9f-0000000000c3', time: '1800000000000', nonce: 'n'.repeat(64), digest: digestOf(''), signature: 'A'.repeat(86) }
  const headers = (over: Partial<typeof good> = {}) => new Headers(Object.entries({ ...good, ...over }).map(([name, value]) => [STUDIO_LINK_HEADERS[name as keyof typeof good], value]))
  expect(signedBy(headers(), STUDIO_LINK_HEADERS)).toEqual(good)
  for (const name of Object.keys(good) as Array<keyof typeof good>) for (const wrong of ['', 'x', `${good[name]}x`, "' or 1=1 --"]) expect(signedBy(headers({ [name]: wrong }), STUDIO_LINK_HEADERS)).toBeNull()
})

test('a code is one that a person can read out, another one each time, and only its hash is kept', () => {
  const codes = Array.from({ length: 200 }, newPairingCode)
  for (const code of codes) expect([code, RELAY_CODE.test(code), PAIRING_CODE.test(code)]).toEqual([code, true, true])
  expect(new Set(codes).size).toBe(200)
  expect(Buffer.from(hashOfCode(codes[0]!)).toString('hex')).toBe(digestOf(codes[0]!))
})

test('a body that is not the signed one is refused before it is read, and a wrong one is described without its text', async () => {
  const stream = (text: string) => new Blob([text]).stream() as ReadableStream<Uint8Array>
  const wrong = () => new Error('another body')
  expect(new TextDecoder().decode(await signedBytes(stream('{"a":1}'), digestOf('{"a":1}'), wrong))).toBe('{"a":1}')
  expect(await signedBytes(undefined, digestOf(''), wrong)).toHaveLength(0)
  await expect(signedBytes(stream('{"a":2}'), digestOf('{"a":1}'), wrong)).rejects.toThrow('another body')

  const shape = z.object({ who: z.string().max(3) })
  const read = (text: string | Uint8Array) => {
    try {
      return readJson(typeof text === 'string' ? new TextEncoder().encode(text) : text, shape)
    } catch (err) {
      return err as ApiError
    }
  }
  expect(read('{"who":"Mia"}')).toEqual({ who: 'Mia' })
  for (const none of ['', '{', new Uint8Array([0xff, 0xfe])]) expect(read(none)).toMatchObject({ code: 'bad_request' })
  const refused = read('{"who":"Mia Chen"}') as ApiError
  expect(refused).toMatchObject({ code: 'validation_failed', details: [{ path: 'who', message: 'too_big' }] })
  expect(JSON.stringify([refused.message, refused.details])).not.toContain('Chen')
})
