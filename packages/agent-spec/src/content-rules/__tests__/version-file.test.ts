import { describe, expect, test } from 'bun:test'
import { generateKeys, keySigner, type Signer, type TrustedKey, verifyRelease } from '../../release/index.ts'
import { prepareRules, RULES_FILE_MOST_BYTES, type RulesVersion, signedRules, verifyRules } from '../index.ts'

const NOW = new Date('2027-03-01T08:00:00Z')
const VERSION: RulesVersion = {
  organization: { id: 'org-acme', name: 'Acme' }, number: 8, time: '2027-02-28T10:00:00Z', reason: 'Dates of birth are hidden now.', written_by: ['person:adam@acme.test'], approved_by: 'person:olivia@acme.test',
  rules: { content: { places: { input: { birth_date: 'hide' } } } },
}

async function person(name: string, more: Partial<TrustedKey> = {}): Promise<{ signer: Signer; trust: TrustedKey }> {
  const { public_key, private_key } = await generateKeys()
  const key = await keySigner(private_key)
  if (!key.ok) throw new Error(key.message)
  return { signer: key.signer, trust: { name, public_key, state: 'active', ...more } }
}
async function fileOf(version: RulesVersion | Record<string, unknown>, signer: Signer): Promise<Uint8Array> {
  const prepared = prepareRules(version as RulesVersion)
  if (!prepared.ok) throw new Error(prepared.message)
  return (await signedRules(prepared.file, { public_key: signer.public_key, signature: await signer.sign(prepared.to_sign) }))!
}
/** What somebody has signed who does not use `prepareRules`. */
async function signedBody(body: unknown, signer: Signer, type = 'application/vnd.nexgile.organization-rules+json'): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body))
  const signed = await signer.sign(Buffer.concat([Buffer.from(`DSSEv1 ${type.length} ${type} ${bytes.length} `), bytes]))
  return Buffer.from(JSON.stringify({ payloadType: type, payload: Buffer.from(bytes).toString('base64'), signatures: [{ sig: Buffer.from(signed).toString('base64') }] }))
}
const HEAD = { format: 'nexgile.organization-rules/v1', ...VERSION }

