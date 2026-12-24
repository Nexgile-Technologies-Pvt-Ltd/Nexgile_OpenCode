/**
 * A test SAML identity provider for PLT-18's tests, built from the chosen library: responses are signed with
 * `@node-saml/node-saml`'s own `signSamlPost` (xml-crypto, RSA-SHA256, exclusive canonicalisation), with key pairs
 * that openssl makes for the test. Every field a check of saml.ts reads can be set, and the raw XML can be changed
 * after signing (the signature-wrapping fixtures).
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { signSamlPost } from '@node-saml/node-saml/lib/saml-post-signing.js'

export interface KeyPair {
  key: string
  cert: string
}

/** An RSA key and a self-signed certificate valid for `days` from now. */
export function makeKeyPair(options: { days?: number; cn?: string } = {}): KeyPair {
  const dir = mkdtempSync(join(tmpdir(), 'saml-idp-'))
  try {
    const keyFile = join(dir, 'idp.key')
    const certFile = join(dir, 'idp.crt')
    // Node's API: Playwright runs this in Node, for the browser test of the settings page
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', String(options.days ?? 365), '-subj', `/CN=${options.cn ?? 'Test IdP'}`], { stdio: ['ignore', 'ignore', 'pipe'] })
    return { key: readFileSync(keyFile, 'utf8'), cert: readFileSync(certFile, 'utf8') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The base64 body of a PEM certificate, as metadata carries it. */
export function certBody(pem: string): string {
  return pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '')
}

const iso = (ms: number) => new Date(ms).toISOString()
const xmlText = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const PERSISTENT = 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent'
export const EMAIL_FORMAT = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'
const ASSERTION_XPATH = "/*[local-name()='Response']/*[local-name()='Assertion']"
const RESPONSE_XPATH = "/*[local-name()='Response']"

export interface AssertionOptions {
  id?: string
  issuer?: string
  /** `InResponseTo` of the bearer confirmation; null leaves it out. */
  inResponseTo?: string | null
  audience?: string
  recipient?: string
  /** Epoch ms; 5 minutes from now by default. */
  notOnOrAfter?: number
  notBefore?: number
  issueInstant?: number
  /** When the person signed in there; now by default, null leaves the statement's time out. */
  authnInstant?: number | null
  nameId?: string
  nameIdFormat?: string
  /** Attributes by name, one or more values each. */
  attributes?: Record<string, string | string[]>
}

export interface ResponseOptions extends AssertionOptions {
  responseId?: string
  /** `InResponseTo` of the response; the assertion's by default, null leaves it out. */
  responseInResponseTo?: string | null
  /** null leaves it out. */
  destination?: string | null
  signAssertion?: boolean
  signResponse?: boolean
  /** Signs with this key instead of the provider's. */
  signingKey?: KeyPair
  /** XML put before the assertion (inside the response), after signing. */
  before?: string
}

export interface TestIdp {
  entityId: string
  ssoUrl: string
  keys: KeyPair
  /** The provider's metadata, with its signing certificate (and `extraCerts`, a rotation). */
  metadata(extraCerts?: string[]): string
  assertion(sp: { entityId: string; acsUrl: string }, options?: AssertionOptions): string
  /** A response XML; `toBase64` gives the `SAMLResponse` form value. */
  responseXml(sp: { entityId: string; acsUrl: string }, options?: ResponseOptions): string
  response(sp: { entityId: string; acsUrl: string }, options?: ResponseOptions): string
}

export function toBase64(xml: string): string {
  return Buffer.from(xml, 'utf8').toString('base64')
}

/** The AuthnRequest of a redirect URL: its id, ACS URL and the RelayState. */
export function readAuthnRequest(url: string): { id: string; acsUrl: string; issuer: string; relayState: string | null; xml: string } {
  const u = new URL(url)
  const xml = inflateRawSync(Buffer.from(u.searchParams.get('SAMLRequest') ?? '', 'base64')).toString('utf8')
  return {
    id: /\sID="([^"]+)"/.exec(xml)?.[1] ?? '',
    acsUrl: /AssertionConsumerServiceURL="([^"]+)"/.exec(xml)?.[1] ?? '',
    issuer: /<saml:Issuer[^>]*>([^<]+)</.exec(xml)?.[1] ?? '',
    relayState: u.searchParams.get('RelayState'),
    xml,
  }
}

