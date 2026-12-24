/**
 * Every check of PLT-18 step 4 on SAML responses (saml.ts), with fixtures from the test identity provider: signatures
 * (unsigned, another key, a bad response signature, four signature-wrapping shapes, a comment in the NameID), issuer,
 * audience, times, recipient, destination, `InResponseTo`, the person's attributes, `DOCTYPE` (the entity never
 * fetched), an error status and an encrypted assertion; then the metadata and certificate readers, the AuthnRequest,
 * this service's metadata, and when certificate warnings are due.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { randomToken } from '../../identity/tokens.ts'
import { warningDue } from '../jobs.ts'
import {
  hasDoctype,
  NAMEID_PERSISTENT,
  OrgSamlProvider,
  readCertificate,
  lastCertificate,
  readCertificates,
  readMetadataCertificates,
  readIdpMetadata,
  reasonOf,
  requestIdOf,
  SAML_CLOCK_SKEW_MS,
  SamlConfigError,
  samlEndpoints,
  SamlRejectedError,
  serviceProviderMetadata,
  stateOfRequestId,
  type SamlEndpoints,
} from '../saml.ts'
import { certBody, createTestIdp, EMAIL_FORMAT, makeKeyPair, readAuthnRequest, toBase64, type KeyPair, type TestIdp } from './saml-idp.ts'

const PUBLIC_URL = 'https://app.nexgile.test'
const PROVIDER_ID = '01934f5e-7a1b-7c3d-8e9f-0000000000a1'
const MINUTE = 60_000

let idp: TestIdp
let other: KeyPair
let sp: SamlEndpoints
let spRef: { entityId: string; acsUrl: string }

beforeAll(() => {
  idp = createTestIdp()
  other = makeKeyPair({ cn: 'Another key' })
  sp = samlEndpoints(PUBLIC_URL, PROVIDER_ID)
  spRef = { entityId: sp.spEntityId, acsUrl: sp.acsUrl }
})

function provider(options: { certificates?: string[]; attributeMap?: Record<string, string> } = {}): OrgSamlProvider {
  return new OrgSamlProvider({
    providerId: PROVIDER_ID,
    idpEntityId: idp.entityId,
    ssoUrl: idp.ssoUrl,
    certificates: options.certificates ?? [idp.keys.cert],
    attributeMap: options.attributeMap ?? {},
    endpoints: sp,
  })
}

/** The refusal reason of a response for `state`, or `accepted`. */
async function outcome(samlResponse: string, state: string, p = provider()): Promise<string> {
  try {
    await p.verifyResponse(samlResponse, state)
    return 'accepted'
  } catch (err) {
    if (err instanceof SamlRejectedError) return err.reason
    throw err
  }
}

describe('a signed response for this sign-in', () => {
  test('a signed assertion in an unsigned response gives the person, the assertion id and how long to keep it', async () => {
    const state = randomToken()
    const until = Date.now() + 5 * MINUTE
    const xml = idp.responseXml(spRef, { id: '_assertion-1', inResponseTo: requestIdOf(state), notOnOrAfter: until, attributes: { email: 'Dev@Acme.TEST', name: 'Dev Person', groups: ['a', 'b'] } })
    const v = await provider().verifyResponse(toBase64(xml), state)
    expect(v.assertionId).toBe('_assertion-1')
    expect(v.identity).toMatchObject({ provider: `org:${PROVIDER_ID}`, subject: 'user-1', email: 'dev@acme.test', name: 'Dev Person', emailVerified: false })
    expect(v.identity.claims).toMatchObject({ groups: ['a', 'b'], nameID: 'user-1' })
    // kept until the assertion could no longer be accepted, with the clock skew
    expect(Math.abs(v.acceptedUntil.getTime() - (until + SAML_CLOCK_SKEW_MS))).toBeLessThan(1000)
  })

  test('a signed response around a signed assertion, and a certificate rotation (signed with the second of two)', async () => {
    const state = randomToken()
    expect(await outcome(idp.response(spRef, { inResponseTo: requestIdOf(state), signResponse: true }), state)).toBe('accepted')
    const rotated = provider({ certificates: [other.cert, idp.keys.cert] })
    expect(await outcome(idp.response(spRef, { inResponseTo: requestIdOf(state) }), state, rotated)).toBe('accepted')
  })

  test('the InResponseTo of a signed response is enough when the confirmation names none; an unsigned response needs the confirmation to', async () => {
    const state = randomToken()
    const id = requestIdOf(state)
    expect(await outcome(idp.response(spRef, { inResponseTo: null, responseInResponseTo: id, signResponse: true }), state)).toBe('accepted')
    expect(await outcome(idp.response(spRef, { inResponseTo: null, responseInResponseTo: id }), state)).toBe('not_in_response_to')
  })
})

