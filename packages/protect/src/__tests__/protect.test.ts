import { describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import type { ProtectWay } from '@nexgile/agent-spec/protect'
import { lockAes } from '../aes.ts'
import { type Checked, checkText, collected, type KeyRing, lockFile, lockValue, type Locking, madeUpKeyText, once, openFile, openValue, ProtectProblem, readProtectKey, readSignedText, signInside, signText, utf8 } from '../index.ts'
import { armored } from '../openpgp/armor.ts'
import { makePgpKey } from '../openpgp/make.ts'
import { fileOf, locking, NOW, odd, partner, ring, signing } from './support.ts'

const codeOf = async (work: Promise<unknown>): Promise<string> => work.then(() => 'it worked', (error: unknown) => (error instanceof ProtectProblem ? error.code : `broke: ${String(error)}`))
const saysOf = async (work: Promise<unknown>): Promise<string> => work.then(() => 'it worked', (error: unknown) => (error instanceof ProtectProblem ? error.message : `broke: ${String(error)}`))
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const LOCK = ['aes-256-gcm', 'rsa-oaep-256', 'openpgp'] as const
const SIGN = ['hmac-sha256', 'rsa-sha256', 'rsa-pss-sha256', 'ed25519', 'openpgp'] as const

describe('a text', () => {
  for (const way of LOCK) {
    test(`goes in and comes out again with ${way}, whatever it is`, async () => {
      const by = await locking(way)
      for (const text of ['', ' ', 'a', 'Jörg Größe 🚀 مرحبا', 'x'.repeat(100_000), '-----BEGIN PGP MESSAGE-----', 'a.b.c.d.e', '\r\n\0']) {
        const locked = await lockValue(utf8(text), by)
        expect(locked.key).toMatch(/^ours\.[0-9a-f]{16}$/)
        const opened = await openValue(locked.text, by)
        expect(textOf(opened.clear)).toBe(text)
        expect(opened.key).toBe(locked.key)
      }
    })

    test(`the same text twice looks different with ${way}`, async () => {
      const by = await locking(way)
      const all = await Promise.all(Array.from({ length: 20 }, async () => (await lockValue(utf8('DE02 1203'), by)).text))
      expect(new Set(all).size).toBe(20)
      expect(all.some((text) => text.includes('DE02') || text.includes(Buffer.from('DE02 1203').toString('base64url')))).toBe(false)
    })

    test(`after the key was renewed, ${way} opens what was locked before, and locks with the new one`, async () => {
      const before = await lockValue(utf8('a contract'), await locking(way))
      const renewed = await locking(way, { rings: [{ name: 'ours', keys: [...(await ring(way, 'newer')).keys, ...(await ring(way, 'ours')).keys] }] })
      expect(await openValue(before.text, renewed)).toMatchObject({ key: before.key })
      const after = await lockValue(utf8('a contract'), renewed)
      expect(after.key).not.toBe(before.key)
      expect(await openValue(after.text, renewed)).toMatchObject({ key: after.key })
      // whoever has only the old one does not open the new text, and hears which key it wants
      expect(await codeOf(openValue(after.text, await locking(way)))).toBe('other_key')
      expect(await saysOf(openValue(after.text, await locking(way)))).toContain(way === 'openpgp' ? 'and the area has another one here' : after.key)
    })
  }

  test('opens only together with what it belongs to', async () => {
    for (const way of ['aes-256-gcm', 'rsa-oaep-256'] as const) {
      for (const layout of way === 'aes-256-gcm' ? [null, { as: 'hex' as const }] : [null]) {
        const by = await locking(way, { layout, boundTo: 'contract 4711' })
        const { text } = await lockValue(utf8('100.00'), by)
        expect(textOf((await openValue(text, by)).clear)).toBe('100.00')
        expect(await codeOf(openValue(text, { ...by, boundTo: 'contract 4712' }))).toBe('cannot_open')
        expect(await codeOf(openValue(text, { ...by, boundTo: null }))).toBe('cannot_open')
        const free = await lockValue(utf8('100.00'), { ...by, boundTo: null })
        expect(await codeOf(openValue(free.text, by))).toBe('cannot_open')
      }
    }
  })

  test('in a layout of a partner: each order and each way to write it, and the key of before is tried too', async () => {
    const orders = [['nonce', 'text', 'tag'], ['nonce', 'tag', 'text'], ['text', 'nonce', 'tag'], ['text', 'tag', 'nonce'], ['tag', 'nonce', 'text'], ['tag', 'text', 'nonce']] as const
    for (const as of ['base64', 'base64url', 'hex'] as const) {
      for (const order of orders) {
        const by = await locking('aes-256-gcm', { layout: { as, order } })
        const { text } = await lockValue(utf8('Größe'), by)
        expect(Buffer.from(text, as)).toHaveLength(12 + 7 + 16)
        const renewed = { ...by, rings: [await ring('aes-256-gcm', 'newer', 'ours')] }
        expect(textOf((await openValue(text, renewed)).clear)).toBe('Größe')
        for (const other of orders) if (other !== order) expect(await codeOf(openValue(text, { ...by, layout: { as, order: other } }))).toBe('cannot_open')
      }
    }
  })

  test('what is no locked text says so, and what is locked in another way too', async () => {
    const aes = await locking('aes-256-gcm')
    for (const text of ['', 'hello', 'a.b.c.d.e', '{}', `${Buffer.from('{"alg":1}').toString('base64url')}....`]) expect(await codeOf(openValue(text, aes))).toBe('not_locked')
    const head = (more: object): string => `${Buffer.from(JSON.stringify(more)).toString('base64url')}.QQ.QQ.QQ.QQ`
    for (const more of [{ alg: 'dir', enc: 'A128CBC-HS256' }, { alg: 'RSA1_5', enc: 'A256GCM' }, { alg: 'RSA-OAEP', enc: 'A256GCM' }, { alg: 'dir', enc: 'A256GCM', zip: 'DEF' }, { alg: 'dir', enc: 'A256GCM', crit: ['b64'] }, { alg: 'none' }]) {
      expect(await codeOf(openValue(head(more), aes))).toBe('way_not_offered')
    }
    expect(await codeOf(openValue((await lockValue(utf8('a'), await locking('rsa-oaep-256'))).text, aes))).toBe('way_not_offered')
    expect(await codeOf(openValue('not hex', { ...aes, layout: { as: 'hex' } }))).toBe('not_locked')
    expect(await codeOf(openValue('00ff', { ...aes, layout: { as: 'hex' } }))).toBe('cannot_open')
    expect(await codeOf(openValue('hello', await locking('openpgp')))).toBe('not_locked')
  })

  test('one block of RSA holds a few letters, and says how many', async () => {
    const by = await locking('rsa-oaep-256', { layout: { as: 'base64' } })
    expect(textOf((await openValue((await lockValue(utf8('x'.repeat(190)), by)).text, by)).clear)).toHaveLength(190)
    expect(await saysOf(lockValue(utf8('x'.repeat(191)), by))).toBe('One block of this RSA key holds 190 bytes, and the text has 191. Leave the layout out: then a text can be as long as you like.')
  })

  test('with the public half alone nobody opens and nobody signs', async () => {
    for (const way of ['rsa-oaep-256', 'openpgp'] as const) {
      const by = await locking(way, { rings: [await partner(way, 'ours')] })
      const { text } = await lockValue(utf8('a'), by)
      expect(await codeOf(openValue(text, by))).toBe('key_not_right')
      expect(textOf((await openValue(text, await locking(way))).clear)).toBe('a')
    }
    for (const way of ['rsa-sha256', 'rsa-pss-sha256', 'ed25519', 'openpgp'] as const) expect(await codeOf(signText(once(utf8('a')), await signing(way, { rings: [await partner(way, 'ours')] })))).toBe('key_not_right')
  })
})

test('a nonce is never used twice: one million texts have one million', () => {
  const key = randomBytes(32)
  const seen = new Set<string>()
  const nothing = new Uint8Array(0)
  for (let index = 0; index < 1_000_000; index++) seen.add(Buffer.from(lockAes(nothing, { key }).nonce).toString('latin1'))
  expect(seen.size).toBe(1_000_000)
}, 60_000)

describe('a file', () => {
  const through = async (bytes: Uint8Array, by: Locking, opens: Locking = by) => {
    const locked = (await collected(lockFile(fileOf(bytes), by).bytes))!
    let said: { name: string | null; key: string } | null = null
    const clear = (await collected(openFile(fileOf(locked), opens, (one) => (said = one))))!
    return { locked, clear, said: said as { name: string | null; key: string } | null }
  }

  test('goes in and comes out again, whatever its size', async () => {
    for (const way of ['aes-256-gcm', 'openpgp'] as const) {
      const by = await locking(way)
      for (const size of [0, 1, 15, 16, 17, 999, 1000, 1001, 65_535, 65_536, 65_537, 300_000]) {
        const bytes = new Uint8Array(randomBytes(size))
        const { clear, said } = await through(bytes, by)
        expect(Buffer.from(clear).equals(bytes)).toBe(true)
        expect(said).toMatchObject({ key: expect.stringMatching(/^ours\./), name: way === 'openpgp' ? 'salaries.csv' : null })
      }
    }
  })

  test('after a renewal, in our form and in the layout of a partner, which says no key', async () => {
    const bytes = new Uint8Array(randomBytes(5000))
    for (const layout of [null, { as: 'base64' as const, order: ['nonce', 'text', 'tag'] as const }]) {
      const by = await locking('aes-256-gcm', { layout })
      const { clear, said } = await through(bytes, by, { ...by, rings: [await ring('aes-256-gcm', 'newer', 'other', 'ours')] })
      expect(Buffer.from(clear).equals(bytes)).toBe(true)
      expect(said?.key).toBe((await lockValue(bytes, by)).key.replace('ours', 'newer'))
    }
  })

  test('nothing says that it is right before its end', async () => {
    for (const way of ['aes-256-gcm', 'openpgp'] as const) {
      const by = await locking(way)
      const { locked } = await through(new Uint8Array(randomBytes(200_000)), by)
      locked[locked.length - 1]! ^= 1
      let isDone = false
      expect(await codeOf(collected(openFile(fileOf(locked), by, () => (isDone = true))))).toBe('cannot_open')
      expect(isDone).toBe(false)
      expect(await codeOf(collected(openFile(fileOf(locked.slice(0, 100_000)), by, () => (isDone = true))))).toBe('cannot_open')
      expect(isDone).toBe(false)
    }
  })

  test('its first line belongs to it: another name of a key there is found', async () => {
    const by = await locking('aes-256-gcm', { boundTo: 'December' })
    const { locked } = await through(utf8('salaries'), by)
    expect(textOf(locked).split('\n')[0]).toMatch(/^nexgile-locked 1 ours\.[0-9a-f]{16}$/)
    expect(await codeOf(collected(openFile(fileOf(locked), { ...by, boundTo: 'January' }, () => {})))).toBe('cannot_open')
    const other = utf8(textOf(locked.slice(0, 40)).replace('ours', 'mine'))
    expect(await codeOf(collected(openFile(fileOf(new Uint8Array([...other, ...locked.slice(40)])), by, () => {})))).toBe('cannot_open')
    expect(await codeOf(collected(openFile(fileOf('name;amount\n1;2\n'), by, () => {})))).toBe('not_locked')
    expect(await codeOf(collected(openFile(fileOf(''), by, () => {})))).toBe('not_locked')
  })

  test('RSA alone takes none', async () => {
    const by = await locking('rsa-oaep-256')
    expect(() => lockFile(fileOf('a'), by)).toThrow('A file is locked with AES-256-GCM or with OpenPGP')
    expect(await codeOf(collected(openFile(fileOf('a'), by, () => {})))).toBe('way_not_offered')
  })

  test('of OpenPGP, for several, any of them opens it', async () => {
    const by = await locking('openpgp', { rings: [await partner('openpgp', 'theirs'), await ring('openpgp', 'ours')] })
    const locked = (await collected(lockFile(fileOf('salaries'), by).bytes))!
    for (const name of ['ours', 'theirs']) expect(textOf((await collected(openFile(fileOf(locked), await locking('openpgp', { rings: [await ring('openpgp', name)] }), () => {})))!)).toBe('salaries')
    expect(await codeOf(collected(openFile(fileOf(locked), await locking('openpgp', { rings: [await ring('openpgp', 'third')] }), () => {})))).toBe('other_key')
  })

  test('that has to be signed, and is not, or by somebody else, is not given out', async () => {
    const wants = await locking('openpgp', { signer: await partner('openpgp', 'theirs') })
    const from = async (signer: KeyRing | null) => fileOf((await collected(lockFile(fileOf('salaries'), await locking('openpgp', { signer })).bytes))!)
    expect(textOf((await collected(openFile(await from(await ring('openpgp', 'theirs')), wants, () => {})))!)).toBe('salaries')
    expect(await saysOf(collected(openFile(await from(null), wants, () => {})))).toBe('There is no signature. The step wants a signature of "theirs", so nothing of it is given out.')
    expect(await codeOf(collected(openFile(await from(await ring('openpgp', 'third')), wants, () => {})))).toBe('signature_wrong')
  })

  test('with 50 MB goes through in under five seconds, and is never whole in the memory', async () => {
    const size = 50 * 1024 * 1024
    const piece = new Uint8Array(randomBytes(1024 * 1024))
    const big = { name: 'big.bin', size, read: async function* (from: number, to: number) { for (let at = from; at < to; at += piece.length) yield piece.subarray(0, Math.min(piece.length, to - at)) } }
    for (const way of ['aes-256-gcm', 'openpgp'] as const) {
      const by = await locking(way)
      Bun.gc(true)
      const began = performance.now()
      let most = 0
      // the locked bytes go to where they are kept, as in the Runtime
      const kept: Uint8Array[] = []
      for await (const bytes of lockFile(big, by).bytes) kept.push(bytes.slice())
      const locked = kept.reduce((sum, { length }) => sum + length, 0)
      const source = { size: locked, read: async function* (from: number, to: number) { let at = 0; for (const bytes of kept) { const [a, b] = [Math.max(0, from - at), Math.min(bytes.length, to - at)]; if (a < b) yield bytes.subarray(a, b); at += bytes.length } } }
      let opened = 0
      for await (const bytes of openFile(source, by, () => {})) {
        most = Math.max(most, bytes.length)
        opened += bytes.length
      }
      expect(opened).toBe(size)
      expect(performance.now() - began).toBeLessThan(5000)
      expect(most).toBeLessThanOrEqual(2 * 1024 * 1024)
    }
  }, 30_000)
})

describe('a signature', () => {
  for (const way of SIGN) {
    test(`with ${way} is right for this text and for no other`, async () => {
      for (const as of way === 'openpgp' ? (['base64'] as const) : (['base64', 'base64url', 'hex', 'jws'] as const)) {
        const by = await signing(way, { as })
        for (const text of ['', 'Dear Acme 🚀']) {
          const { signature, key } = await signText(once(utf8(text)), by)
          expect(await checkText(once(utf8(text)), signature, by)).toMatchObject({ valid: true, problem: null, signatures: [{ key }] })
          expect(await checkText(once(utf8(`${text}.`)), signature, by)).toMatchObject({ valid: false, problem: 'changed' })
          expect((await checkText(once(utf8(text)), signature, { ...by, rings: [await ring(way, 'theirs')] })).valid).toBe(false)
          for (const wrong of ['', 'hello', signature.slice(0, -8), `${signature}AAAA`]) if (way !== 'openpgp' || !wrong.includes('END PGP')) expect((await checkText(once(utf8(text)), wrong, by)).valid).toBe(false)
        }
      }
    })

    test(`of before a renewal is still right with ${way}`, async () => {
      const { signature, key } = await signText(once(utf8('a')), await signing(way))
      const renewed = await signing(way, { rings: [{ name: 'ours', keys: [...(await ring(way, 'newer')).keys, ...(await ring(way, 'ours')).keys] }] })
      expect(await checkText(once(utf8('a')), signature, renewed)).toMatchObject({ valid: true, signatures: [{ key }] })
      expect((await signText(once(utf8('a')), renewed)).key).not.toBe(key)
    })
  }

  test('by two: each of them has to have signed exactly this', async () => {
    const both = await signing('openpgp', { rings: [await ring('openpgp', 'ours'), await ring('openpgp', 'theirs')] })
    const { signature } = await signText(once(utf8('a')), both)
    expect(await checkText(once(utf8('a')), signature, both)).toMatchObject({ valid: true, signatures: [{ key: expect.stringMatching(/^ours\./) }, { key: expect.stringMatching(/^theirs\./) }] })
    const one = await signText(once(utf8('a')), await signing('openpgp'))
    expect(await checkText(once(utf8('a')), one.signature, both)).toMatchObject({ valid: false, problem: 'unknown_key' })
    // whoever wants only ours does not mind that somebody else has signed too, and hears that nobody knows them
    expect(await checkText(once(utf8('a')), signature, await signing('openpgp'))).toMatchObject({ valid: true, signatures: [{ problem: null }, { key: null, problem: 'unknown_key' }] })
  })

  test('a message that is signed and not locked gives its text and says who has signed', async () => {
    let checked: Checked | null = null
    const text = await collected(readSignedText(once(odd('message-only-signed')), await signing('openpgp', { rings: [await partner('openpgp', 'theirs')] }), (one) => (checked = one)))
    expect(textOf(text!)).toContain('Jörg Größe')
    expect(checked as Checked | null).toMatchObject({ valid: true })
  })

  test('a file that people can read, with its signature below: the same, and one that is larger than a letter is not read', async () => {
    const by = await signing('openpgp', { rings: [await ring('openpgp', 'theirs')] })
    const read = async (file: Uint8Array, pieces = file.length) => {
      let checked: Checked | null = null
      const parts = (async function* () { for (let at = 0; at < file.length; at += pieces) yield file.subarray(at, at + pieces) })()
      const text = await collected(readSignedText(parts, by, (one) => (checked = one)))
      return { text: textOf(text!), checked: checked as Checked | null }
    }
    const clear = 'Dear Jörg,\n- two lamps\n-----BEGIN nothing-----\n\nJo'
    const letter = await signInside(utf8(clear), by)
    expect(textOf(letter)).toStartWith('-----BEGIN PGP SIGNED MESSAGE-----\n')
    // it comes in one piece, or in small ones that cut its first line
    for (const pieces of [letter.length, 7]) expect(await read(letter, pieces)).toMatchObject({ text: clear, checked: { valid: true } })
    expect(await read(utf8(textOf(letter).replaceAll('\n', '\r\n')))).toMatchObject({ text: clear, checked: { valid: true } })
    expect(await read(utf8(textOf(letter).replace('two', 'ten')))).toMatchObject({ checked: { valid: false, problem: 'changed' } })
    await expect(read(utf8(textOf(letter).slice(0, 80)))).rejects.toMatchObject({ name: 'ProtectProblem' })
    await expect(read(await signInside(utf8('a\n'.repeat(9 * 1024 * 1024)), by))).rejects.toMatchObject({ code: 'too_large', message: expect.stringContaining('16 MB') })
    await expect(signInside(new Uint8Array([0xff, 0xfe]), by)).rejects.toMatchObject({ message: 'Only a text can stand in a signed letter.' })
  })

  test('that is right, of a key or a certificate that has run out or was taken back, does not count', async () => {
    const clear = 'name;account;amount\nJörg Größe 🚀;DE02 1203 0000 0000 2020 51;4.711,00\n'
    const about = async (signature: string, key: string) => checkText(once(utf8(clear)), odd(signature), await signing('openpgp', { rings: [{ name: 'provider', keys: [await readProtectKey(armored(odd(key), 'PRIVATE KEY BLOCK'))] }] }))
    expect(await about('signature-of-ended', 'key-ended')).toMatchObject({ valid: false, problem: 'key_ended' })
    expect(await about('signature-of-taken-back', 'key-taken-back')).toMatchObject({ valid: false, problem: 'key_taken_back' })
    const theirs = await signing('openpgp', { rings: [await ring('openpgp', 'theirs')] })
    expect(await checkText(once(utf8(clear)), odd('signature-ended'), theirs)).toMatchObject({ valid: false, problem: 'ended' })
    const certificate = `-----BEGIN CERTIFICATE-----\n${Buffer.from(odd('certificate-ed25519')).toString('base64')}\n-----END CERTIFICATE-----`
    const provider = await readProtectKey(certificate)
    const rings = [{ name: 'provider', keys: [provider] }]
    const until = provider.kind === 'ed25519' ? provider.until! : NOW
    const { signature } = await signText(once(utf8('a')), await signing('ed25519'))
    expect(await checkText(once(utf8('a')), signature, { ...(await signing('ed25519', { rings })), now: new Date(until.getTime() - 1000) })).toMatchObject({ valid: true })
    expect(await checkText(once(utf8('a')), signature, { ...(await signing('ed25519', { rings })), now: new Date(until.getTime() + 1000) })).toMatchObject({ valid: false, problem: 'key_ended' })
  })

  test('with an old digest does not count', async () => {
    const { ringOf } = await import('./support.ts')
    const by = await signing('openpgp', { rings: [await ringOf('gpg-rsa', 'openpgp')] })
    expect(await checkText(once(utf8('a')), odd('signature-sha1'), by)).toMatchObject({ valid: false, problem: 'weak' })
  })
})

describe('what is old and weak is refused, and says what to do', () => {
  test('messages of OpenPGP', async () => {
    const by = await locking('openpgp')
    const open = (name: string) => collected(openFile(fileOf(odd(name)), by, () => {}))
    expect(await saysOf(open('message-old-cipher'))).toBe('This message is locked with CAST5, which is not offered here. Ask its sender to lock it with AES.')
    expect(await saysOf(open('message-bzip2'))).toContain('packed with bzip2')
    expect(await saysOf(open('message-password'))).toContain('locked with a password and not with a key')
    expect(await codeOf(open('message-only-signed'))).toBe('not_locked')
    expect(await codeOf(open('message-for-another'))).toBe('other_key')
    // a message without the digest at its end
    expect(await codeOf(collected(openFile(fileOf(new Uint8Array([0xc9, 5, 1, 2, 3, 4, 5])), by, () => {})))).toBe('way_not_offered')
  })

  test('keys of OpenPGP', async () => {
    const read = (name: string) => readProtectKey(armored(odd(name), 'PRIVATE KEY BLOCK'))
    expect(await saysOf(read('key-small'))).toContain('has 1024 bits, and somebody can break it')
    expect(await saysOf(read('key-dsa'))).toContain('is for DSA, which is not offered')
    expect(await saysOf(read('key-password'))).toContain('locked with a password')
    for (const name of ['key-ended', 'key-taken-back']) {
      const rings = [{ name: 'provider', keys: [await read(name)] }]
      expect(await codeOf(lockValue(utf8('a'), await locking('openpgp', { rings })))).toBe('key_ended')
      expect(await codeOf(signText(once(utf8('a')), await signing('openpgp', { rings })))).toBe('key_ended')
    }
    expect(await saysOf(lockValue(utf8('a'), await locking('openpgp', { rings: [{ name: 'provider', keys: [await read('key-ended')] }] })))).toBe('This OpenPGP key has run out on 2025-01-01. Ask its owner for one that goes on.')
    const two = `${madeUpKeyText('ours', 'openpgp')}\n${madeUpKeyText('theirs', 'openpgp')}`
    expect(await saysOf(readProtectKey(two))).toContain('has several OpenPGP keys')
  })

  test('a key that somebody put below the one of another person does not count', async () => {
    const seeds = { sign: randomBytes(32), lock: randomBytes(32) }
    const [mine, theirs] = [makePgpKey({ user: 'Mine', at: NOW, until: null, seeds }), madeUpKeyText('theirs', 'openpgp')]
    const { blocksOf } = await import('../openpgp/armor.ts')
    const { ByteReader } = await import('../openpgp/bytes.ts')
    const { nextPacket, packet, smallBody } = await import('../openpgp/packets.ts')
    const packets = async (text: string) => {
      const reader = new ByteReader(once(blocksOf(text)[0]!.bytes))
      const all: Uint8Array[] = []
      for (let one = await nextPacket(reader); one; one = await nextPacket(reader)) all.push(packet(one.tag, await smallBody(one)))
      return all
    }
    // the first key, its name and its signature are theirs, and what locks is mine
    const [a, b] = [await packets(theirs), await packets(mine)]
    const mixed = await readProtectKey(armored(new Uint8Array(Buffer.concat([...a.slice(0, 3), ...b.slice(3)])), 'PRIVATE KEY BLOCK'))
    expect(await codeOf(lockValue(utf8('a'), await locking('openpgp', { rings: [{ name: 'mixed', keys: [mixed] }] })))).toBe('key_not_right')
  })
})

describe('a key that an administrator gives', () => {
  const hex = madeUpKeyText('ours', 'aes-256-gcm')
  const bytes = Buffer.from(hex, 'hex')

  test('for AES can be hex or base64, and is the same key', async () => {
    const all = await Promise.all([hex, hex.toUpperCase(), `hex:${hex}`, bytes.toString('base64'), bytes.toString('base64url'), `base64:${bytes.toString('base64')}`, ` ${hex}\n`].map(readProtectKey))
    expect(new Set(all.map(({ id }) => id)).size).toBe(1)
  })

  test('of the wrong length or kind says what is wrong, and never the key', async () => {
    const withKey = async (text: string, way: ProtectWay = 'aes-256-gcm') => {
      const rings = [{ name: 'payroll', keys: [await readProtectKey(text)] }]
      return way === 'aes-256-gcm' ? saysOf(lockValue(utf8('a'), await locking(way, { rings }))) : saysOf(signText(once(utf8('a')), await signing(way as 'ed25519', { rings })))
    }
    expect(await withKey(bytes.subarray(0, 16).toString('base64'))).toBe('The key "payroll" is no key for AES-256: it is 16 bytes long. It has to be 32 bytes, written as 64 letters of hex or as base64.')
    expect(await withKey('correct horse battery staple')).toContain('neither hex nor base64')
    expect(await withKey(madeUpKeyText('ours', 'ed25519'))).toContain('a key of another kind')
    expect(await withKey('short', 'hmac-sha256')).toContain('has 5 letters')
    expect(await withKey(madeUpKeyText('ours', 'rsa-sha256'), 'ed25519')).toBe('The key "payroll" is no key for Ed25519.')
    expect(await withKey(hex, 'rsa-sha256')).toBe('The key "payroll" is no key for RSA.')
    for (const [text, says] of [
      ['hex:abc', 'not written in hex'], ['-----BEGIN PRIVATE KEY-----\nabc', 'was cut'], ['-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----', 'cannot be read'], // gitleaks:allow: a test value, not a secret (OPS-05)
      ['-----BEGIN ENCRYPTED PRIVATE KEY-----\nabc\n-----END ENCRYPTED PRIVATE KEY-----', 'locked with a password'], ['-----BEGIN PGP PUBLIC KEY BLOCK-----\nabc', 'one of its parts is not as it has to be'], // gitleaks:allow: a test value, not a secret (OPS-05)
    ] as const) expect(await saysOf(readProtectKey(text))).toContain(says)
  })

  test('as a certificate with its private key, which have to belong together', async () => {
    const pem = (name: string): string => `-----BEGIN CERTIFICATE-----\n${Buffer.from(odd(name)).toString('base64')}\n-----END CERTIFICATE-----\n`
    const both = await readProtectKey(`${pem('certificate-rsa')}${madeUpKeyText('ours', 'rsa-sha256')}`)
    expect(both).toMatchObject({ kind: 'rsa', bits: 2048 })
    expect(both.id).toBe((await readProtectKey(madeUpKeyText('ours', 'rsa-sha256'))).id)
    expect(await saysOf(readProtectKey(`${pem('certificate-rsa')}${madeUpKeyText('theirs', 'rsa-sha256')}`))).toBe('The certificate and the private key do not belong together.')
    // nobody locks for a certificate that is over, and what was locked for it is still opened
    const until = both.kind === 'rsa' ? both.until! : NOW
    const rings = [{ name: 'ours', keys: [both] }]
    const by = await locking('rsa-oaep-256', { rings, now: new Date(until.getTime() - 1000) })
    const { text } = await lockValue(utf8('a'), by)
    const later = { ...by, now: new Date(until.getTime() + 1000) }
    expect(await codeOf(lockValue(utf8('a'), later))).toBe('key_ended')
    expect(textOf((await openValue(text, later)).clear)).toBe('a')
  })
})
