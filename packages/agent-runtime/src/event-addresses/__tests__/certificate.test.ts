import { X509Certificate } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { certificateIn, certificateOf, certificateProblem, namesIn } from '../certificate.ts'
import { needsCertificate, proofOf } from '../forms.ts'
import { addressSchema } from '../setting.ts'
import { forged, issuer, old, shop } from '../../testing/certificates-of-senders.ts'

const NOW = new Date('2027-01-11T09:12:00.000Z')
const der = (pem: string) => new X509Certificate(pem).raw.toString('base64')
/** As RFC 9440 says it. */
const rfc = (pem: string) => `:${der(pem)}:`
const MINE = { certificates: [issuer], names: ['events.acme.test'] }

describe('the certificate that the proxy hands on', () => {
  test('in each of the ways in which proxies write it', () => {
    for (const header of [rfc(shop), der(shop), encodeURIComponent(shop), ` ${rfc(shop)} `]) expect(certificateIn(header)?.subject).toContain('CN=shop.acme.test')
    for (const header of ['', ':', '::', ':%%%:', 'shop.acme.test', `:${der(shop).slice(0, 80)}:`, '%E0%A4%A', encodeURIComponent('-----BEGIN CERTIFICATE-----'), 'A'.repeat(30_000)]) expect(certificateIn(header)).toBeNull()
  })
  test('one from the issuer, with the right name', () => expect(certificateProblem(rfc(shop), MINE, NOW)).toBeNull())
  test('its names, in small letters', () => {
    expect(namesIn(certificateOf(shop)!)).toEqual(['events.acme.test', 'spiffe://acme.test/shop', 'shop.acme.test'])
    for (const name of ['shop.acme.test', 'SHOP.acme.test', 'spiffe://acme.test/shop']) expect(certificateProblem(rfc(shop), { ...MINE, names: ['other.acme.test', name] }, NOW)).toBeNull()
    for (const name of ['acme.test', '*.acme.test', 'events.acme.test.evil.test', '']) expect(certificateProblem(rfc(shop), { ...MINE, names: [name] }, NOW)).toBe('wrong_certificate')
  })
  test('one from an issuer that only calls itself the same is wrong', () => expect(certificateProblem(rfc(forged), MINE, NOW)).toBe('wrong_certificate'))
  test('the certificate itself, without who has issued it', () => {
    expect(certificateProblem(rfc(shop), { certificates: [shop] }, NOW)).toBeNull()
    expect(certificateProblem(rfc(forged), { certificates: [shop] }, NOW)).toBe('wrong_certificate')
    // it is nobody who issues others
    expect(certificateProblem(rfc(old), { certificates: [shop], names: ['old.acme.test'] }, NOW)).toBe('wrong_certificate')
  })
  test('its time is over, or has not begun', () => {
    expect(certificateProblem(rfc(old), { certificates: [issuer], names: ['old.acme.test'] }, NOW)).toBe('old_certificate')
    expect(certificateProblem(rfc(old), { certificates: [issuer], names: ['old.acme.test'] }, new Date('2026-03-01'))).toBeNull()
    expect(certificateProblem(rfc(shop), MINE, new Date('2025-12-31'))).toBe('old_certificate')
  })
  test('none at all', () => {
    for (const header of [null, '', '  ']) expect(certificateProblem(header, MINE, NOW)).toBe('no_certificate')
    expect(certificateProblem('nonsense', MINE, NOW)).toBe('wrong_certificate')
  })
})

test('a certificate as the way of an address, and for Salesforce beside its organisation', () => {
  const message = { headerOf: () => null, query: {}, bytes: Buffer.from('{}'), certificate: rfc(shop) }
  const sign = { form: 'certificate', ...MINE } as const
  expect(proofOf(sign, message, [], NOW, {})).toEqual({ ok: true, secret: null })
  expect(proofOf(sign, { ...message, certificate: rfc(forged) }, [], NOW, {})).toEqual({ ok: false, why: 'wrong_certificate' })
  const salesforce = { form: 'salesforce', organization: '00D000000000001', certificate: MINE } as const
  const told = { Envelope: { Body: { notifications: { OrganizationId: '00D000000000001AAA' } } } }
  expect(proofOf(salesforce, message, [], NOW, told)).toEqual({ ok: true, secret: null })
  // a key in the address does not take the place of the certificate
  expect(proofOf(salesforce, { ...message, certificate: null, query: { key: 'x'.repeat(40) } }, ['x'.repeat(40)], NOW, told)).toEqual({ ok: false, why: 'no_certificate' })
  expect(proofOf(salesforce, message, [], NOW, {})).toEqual({ ok: false, why: 'wrong_organization' })
  expect([needsCertificate(sign), needsCertificate(salesforce), needsCertificate({ form: 'salesforce', organization: '00D000000000001' }), needsCertificate({ form: 'github' })]).toEqual([true, true, false, false])
})

test('an issuer needs a name beside it, and what is no certificate is refused', () => {
  const problems = (sign: object) => (addressSchema.safeParse({ sign }).error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`)
  expect(problems({ form: 'certificate', ...MINE })).toEqual([])
  expect(problems({ form: 'certificate', certificates: [shop] })).toEqual([])
  expect(problems({ form: 'certificate', certificates: [issuer] })).toEqual([expect.stringMatching(/^sign\.names: is missing/)])
  expect(problems({ form: 'salesforce', organization: '00D000000000001', certificate: { certificates: [issuer] } })).toEqual([expect.stringMatching(/^sign\.certificate\.names: is missing/)])
  expect(problems({ form: 'certificate', certificates: ['x'] })).toEqual([expect.stringMatching(/^sign\.certificates\.0: is no certificate/)])
})