describe('signatures', () => {
  test('an unsigned assertion is refused, also inside a signed response', async () => {
    const state = randomToken()
    const irt = requestIdOf(state)
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, signAssertion: false }), state)).toBe('signature_invalid')
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, signAssertion: false, signResponse: true }), state)).toBe('signature_invalid')
  })

  test('an assertion signed by another key is refused, and so is a response signed by another key around a good assertion', async () => {
    const state = randomToken()
    const irt = requestIdOf(state)
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, signingKey: other }), state)).toBe('signature_invalid')
    const goodAssertion = idp.responseXml(spRef, { inResponseTo: irt })
    // the response signed afterwards with another key: its signature is checked too
    const { signSamlPost } = await import('@node-saml/node-saml/lib/saml-post-signing')
    const badResponse = signSamlPost(goodAssertion, "/*[local-name()='Response']", { privateKey: other.key, publicCert: other.cert, signatureAlgorithm: 'sha256', digestAlgorithm: 'sha256' })
    expect(await outcome(toBase64(badResponse), state)).toBe('signature_invalid')
  })

  test('signature wrapping: every shape is refused', async () => {
    const state = randomToken()
    const irt = requestIdOf(state)
    const good = idp.responseXml(spRef, { inResponseTo: irt, attributes: { email: 'dev@acme.test' } })
    const signedAssertion = good.slice(good.indexOf('<saml:Assertion '), good.indexOf('</samlp:Response>'))
    const evil = idp.assertion(spRef, { id: '_evil', inResponseTo: irt, nameId: 'attacker', attributes: { email: 'attacker@acme.test' } })
    const around = (inner: string) => good.replace(signedAssertion, inner)
    const fixtures: Record<string, string> = {
      // the signed assertion moved into Extensions, an unsigned one in its place
      'signed assertion in Extensions': around(`<samlp:Extensions>${signedAssertion}</samlp:Extensions>${evil}`),
      // two assertions: the evil one first
      'evil assertion before the signed one': around(evil + signedAssertion),
      // the content changed under the signature
      'email changed under the signature': good.replace('dev@acme.test', 'attacker@acme.test'),
      // a second assertion with the signed one's id inside it
      'same id nested inside the signed assertion': around(signedAssertion.replace('</saml:Assertion>', `${evil.replace('_evil', /ID="([^"]+)"/.exec(signedAssertion)?.[1] ?? '')}</saml:Assertion>`)),
    }
    for (const [name, xml] of Object.entries(fixtures)) expect(`${name}: ${await outcome(toBase64(xml), state)}`).toBe(`${name}: signature_invalid`)
  })

  test('a comment inside the NameID is not read as a shorter NameID', async () => {
    const state = randomToken()
    // exclusive canonicalisation drops comments, so the signature still verifies: the whole value must be read
    const xml = idp.responseXml(spRef, { inResponseTo: requestIdOf(state), nameId: 'attacker@acme.test.evil.test' }).replace('attacker@acme.test.evil.test', 'attacker@acme.test<!---->.evil.test')
    const v = await provider().verifyResponse(toBase64(xml), state)
    expect(v.identity.subject).toBe('attacker@acme.test.evil.test')
  })

  test("another issuer than the provider's entity id is refused", async () => {
    const state = randomToken()
    expect(await outcome(idp.response(spRef, { inResponseTo: requestIdOf(state), issuer: 'https://evil.example.test/saml' }), state)).toBe('signature_invalid')
  })
})

