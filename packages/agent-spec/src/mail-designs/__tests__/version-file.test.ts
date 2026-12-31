/** The signed file of a design: what goes in comes out, and nothing gets in that somebody else has written or that no email may have. */
import { describe, expect, test } from 'bun:test'
import { generateKeys, keySigner, type Signer, type TrustedKey } from '../../release/index.ts'
import { prepareRules, signedRules } from '../../content-rules/index.ts'
import { cleanedDesign, DESIGN_FILE_MOST_BYTES, type DesignVersion, prepareDesign, readDesignFile, signedDesign, verifyDesign } from '../version-file.ts'
import { design, OWN } from './helpers.ts'

const NOW = new Date('2027-03-01T08:00:00Z')
const VERSION: DesignVersion = { organization: { id: 'org-acme', name: 'Acme' }, id: 'suppliers', title: 'For suppliers', number: 3, time: '2027-02-28T10:00:00Z', by: 'person:olivia@acme.test', design }

async function person(name: string, more: Partial<TrustedKey> = {}): Promise<{ signer: Signer; trust: TrustedKey }> {
  const { public_key, private_key } = await generateKeys()
  const key = await keySigner(private_key)
  if (!key.ok) throw new Error(key.message)
  return { signer: key.signer, trust: { name, public_key, state: 'active', ...more } }
}
async function fileOf(version: DesignVersion, signer: Signer): Promise<Uint8Array> {
  const prepared = prepareDesign(version)
  if (!prepared.ok) throw new Error(prepared.message)
  return (await signedDesign(prepared.file, { public_key: signer.public_key, signature: await signer.sign(prepared.to_sign) }))!
}
/** What somebody has signed who does not use `prepareDesign`. */
async function signedBody(body: unknown, signer: Signer, type = 'application/vnd.nexgile.mail-design+json'): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body))
  const signed = await signer.sign(Buffer.concat([Buffer.from(`DSSEv1 ${type.length} ${type} ${bytes.length} `), bytes]))
  return Buffer.from(JSON.stringify({ payloadType: type, payload: Buffer.from(bytes).toString('base64'), signatures: [{ sig: Buffer.from(signed).toString('base64') }] }))
}
const HEAD = { format: 'nexgile.mail-design/v1', ...VERSION }
const me = await person('Acme')
const why = async (file: Uint8Array, keys: TrustedKey[] = [me.trust], organization: { id: string; name: string } | null = null) => {
  const read = await verifyDesign(file, { keys, now: NOW, organization })
  return read.ok ? null : read.reason
}

