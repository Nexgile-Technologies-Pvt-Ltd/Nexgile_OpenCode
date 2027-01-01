import { describe, expect, test } from 'bun:test'
import { waysFor } from '@nexgile/agent-spec/protect'
import { checkText, once, openValue, ProtectProblem, readProtectKey, readSignedLetter, type StepToTry, theirKeys, type ToTry, tryStep, utf8 } from '../index.ts'
import { NOW } from './support.ts'

const SAID = 'Contract 4711\n- until 31 December 2027  \nJörg'
const text = (bytes: Uint8Array | null): string | null => bytes && new TextDecoder().decode(bytes)
const tried = (step: StepToTry, more: Partial<ToTry> = {}) => tryStep({ step, clear: utf8(SAID), file: null, boundTo: null, isInside: false, theirs: null, ...more }, NOW)
/** The key ring of the other side, out of nothing but what the page shows. */
const theirs = async (step: StepToTry, at = 0) => {
  const key = (await theirKeys(step))[at]!
  return { name: key.name, keys: [await readProtectKey(key.text)] }
}
const codeOf = (work: Promise<unknown>) => work.then(() => 'it worked', (error: unknown) => (error instanceof ProtectProblem ? error.code : `broke: ${String(error)}`))

describe('a try with made-up keys', () => {
  for (const does of ['encrypt', 'decrypt', 'sign', 'check'] as const) for (const way of waysFor(does)) {
    test(`goes there and back: ${does} with ${way}`, async () => {
      const step: StepToTry = { do: does, way, key: 'north' }
      const { made, clear, signature, signedBy } = await tried(step)
      if (does === 'encrypt' || does === 'decrypt') {
        expect(text(clear)).toBe(SAID)
        expect(text(made)).not.toContain('4711')
        expect({ signature, signedBy }).toEqual({ signature: null, signedBy: [] })
      } else expect({ clear, signature, signedBy }).toMatchObject({ clear: null, signature: { valid: true, problem: null }, signedBy: ['north'] })
      // what the other side has made comes in the same way
      if (does === 'decrypt' || does === 'check') expect(text((await tried(step, { theirs: made })).clear)).toBe(text(clear))
    })
  }

  test('the other side opens it with the key that the page shows, and checks with the public half', async () => {
    for (const way of ['aes-256-gcm', 'rsa-oaep-256', 'openpgp'] as const) {
      const step: StepToTry = { do: 'encrypt', way, key: 'north' }
      const { made } = await tried(step)
      const opened = await openValue(text(made)!, { way, rings: [await theirs(step)], layout: null, boundTo: null, signer: null, now: NOW })
      expect(text(opened.clear)).toBe(SAID)
    }
    for (const way of ['hmac-sha256', 'rsa-sha256', 'rsa-pss-sha256', 'ed25519', 'openpgp'] as const) {
      const step: StepToTry = { do: 'sign', way, key: 'acme-sign' }
      const { made } = await tried(step)
      expect(await checkText(once(utf8(SAID)), text(made)!, { way, rings: [await theirs(step)], as: 'base64', now: NOW })).toMatchObject({ valid: true })
    }
  })

  test('shows no private half where the other side needs the public one', async () => {
    const halves = async (step: StepToTry) => (await theirKeys(step)).map(({ name, half, text: key }) => `${name} ${half} ${/PRIVATE KEY/.test(key) ? 'private' : /PUBLIC KEY/.test(key) ? 'public' : 'hex'}`)
    expect(await halves({ do: 'encrypt', way: 'openpgp', key: 'north', more_keys: ['south'], sign_with: 'acme-sign' })).toEqual(['north private private', 'south private private', 'acme-sign public public'])
    expect(await halves({ do: 'decrypt', way: 'openpgp', key: 'acme', signed_by: 'north' })).toEqual(['acme public public', 'north private private'])
    expect(await halves({ do: 'decrypt', way: 'rsa-oaep-256', key: 'acme' })).toEqual(['acme public public'])
    expect(await halves({ do: 'sign', way: 'ed25519', key: 'acme' })).toEqual(['acme public public'])
    expect(await halves({ do: 'check', way: 'rsa-sha256', key: 'north' })).toEqual(['north private private'])
    expect(await halves({ do: 'encrypt', way: 'aes-256-gcm', key: 'north' })).toEqual(['north both hex'])
  })

  test('takes the layout of a partner, and what the text belongs to', async () => {
    const step: StepToTry = { do: 'decrypt', way: 'aes-256-gcm', key: 'north', layout: { as: 'hex', order: ['tag', 'nonce', 'text'] } }
    const { made, clear } = await tried(step, { boundTo: 'contract 7' })
    expect(text(made)).toMatch(/^[0-9a-f]+$/)
    expect(text(clear)).toBe(SAID)
    expect(await codeOf(tried(step, { boundTo: 'contract 8', theirs: made }))).toBe('cannot_open')
    expect(await codeOf(tried({ ...step, layout: { as: 'hex' } }, { boundTo: 'contract 7', theirs: made }))).toBe('cannot_open')
    expect(await codeOf(tried({ ...step, key: 'south' }, { boundTo: 'contract 7', theirs: made }))).toBe('cannot_open')
    expect(await codeOf(tried(step, { theirs: utf8('no hex at all') }))).toBe('not_locked')
  })

  test('takes a file there and back, and one that the other side has locked', async () => {
    const bytes = new Uint8Array(200_000).map((_, at) => (at * 7) % 251)
    for (const [way, layout] of [['aes-256-gcm', undefined], ['aes-256-gcm', { as: 'base64', order: ['nonce', 'tag', 'text'] }], ['openpgp', undefined]] as const) {
      const step: StepToTry = { do: 'decrypt', way, key: 'north', ...(layout && { layout: { as: layout.as, order: [...layout.order] } }) }
      const first = await tried(step, { clear: bytes, file: 'contract.pdf' })
      expect(first.clear).toEqual(bytes)
      expect((await tried(step, { clear: new Uint8Array(), file: 'contract.pdf.pgp', theirs: first.made })).clear).toEqual(bytes)
      const cut = first.made.subarray(0, first.made.length - 5)
      expect(['cannot_open', 'not_locked']).toContain(await codeOf(tried(step, { file: 'contract.pdf', theirs: cut })))
    }
    expect(await codeOf(tried({ do: 'encrypt', way: 'rsa-oaep-256', key: 'north' }, { file: 'contract.pdf' }))).toBe('way_not_offered')
  })

  test('a letter that is signed inside is one that the usual program takes', async () => {
    const step: StepToTry = { do: 'check', way: 'openpgp', key: 'north', more_keys: ['south'] }
    const { made, clear, signature, signedBy } = await tried(step, { isInside: true })
    expect(text(made)).toStartWith('-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\nContract 4711\n- - until 31 December 2027\nJörg\n-----BEGIN PGP SIGNATURE-----\n')
    expect({ clear: text(clear), signature, signedBy }).toMatchObject({ clear: 'Contract 4711\n- until 31 December 2027\nJörg', signature: { valid: true }, signedBy: ['north', 'south'] })
    const changed = text(made)!.replace('2027', '2028')
    expect(await tried(step, { isInside: true, theirs: utf8(changed) })).toMatchObject({ clear: null, signature: { valid: false, problem: 'changed' }, signedBy: [] })
    expect(await tried({ ...step, more_keys: ['east'] }, { isInside: true, theirs: made })).toMatchObject({ clear: null, signature: { valid: false, problem: 'unknown_key' } })
    // the same with the ends of lines of a mail
    expect((await readSignedLetter(text(made)!.replaceAll('\n', '\r\n'), { rings: [await theirs({ ...step, do: 'sign' })], now: NOW }))?.checked.valid).toBe(true)
  })

  test('says of a wrong signature that it is wrong, and does not fail', async () => {
    for (const way of waysFor('check')) {
      const { made } = await tried({ do: 'sign', way, key: 'north' })
      expect((await tried({ do: 'check', way, key: 'north' }, { clear: utf8(`${SAID}.`), theirs: made })).signature).toMatchObject({ valid: false, problem: 'changed' })
    }
  })
})