describe('audience, times, recipient and destination', () => {
  test('a wrong audience is audience_mismatch', async () => {
    const state = randomToken()
    expect(await outcome(idp.response(spRef, { inResponseTo: requestIdOf(state), audience: 'https://other.example.test/sp' }), state)).toBe('audience_mismatch')
  })

  test('expired, not yet valid and older than an hour are expired; 100 s of skew is accepted', async () => {
    const state = randomToken()
    const irt = requestIdOf(state)
    const now = Date.now()
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, notOnOrAfter: now - 10 * MINUTE, issueInstant: now - 15 * MINUTE }), state)).toBe('expired')
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, notBefore: now + 10 * MINUTE }), state)).toBe('expired')
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, issueInstant: now - 2 * 60 * MINUTE, notOnOrAfter: now + 5 * MINUTE }), state)).toBe('expired')
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, notOnOrAfter: now - 100_000 }), state)).toBe('accepted')
  })

  test('a bearer confirmation for another ACS URL is audience_mismatch', async () => {
    const state = randomToken()
    expect(await outcome(idp.response(spRef, { inResponseTo: requestIdOf(state), recipient: 'https://other.example.test/acs' }), state)).toBe('audience_mismatch')
  })

  test('Destination: another one is refused; a signed response needs one; an unsigned response may leave it out', async () => {
    const state = randomToken()
    const irt = requestIdOf(state)
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, destination: 'https://other.example.test/acs' }), state)).toBe('audience_mismatch')
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, destination: null, signResponse: true }), state)).toBe('audience_mismatch')
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, destination: null }), state)).toBe('accepted')
  })
})

describe('InResponseTo', () => {
  test('a response to another request, and an unsolicited one, are not_in_response_to', async () => {
    const state = randomToken()
    expect(await outcome(idp.response(spRef, { inResponseTo: requestIdOf(randomToken()) }), state)).toBe('not_in_response_to')
    expect(await outcome(idp.response(spRef, { inResponseTo: null, responseInResponseTo: null }), state)).toBe('not_in_response_to')
    // the confirmation names this request but the response another one
    expect(await outcome(idp.response(spRef, { inResponseTo: requestIdOf(state), responseInResponseTo: requestIdOf(randomToken()), signResponse: true }), state)).toBe('not_in_response_to')
  })

  test('the request id of a state and back', () => {
    const state = randomToken()
    expect(requestIdOf(state)).toBe(`_${state}`)
    expect(stateOfRequestId(requestIdOf(state))).toBe(state)
    expect(stateOfRequestId('abc')).toBeNull()
    expect(stateOfRequestId(null)).toBeNull()
  })
})

describe('the person', () => {
  test('a transient NameID with the email attribute: the subject is the email', async () => {
    const state = randomToken()
    const v = await provider().verifyResponse(idp.response(spRef, { inResponseTo: requestIdOf(state), nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient', nameId: '_t1' }), state)
    expect(v.identity.subject).toBe('email:dev@acme.test')
  })

  test('no email attribute is attribute_missing, with a persistent NameID and with an email NameID', async () => {
    const state = randomToken()
    const irt = requestIdOf(state)
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, attributes: { name: 'No Mail' } }), state)).toBe('attribute_missing')
    expect(await outcome(idp.response(spRef, { inResponseTo: irt, nameIdFormat: EMAIL_FORMAT, nameId: 'dev@acme.test', attributes: {} }), state)).toBe('attribute_missing')
  })

  test('the attribute map names the email attribute', async () => {
    const state = randomToken()
    const claim = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'
    const v = await provider({ attributeMap: { email: claim } }).verifyResponse(idp.response(spRef, { inResponseTo: requestIdOf(state), attributes: { [claim]: 'mapped@acme.test' } }), state)
    expect(v.identity.email).toBe('mapped@acme.test')
    expect(v.identity.subject).toBe('user-1')
    expect(NAMEID_PERSISTENT).toContain('persistent')
  })
})