export function createTestIdp(options: { entityId?: string; ssoUrl?: string; keys?: KeyPair } = {}): TestIdp {
  const entityId = options.entityId ?? 'https://idp.example.test/saml'
  const ssoUrl = options.ssoUrl ?? 'https://idp.example.test/saml/sso'
  const keys = options.keys ?? makeKeyPair()
  let n = 0

  const assertion = (sp: { entityId: string; acsUrl: string }, o: AssertionOptions = {}) => {
    const now = Date.now()
    const until = iso(o.notOnOrAfter ?? now + 5 * 60_000)
    const attributes = Object.entries(o.attributes ?? { email: 'dev@acme.test', name: 'Dev Person' })
      .map(
        ([name, value]) =>
          `<saml:Attribute Name="${xmlText(name)}">${(Array.isArray(value) ? value : [value]).map((v) => `<saml:AttributeValue>${xmlText(v)}</saml:AttributeValue>`).join('')}</saml:Attribute>`,
      )
      .join('')
    const inResponseTo = o.inResponseTo === null || o.inResponseTo === undefined ? '' : ` InResponseTo="${xmlText(o.inResponseTo)}"`
    return (
      `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${o.id ?? `_a${++n}${crypto.randomUUID().replace(/-/g, '')}`}" Version="2.0" IssueInstant="${iso(o.issueInstant ?? now)}">` +
      `<saml:Issuer>${xmlText(o.issuer ?? entityId)}</saml:Issuer>` +
      `<saml:Subject><saml:NameID Format="${o.nameIdFormat ?? PERSISTENT}">${xmlText(o.nameId ?? 'user-1')}</saml:NameID>` +
      `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData${inResponseTo} NotOnOrAfter="${until}" Recipient="${xmlText(o.recipient ?? sp.acsUrl)}"/></saml:SubjectConfirmation></saml:Subject>` +
      `<saml:Conditions NotBefore="${iso(o.notBefore ?? now - 60_000)}" NotOnOrAfter="${until}"><saml:AudienceRestriction><saml:Audience>${xmlText(o.audience ?? sp.entityId)}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
      `<saml:AuthnStatement${o.authnInstant === null ? '' : ` AuthnInstant="${iso(o.authnInstant ?? now)}"`} SessionIndex="s1"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>` +
      `<saml:AttributeStatement>${attributes}</saml:AttributeStatement></saml:Assertion>`
    )
  }

  const sign = (xml: string, xpath: string, key: KeyPair) =>
    signSamlPost(xml, xpath, { privateKey: key.key, publicCert: key.cert, signatureAlgorithm: 'sha256', digestAlgorithm: 'sha256' })

  const responseXml = (sp: { entityId: string; acsUrl: string }, o: ResponseOptions = {}) => {
    const key = o.signingKey ?? keys
    const inner = assertion(sp, o)
    const responseIrt = o.responseInResponseTo === undefined ? o.inResponseTo : o.responseInResponseTo
    const destination = o.destination === null ? '' : ` Destination="${xmlText(o.destination ?? sp.acsUrl)}"`
    const irt = responseIrt === null || responseIrt === undefined ? '' : ` InResponseTo="${xmlText(responseIrt)}"`
    let xml =
      `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${o.responseId ?? `_r${crypto.randomUUID().replace(/-/g, '')}`}" Version="2.0" IssueInstant="${iso(Date.now())}"${destination}${irt}>` +
      `<saml:Issuer>${xmlText(o.issuer ?? entityId)}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>${inner}</samlp:Response>`
    if (o.signAssertion !== false) xml = sign(xml, ASSERTION_XPATH, key)
    if (o.signResponse) xml = sign(xml, RESPONSE_XPATH, key)
    if (o.before) xml = xml.replace('<saml:Assertion ', `${o.before}<saml:Assertion `)
    return xml
  }

  return {
    entityId,
    ssoUrl,
    keys,
    metadata(extraCerts = []) {
      const keyDescriptors = [keys.cert, ...extraCerts]
        .map((c) => `<md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certBody(c)}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>`)
        .join('')
      return (
        `<?xml version="1.0"?><md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="${xmlText(entityId)}">` +
        `<md:IDPSSODescriptor WantAuthnRequestsSigned="false" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">${keyDescriptors}` +
        `<md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${xmlText(ssoUrl)}/post"/>` +
        `<md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${xmlText(ssoUrl)}"/>` +
        `</md:IDPSSODescriptor></md:EntityDescriptor>`
      )
    },
    assertion,
    responseXml,
    response: (sp, o) => toBase64(responseXml(sp, o)),
  }
}