describe('a design in its file', () => {
  test('comes back as it was, and the digest is that of what was signed', async () => {
    const read = await verifyDesign(await fileOf(VERSION, me.signer), { keys: [me.trust], now: NOW, organization: { id: 'org-acme', name: 'Acme before' } })
    expect(read).toEqual({ ok: true, version: { ...VERSION, digest: expect.stringMatching(/^[0-9a-f]{64}$/) } })
    const other = await person('Other')
    const again = await readDesignFile(await fileOf(VERSION, other.signer))
    expect(again!.digest).toBe(read.ok ? read.version.digest : '')
  })

  test('an own HTML goes in as it is after the cleaning, and only with all its places', async () => {
    const dirty = { ...VERSION, design: { ...design, html: `${OWN}<script>alert(1)</script><p>more</p>` } }
    expect((await readDesignFile(await fileOf(dirty, me.signer)))!.design.html).toBe(`${OWN}<p>more</p>\n`)
    expect(prepareDesign({ ...VERSION, design: { ...design, html: '{{text}}{{button}}' } })).toEqual({ ok: false, message: 'The HTML has not all places of the email, or some cannot be read: {{no}}, {{who}}, {{address}}.' })
    expect(prepareDesign({ ...VERSION, title: '' })).toMatchObject({ ok: false, message: expect.stringContaining('title') })
  })

  test('a design whose emails some programs would cut off is not taken into use, and one of before stays as it is', async () => {
    const logo = { type: 'image/png' as const, data: `iVBORw0KGgo${'A'.repeat(47_000 / 3 * 4 - 11 - ((47_000 / 3 * 4) % 4))}`, alt: 'Acme', width: 200 }
    const large = { ...design, logo, html: `${OWN}<p>${'More words about us. '.repeat(700)}</p>` }
    expect(prepareDesign({ ...VERSION, design: { ...large, html: `{{logo}}${large.html}` } })).toEqual({ ok: false, message: expect.stringMatching(/^An email in this design has about 1\d\d KB, and some mail programs cut off what is above 100\. /) })
    // the logo is not shown, so it does not go out
    expect(prepareDesign({ ...VERSION, design: large }).ok).toBe(true)
    expect(prepareDesign({ ...VERSION, design: { ...design, logo } }).ok).toBe(true)
    expect(await why(await signedBody({ ...HEAD, design: { ...large, html: cleanedDesign({ ...large, html: `{{logo}}${large.html}` }).html } }, me.signer))).toBeNull()
  })

  test('signed or not, HTML that no email may have is refused, and so is anything that is no design', async () => {
    const dirty = await signedBody({ ...HEAD, design: { ...design, html: `${OWN}<script>alert(1)</script>` } }, me.signer)
    expect(await why(dirty)).toBe('not_clean')
    expect(await readDesignFile(dirty)).toBeNull()
    expect(await why(await signedBody({ ...HEAD, design: { ...design, html: '{{text}}' } }, me.signer))).toBe('not_clean')
    expect(await why(await signedBody({ ...HEAD, format: 'nexgile.mail-design/v2' }, me.signer))).toBe('format_too_new')
    for (const body of ['no json', 'null', '[]', { ...HEAD, format: undefined }]) expect(await why(await signedBody(body, me.signer))).toBe(body === 'no json' ? 'not_design' : 'format_too_new')
    for (const body of [{ ...HEAD, id: '../a' }, { ...HEAD, number: 0 }, { ...HEAD, design: { ...design, more: 1 } }, { ...HEAD, design: null }]) expect(await why(await signedBody(body, me.signer))).toBe('not_design')
    expect(await why(new Uint8Array(DESIGN_FILE_MOST_BYTES + 1))).toBe('not_design')
    expect(await why(new TextEncoder().encode('{}'))).toBe('not_design')
  })

  test('without a key that is trusted here it says nothing, and one of another organization is refused', async () => {
    const other = await person('Other')
    const file = await fileOf(VERSION, me.signer)
    expect(await why(file, [])).toBe('unknown_key')
    expect(await why(file, [other.trust])).toBe('unknown_key')
    expect(await why(file, [{ ...me.trust, state: 'revoked' }])).toBe('key_revoked')
    expect(await why(file, [{ ...me.trust, valid_until: '2027-03-01T08:00:00Z' }])).toBe('key_expired')
    expect(await why(file, [me.trust], { id: 'org-globex', name: 'Globex' })).toBe('other_organization')
    const envelope = JSON.parse(Buffer.from(file).toString()) as { payload: string }
    const changed = Buffer.from(Buffer.from(envelope.payload, 'base64').toString().replace('#1f7a4d', '#ff0000')).toString('base64')
    expect(await why(Buffer.from(JSON.stringify({ ...envelope, payload: changed })))).toBe('bad_signature')
    expect(await why(prepareUnsigned())).toBe('not_design')
  })

  test('the file of the content rules is no design, also when the same key has signed it', async () => {
    const rules = prepareRules({ organization: VERSION.organization, number: 1, time: VERSION.time, reason: 'x', written_by: ['person:a@acme.test'], approved_by: 'person:b@acme.test', rules: { content: { places: { input: { birth_date: 'hide' } } } } })
    if (!rules.ok) throw new Error(rules.message)
    const signature = await me.signer.sign(rules.to_sign)
    expect(await why((await signedRules(rules.file, { public_key: me.signer.public_key, signature }))!)).toBe('not_design')
    expect(await signedDesign(rules.file, { public_key: me.signer.public_key, signature })).toBeNull()
  })
})
function prepareUnsigned(): Uint8Array {
  const prepared = prepareDesign(VERSION)
  if (!prepared.ok) throw new Error(prepared.message)
  return prepared.file
}