describe('documents', () => {
  test('a DOCTYPE with an external entity is refused, and the entity is never fetched', async () => {
    let fetched = 0
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch() {
        fetched++
        return new Response('dev@acme.test')
      },
    })
    try {
      const state = randomToken()
      const xml = idp.responseXml(spRef, { inResponseTo: requestIdOf(state) })
      const withEntity = `<?xml version="1.0"?><!DOCTYPE samlp:Response [<!ENTITY x SYSTEM "http://127.0.0.1:${server.port}/x">]>${xml.replace('Dev Person', '&x;')}`
      expect(await outcome(toBase64(withEntity), state)).toBe('signature_invalid')
      expect(fetched).toBe(0)
    } finally {
      server.stop(true)
    }
  })

  test('hasDoctype finds a DOCTYPE or an entity declaration in any case', () => {
    expect(hasDoctype('<!DOCTYPE x>')).toBe(true)
    expect(hasDoctype('<!doctype x>')).toBe(true)
    expect(hasDoctype('<x><!ENTITY a "b"></x>')).toBe(true)
    expect(hasDoctype('<x><!-- doctype --><![CDATA[a]]></x>')).toBe(false)
  })

  test('not base64, not XML and not a Response are signature_invalid', async () => {
    const state = randomToken()
    expect(await outcome('%%%', state)).toBe('signature_invalid')
    expect(await outcome(toBase64('<unclosed'), state)).toBe('signature_invalid')
    expect(await outcome(toBase64('<x/>'), state)).toBe('signature_invalid')
  })

  test('an error status from the provider is provider_error, and an encrypted assertion is refused', async () => {
    const state = randomToken()
    const status =
      `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_e1" Version="2.0" IssueInstant="${new Date().toISOString()}" InResponseTo="${requestIdOf(state)}">` +
      `<saml:Issuer>${idp.entityId}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Responder"><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:AuthnFailed"/></samlp:StatusCode></samlp:Status></samlp:Response>`
    expect(await outcome(toBase64(status), state)).toBe('provider_error')
    const encrypted = status.replace('</samlp:Status>', '</samlp:Status><saml:EncryptedAssertion><xenc:EncryptedData xmlns:xenc="http://www.w3.org/2001/04/xmlenc#"/></saml:EncryptedAssertion>')
    expect(await outcome(toBase64(encrypted), state)).toBe('provider_error')
  })

  test("the library's errors map to the reasons of step 11", () => {
    expect(reasonOf(new Error('SAML assertion audience mismatch. Expected: a'))).toBe('audience_mismatch')
    expect(reasonOf(new Error('SAML assertion expired: clocks skewed too much'))).toBe('expired')
    expect(reasonOf(new Error('No valid subject confirmation found among those available in the SAML assertion'))).toBe('expired')
    expect(reasonOf(new Error('Invalid signature'))).toBe('signature_invalid')
    expect(reasonOf(new Error('anything else'))).toBe('signature_invalid')
  })
})