describe('a version of the rules of an organisation in its file', () => {
  test('it comes back as it was approved, with whoever has signed it', async () => {
    const { signer, trust } = await person('Acme')
    const read = await verifyRules(await fileOf(VERSION, signer), { keys: [trust], now: NOW, has: null })
    expect(read).toEqual({ ok: true, version: { ...VERSION, notKnown: [], digest: expect.stringMatching(/^[0-9a-f]{64}$/), signed_by: [{ key_id: expect.any(String), name: 'Acme' }] } })
  })

  test('the digest is that of what was signed: another signature does not change it', async () => {
    const [one, two] = [await person('One'), await person('Two')]
    const keys = [one.trust, two.trust]
    const digests = await Promise.all([one, two].map(async ({ signer }) => verifyRules(await fileOf(VERSION, signer), { keys, now: NOW, has: null })))
    expect(new Set(digests.map((read) => read.ok && read.version.digest)).size).toBe(1)
    const other = await verifyRules(await fileOf({ ...VERSION, reason: 'Another reason.' }, one.signer), { keys, now: NOW, has: null })
    expect(other.ok && digests[0]!.ok && other.version.digest !== digests[0]!.version.digest).toBe(true)
  })

  test('without a key that is trusted here it says nothing: unknown, revoked, too old, too new, and changed after it was signed', async () => {
    const { signer, trust } = await person('Acme')
    const other = await person('Other')
    const file = await fileOf(VERSION, signer)
    const why = async (bytes: Uint8Array, keys: TrustedKey[]) => {
      const read = await verifyRules(bytes, { keys, now: NOW, has: null })
      return read.ok ? null : read.reason
    }
    expect(await why(file, [])).toBe('unknown_key')
    expect(await why(file, [other.trust])).toBe('unknown_key')
    expect(await why(file, [{ ...trust, state: 'revoked' }])).toBe('key_revoked')
    expect(await why(file, [{ ...trust, valid_until: '2027-03-01T08:00:00Z' }])).toBe('key_expired')
    expect(await why(file, [{ ...trust, valid_from: '2027-03-01T08:00:01Z' }])).toBe('key_expired')
    const envelope = JSON.parse(Buffer.from(file).toString()) as { payload: string }
    const looser = Buffer.from(Buffer.from(envelope.payload, 'base64').toString().replace('"hide"', '"note"')).toString('base64')
    expect(await why(Buffer.from(JSON.stringify({ ...envelope, payload: looser })), [trust])).toBe('bad_signature')
    expect(await why(file, [other.trust, trust])).toBeNull()
  })

  test('an older number, the same one, and the rules of another organisation are refused', async () => {
    const { signer, trust } = await person('Acme')
    const read = async (has: { organization: { id: string; name: string }; number: number } | null) => {
      const result = await verifyRules(await fileOf(VERSION, signer), { keys: [trust], now: NOW, has })
      return result.ok ? result.version.number : [result.reason, result.message]
    }
    const organization = { id: 'org-acme', name: 'Acme before' }
    expect(await read({ organization, number: 7 })).toBe(8)
    expect(await read({ organization, number: 8 })).toEqual(['older_number', 'Version 8 holds here already.'])
    expect(await read({ organization, number: 9 })).toEqual(['older_number', 'This is version 8, and version 9 holds here. To go back, somebody approves a new version with the old content.'])
    expect(await read({ organization: { id: 'org-globex', name: 'Globex' }, number: 1 })).toEqual(['other_organization', 'These are the rules of "Acme". This Runtime belongs to "Globex".'])
  })

  test('rules that a newer Studio has signed: what is not known is named, and the rest holds', async () => {
    const { signer, trust } = await person('Acme')
    const read = await verifyRules(await signedBody({ ...HEAD, colour: 'blue', rules: { ...VERSION.rules, voices: { away: 'stop' } } }, signer), { keys: [trust], now: NOW, has: null })
    expect(read).toMatchObject({ ok: true, version: { rules: VERSION.rules, notKnown: ['voices'] } })
    const newer = await verifyRules(await signedBody({ ...HEAD, format: 'nexgile.organization-rules/v2' }, signer), { keys: [trust], now: NOW, has: null })
    expect(newer).toMatchObject({ ok: false, reason: 'format_too_new', message: expect.stringContaining('Use a newer version of this program') })
  })

  test('anything else is no version: a release, another kind, a text, a half, too much', async () => {
    const { signer, trust } = await person('Acme')
    const options = { keys: [trust], now: NOW, has: null }
    const release = 'application/vnd.nexgile.agent-release+json'
    for (const file of [
      new Uint8Array(), Buffer.from('rules'), Buffer.from('{}'), (await fileOf(VERSION, signer)).slice(0, -40), await signedBody(HEAD, signer, release), await signedBody('no JSON', signer), await signedBody('null', signer),
      await signedBody({ ...HEAD, number: 0 }, signer), await signedBody({ ...HEAD, organization: undefined }, signer), await signedBody({ ...HEAD, rules: undefined }, signer), await signedBody({ ...HEAD, rules: [] }, signer),
      Buffer.alloc(RULES_FILE_MOST_BYTES + 1, 0x20),
    ]) {
      const read = await verifyRules(file, options)
      expect(read.ok ? 'taken' : read.reason).toBe(read.ok === false && read.reason === 'format_too_new' ? 'format_too_new' : 'not_rules')
    }
    // and nobody takes such a file for a release
    expect(await verifyRelease(await fileOf(VERSION, signer), { keys: [trust], now: NOW })).toMatchObject({ ok: false, reason: 'not_a_release' })
  })

  test('nothing is prepared that could not be read again, and no signature is put in that does not fit', async () => {
    const [one, two] = [await person('One'), await person('Two')]
    expect(prepareRules({ ...VERSION, rules: { content: { places: { input: { card: 'burn' } } } } as never })).toMatchObject({ ok: false, message: expect.stringContaining('rules.content.places.input.card') })
    expect(prepareRules({ ...VERSION, reason: ' ' })).toMatchObject({ ok: false, message: expect.stringContaining('reason') })
    expect(prepareRules({ ...VERSION, approved_by: 'olivia' })).toMatchObject({ ok: false })
    const prepared = prepareRules(VERSION)
    if (!prepared.ok) throw new Error(prepared.message)
    const signature = await one.signer.sign(prepared.to_sign)
    expect(await signedRules(prepared.file, { public_key: two.signer.public_key, signature })).toBeNull()
    expect(await signedRules(Buffer.from('{}'), { public_key: one.signer.public_key, signature })).toBeNull()
  })

  test('a wrong list of trusted keys is a mistake of the settings, and no refusal', async () => {
    await expect(verifyRules(new Uint8Array(), { keys: [{ name: 'Acme', public_key: 'none', state: 'active' }], has: null })).rejects.toBeInstanceOf(TypeError)
  })
})
