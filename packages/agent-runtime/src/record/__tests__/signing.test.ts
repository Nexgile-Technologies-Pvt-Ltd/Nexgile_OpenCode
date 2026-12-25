import { expect, test } from 'bun:test'
import { readRuntimeKeys } from '../case-keys.ts'
import { createRecordVerifier, signersOf } from '../signing.ts'

const key = (byte: number) => Buffer.alloc(32, byte).toString('base64')

test('the current key signs, and what an older one signed is still right', () => {
  const [before] = signersOf(readRuntimeKeys([{ id: 'old', key: key(1) }]))
  const signed = { keyId: before.keyId, text: 'a list', signature: before.sign('a list') }
  const [now, ...older] = signersOf(readRuntimeKeys([{ id: 'new', key: key(2) }, { id: 'old', key: key(1) }]))
  expect([now.keyId === before.keyId, older.map((signer) => signer.keyId)]).toEqual([false, [before.keyId]])
  expect(createRecordVerifier([now, ...older].map((signer) => signer.publicKey)).check(signed)).toBe('right')
  expect(createRecordVerifier([now.publicKey]).check(signed)).toBe('unknown_key')
  // the key that signs is not the one that encrypts
  expect(Buffer.from(now.publicKey).toString('base64')).not.toBe(key(2))
})