describe("the identity provider's metadata and certificates", () => {
  test('metadata gives the entity id, the HTTP-Redirect SSO URL and every signing certificate', async () => {
    const meta = await readIdpMetadata(idp.metadata([other.cert]))
    expect(meta).toEqual({ entityId: idp.entityId, ssoUrl: idp.ssoUrl, certificates: [certBody(idp.keys.cert), certBody(other.cert)] })
  })

  test("metadata shaped like Microsoft Entra ID's: only the IDPSSODescriptor's keys count, not the metadata's signature, the WS-Federation roles' or a service provider's", async () => {
    const key = (use: string) => `<md:KeyDescriptor use="${use}"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certBody(other.cert)}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>`
    const extras =
      `<ds:Signature><ds:SignedInfo/><ds:SignatureValue>AA==</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certBody(other.cert)}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature>` +
      `<md:RoleDescriptor xsi:type="fed:SecurityTokenServiceType" protocolSupportEnumeration="http://docs.oasis-open.org/wsfed/federation/200706">${key('signing')}</md:RoleDescriptor>` +
      `<md:RoleDescriptor xsi:type="fed:ApplicationServiceType" protocolSupportEnumeration="http://docs.oasis-open.org/wsfed/federation/200706">${key('signing')}</md:RoleDescriptor>` +
      `<md:SPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">${key('signing')}<md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="https://idp.example/acs" index="0"/></md:SPSSODescriptor>`
    const xml = idp
      .metadata()
      .replace('<md:EntityDescriptor ', '<md:EntityDescriptor xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:fed="http://docs.oasis-open.org/wsfed/federation/200706" ')
      .replace('<md:IDPSSODescriptor ', `${extras}<md:IDPSSODescriptor `)
    expect(await readIdpMetadata(xml)).toEqual({ entityId: idp.entityId, ssoUrl: idp.ssoUrl, certificates: [certBody(idp.keys.cert)] })
  })

  test('metadata is refused with a DOCTYPE, with no or two identity providers, without an HTTP-Redirect SSO URL or certificate, and over 256 KiB', async () => {
    const good = idp.metadata()
    const refused = async (xml: string) => {
      try {
        await readIdpMetadata(xml)
        return 'accepted'
      } catch (err) {
        expect(err).toBeInstanceOf(SamlConfigError)
        return (err as SamlConfigError).message
      }
    }
    expect(await refused(`<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>${good.replace('<?xml version="1.0"?>', '')}`)).toContain('DOCTYPE')
    expect(await refused('<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="x"/>')).toContain('no identity provider')
    const body = good.replace('<?xml version="1.0"?>', '')
    expect(await refused(`<md:EntitiesDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata">${body}${body}</md:EntitiesDescriptor>`)).toContain('more than one')
    expect(await refused(`<md:EntitiesDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata">${body}</md:EntitiesDescriptor>`)).toBe('accepted')
    expect(await refused(good.replace('bindings:HTTP-Redirect', 'bindings:HTTP-Artifact'))).toContain('HTTP-Redirect')
    expect(await refused(good.replace(/<md:KeyDescriptor[\s\S]*<\/md:KeyDescriptor>/, ''))).toContain('no signing certificate')
    expect(await refused(good.replace('use="signing"', 'use="encryption"'))).toContain('no signing certificate')
    expect(await refused(good.replace('</md:EntityDescriptor>', `<!--${'x'.repeat(262_144)}--></md:EntityDescriptor>`))).toContain('256 KiB')
  })

  test('a certificate: PEM or its base64 body; not a certificate or expired is refused', () => {
    const now = Date.now()
    const a = readCertificate(idp.keys.cert, now)
    expect(a.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
    expect(a.subject).toContain('CN=Test IdP')
    expect(Date.parse(a.notAfter)).toBeGreaterThan(now + 300 * 86_400_000)
    expect(readCertificate(certBody(idp.keys.cert), now).fingerprint).toBe(a.fingerprint)
    expect(() => readCertificate('not a certificate', now)).toThrow(SamlConfigError)
    expect(() => readCertificate(idp.keys.cert, Date.parse(a.notAfter) + 1)).toThrow(/expired/)
    // one per fingerprint
    expect(readCertificates([idp.keys.cert, certBody(idp.keys.cert), other.cert], now)).toHaveLength(2)
  })

  test('metadata that still names the old, expired certificate gives the new one; only expired ones are refused; the last to expire', () => {
    const now = Date.now()
    const short = makeKeyPair({ days: 1, cn: 'Old' })
    const later = now + 2 * 86_400_000
    expect(readMetadataCertificates([certBody(short.cert), certBody(other.cert)], later).map((c) => c.fingerprint)).toEqual([readCertificate(other.cert, now).fingerprint])
    expect(readMetadataCertificates([short.cert, other.cert], now)).toHaveLength(2)
    expect(() => readMetadataCertificates([short.cert], later)).toThrow(/expired/)
    expect(() => readMetadataCertificates([short.cert, 'not a certificate'], now)).toThrow(SamlConfigError)
    expect(lastCertificate(readCertificates([other.cert, short.cert], now))?.fingerprint).toBe(readCertificate(other.cert, now).fingerprint)
    expect(lastCertificate(null)).toBeNull()
  })
})

describe('this service', () => {
  test('the AuthnRequest: id _<state>, this ACS and entity id, the state as RelayState, no requested authentication context', async () => {
    const state = randomToken()
    const { authorizationUrl } = await provider().beginSignIn({ state })
    expect(authorizationUrl.startsWith(`${idp.ssoUrl}?`)).toBe(true)
    const req = readAuthnRequest(authorizationUrl)
    expect(req.id).toBe(requestIdOf(state))
    expect(req.acsUrl).toBe(sp.acsUrl)
    expect(req.issuer).toBe(sp.spEntityId)
    expect(req.relayState).toBe(state)
    expect(req.xml).not.toContain('RequestedAuthnContext')
  })

  test('the metadata names this entity id and the ACS URL with the HTTP-POST binding', () => {
    expect(sp).toEqual({ spEntityId: `${PUBLIC_URL}/api/v1/auth/sso/saml/metadata/${PROVIDER_ID}`, acsUrl: `${PUBLIC_URL}/api/v1/auth/sso/saml/acs`, metadataUrl: sp.spEntityId })
    const xml = serviceProviderMetadata(sp)
    expect(xml).toContain(`entityID="${sp.spEntityId}"`)
    expect(xml).toContain(`Location="${sp.acsUrl}"`)
    expect(xml).toContain('urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST')
    expect(xml).toContain('WantAssertionsSigned="true"')
  })
})

describe('certificate warnings', () => {
  test('30 days before, then 7, each once', () => {
    expect(warningDue(40, undefined)).toBeNull()
    expect(warningDue(30, undefined)).toBe(30)
    expect(warningDue(20, 30)).toBeNull()
    expect(warningDue(7, 30)).toBe(7)
    expect(warningDue(3, undefined)).toBe(7)
    expect(warningDue(3, 7)).toBeNull()
    expect(warningDue(-1, 7)).toBeNull()
  })
})
