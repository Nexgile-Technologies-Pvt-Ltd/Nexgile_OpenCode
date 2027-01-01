import { describe, expect, test } from 'bun:test'
import { aboutKey, asText, type FileToLock, lockFile, lockValue, madeUpKeyText, madeUpPublicText, NEW_KEYS, newKeyText, once, openFile, openValue, readProtectKey, signText, checkText, utf8 } from '../index.ts'

const at = new Date('2027-01-04T08:00:00Z')
const together = async (bytes: AsyncIterable<Uint8Array>): Promise<Uint8Array> => new Uint8Array(Buffer.concat(await Array.fromAsync(bytes)))
const USER = 'Acme payroll <payroll@acme.test>'

describe('a new key', () => {
  test.each([...NEW_KEYS])('of the kind %s works, is told without its secret half, and is another one each time', async (kind) => {
    const [text, other] = [await newKeyText(kind, { user: USER, at }), await newKeyText(kind, { user: USER, at })]
    const about = await aboutKey(text)
    expect(about).toMatchObject({ kind, isWhole: true, until: null })
    expect((await aboutKey(other)).id).not.toBe(about.id)
    const [whole, half] = [{ name: 'own', keys: [await readProtectKey(text)] }, { name: 'own', keys: [await readProtectKey(about.publicText ?? text)] }]
    if (about.can.includes('lock')) {
      const way = kind === 'secret' ? 'aes-256-gcm' : kind === 'rsa' ? 'rsa-oaep-256' : 'openpgp'
      const locking = { way, layout: null, boundTo: null, signer: null, now: at } as const
      const { text: locked } = await lockValue(utf8('4812.50'), { ...locking, rings: [half] })
      expect(asText((await openValue(locked, { ...locking, rings: [whole] })).clear)).toBe('4812.50')
      if (kind === 'openpgp') {
        const file: FileToLock = { name: 'a.txt', size: 5, read: () => once(utf8('hello')) }
        const bytes = await together(lockFile(file, { ...locking, rings: [half] }).bytes)
        expect(Buffer.from(await together(openFile({ size: bytes.length, read: (from, to) => once(bytes.subarray(from, to)) }, { ...locking, rings: [whole] }, () => {}))).toString()).toBe('hello')
      }
    }
    const way = kind === 'secret' ? 'hmac-sha256' : kind === 'rsa' ? 'rsa-pss-sha256' : kind
    const { signature } = await signText(once(utf8('text')), { way, rings: [whole], as: 'base64', now: at })
    expect(await checkText(once(utf8('text')), signature, { way, rings: [half], as: 'base64', now: at })).toMatchObject({ valid: true })
    // what a partner gets has nothing of the secret half
    if (about.publicText !== null) {
      expect(about.publicText).not.toContain('PRIVATE')
      expect(await aboutKey(about.publicText)).toMatchObject({ id: about.id, isWhole: false, publicText: about.publicText })
    }
  })

  test('of OpenPGP says whose it is and until when, and nobody locks for it after that', async () => {
    const until = new Date('2028-01-04T08:00:00Z')
    const text = await newKeyText('openpgp', { user: ` ${USER} `, at, until })
    expect(await aboutKey(text)).toMatchObject({ users: [USER], until, can: ['lock', 'sign'], fingerprint: expect.stringMatching(/^[0-9a-f]{40}$/) })
    const locking = { way: 'openpgp', layout: null, boundTo: null, signer: null, rings: [{ name: 'own', keys: [await readProtectKey(text)] }] } as const
    await expect(lockValue(utf8('x'), { ...locking, now: new Date('2028-01-05T00:00:00Z') })).rejects.toMatchObject({ code: 'key_ended' })
    for (const user of ['', '  ', 'a\nb', 'x'.repeat(201)]) await expect(newKeyText('openpgp', { user, at })).rejects.toMatchObject({ code: 'key_not_right' })
  })
})

test('what a key can do is told by the key itself', async () => {
  const can = async (text: string) => (await aboutKey(text)).can
  expect(await can('a password of a partner')).toEqual(['sign'])
  expect(await can(madeUpKeyText('a', 'aes-256-gcm'))).toEqual(['lock', 'sign'])
  expect(await can(madeUpKeyText('a', 'ed25519'))).toEqual(['sign'])
  expect(await can(await madeUpPublicText('a', 'openpgp'))).toEqual(['lock', 'sign'])
  expect(await aboutKey(madeUpKeyText('a', 'rsa-oaep-256'))).toMatchObject({ bits: 2048, can: ['lock', 'sign'], isWhole: true })
  await expect(aboutKey('-----BEGIN PRIVATE' + ' KEY-----\nabc')).rejects.toMatchObject({ code: 'key_not_right' })
})
