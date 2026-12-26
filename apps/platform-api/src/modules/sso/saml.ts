/**
 * An organisation's SAML 2.0 identity provider (PLT-18 steps 1 and 4): this service is the service provider, with the
 * Web Browser SSO profile, an AuthnRequest sent by the HTTP-Redirect binding and the response received by the
 * HTTP-POST binding.
 *
 * The library is `@node-saml/node-saml` 5.2.0, pinned (docs/cloud/single-sign-on.md says why): it parses with
 * `@xmldom/xmldom`, checks XML signatures with `xml-crypto` and only reads what a signature covers. SAML XML is never
 * parsed or checked by hand here: what is read outside the library's own checks goes through its DOM parser and XPath
 * helpers (`@node-saml/node-saml/lib/xml`, an internal module of the pinned version, so a version change re-runs
 * `saml-checks.test.ts` and `sso-saml.integration.ts`).
 *
 * Every check of step 4, all required:
 * - a document with a `DOCTYPE` (or an entity declaration) is refused before it is parsed, and so is one the parser
 *   finds a document type in: no DTD, no external entity, no entity expansion;
 * - the assertion is signed with one of the provider's certificates (`wantAssertionsSigned`), also inside a signed
 *   response; a signature on the response, when there is one, must verify too; one assertion only;
 * - the assertion's issuer is the provider's entity id;
 * - its `AudienceRestriction` names this provider's service provider entity id;
 * - `NotBefore` and `NotOnOrAfter` of `Conditions` and of the bearer `SubjectConfirmationData` hold with 120 s of clock
 *   skew, and the assertion is at most an hour old (`IssueInstant`);
 * - the verified `InResponseTo` is the id of the AuthnRequest of this sign-in attempt (`_<state>`);
 * - a bearer `SubjectConfirmationData` has the ACS URL as `Recipient` (and that request id, when it names one);
 * - the response's `Destination` is the ACS URL: required on a signed response, checked whenever present;
 * - the NameID is persistent (it is the subject), or the configured email attribute is present (the subject is then
 *   `email:<address>`); the email attribute is required either way (`attribute_missing`).
 * The replay check (the assertion id, kept until the assertion could no longer be accepted) is the caller's, in the
 * database every instance shares (saml-store.ts), once these checks have passed.
 *
 * Times are checked against the system clock, as the library does.
 */
import { X509Certificate } from 'node:crypto'
import { generateServiceProviderMetadata, SAML, SamlStatusError, ValidateInResponseTo, type Profile } from '@node-saml/node-saml'
import { getVerifiedXml, parseDomFromString, xpath } from '@node-saml/node-saml/lib/xml'
import type { SsoAttributeMap, SsoSamlCertificate } from '@nexgile/platform-client'
import { SSO_SAML_MAX_BYTES } from '@nexgile/platform-client'
import type { BeginSignInInput, IdentityProvider } from '../identity/provider.ts'
import { mapAttributes } from './attribute-map.ts'
import { groupsOf } from './group-roles.ts'
import { orgProviderName, type OrgVerifiedIdentity } from './oidc-provider.ts'

export const SAML_CLOCK_SKEW_MS = 120_000
/** An assertion older than this (from its `IssueInstant`) is refused as expired, and a replay row lives no longer. */
export const SAML_MAX_ASSERTION_AGE_MS = 3_600_000
export const NAMEID_PERSISTENT = 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent'
/** What a response may take from the provider to here before the time counts as part of the sign-in's age. */
const SAML_DELIVERY_MS = 30_000
const BEARER = 'urn:oasis:names:tc:SAML:2.0:cm:bearer'
const MD = 'urn:oasis:names:tc:SAML:2.0:metadata'
const DS = 'http://www.w3.org/2000/09/xmldsig#'
const HTTP_REDIRECT = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect'

/** The reasons of step 11 a SAML response is refused for (`auth.sso.sign_in.failed`). */
export type SamlFailureReason = 'signature_invalid' | 'audience_mismatch' | 'expired' | 'replayed' | 'not_in_response_to' | 'attribute_missing'

/** A SAML response refused by a check; `provider_error` when the provider answered with an error status. */
export class SamlRejectedError extends Error {
  constructor(
    readonly reason: SamlFailureReason | 'provider_error',
    message: string,
  ) {
    super(message)
    this.name = 'SamlRejectedError'
  }
}

/** Metadata XML or a certificate an owner gave that cannot be used: 400 `validation_failed` naming `field`. */
export class SamlConfigError extends Error {
  constructor(
    readonly field: 'samlMetadataXml' | 'samlCertificates' | 'samlSsoUrl',
    message: string,
  ) {
    super(message)
    this.name = 'SamlConfigError'
  }
}

// ---- documents ----

/** A `DOCTYPE` or an entity declaration anywhere: refused before parsing (no DTD is ever read). */
export function hasDoctype(xml: string): boolean {
  return /<!\s*(doctype|entity)/i.test(xml)
}

/** The parts of the library's DOM (`@xmldom/xmldom`) read here: platform-api is compiled without the DOM library. */
interface XmlElement {
  localName: string
  textContent: string | null
  getAttribute(name: string): string | null
}
interface XmlDocument {
  documentElement: XmlElement | null
  doctype: unknown
}

/** Parses SAML XML with the library's parser after the `DOCTYPE` refusal; the parser must not find one either. */
export async function parseSamlXml(xml: string): Promise<XmlDocument> {
  if (hasDoctype(xml)) throw new SamlRejectedError('signature_invalid', 'The document has a DOCTYPE')
  let doc: XmlDocument
  try {
    doc = (await parseDomFromString(xml)) as unknown as XmlDocument
  } catch {
    throw new SamlRejectedError('signature_invalid', 'The document is not well-formed XML')
  }
  if (doc.doctype) throw new SamlRejectedError('signature_invalid', 'The document has a DOCTYPE')
  return doc
}

const BASE64 = /^[A-Za-z0-9+/=\s]+$/

/** The XML of a `SAMLResponse` form value (base64, as the library reads it). */
export function decodeSamlResponse(value: string): string {
  if (!BASE64.test(value)) throw new SamlRejectedError('signature_invalid', 'SAMLResponse is not base64')
  const xml = Buffer.from(value, 'base64').toString('utf8')
  if (Buffer.byteLength(xml) > SSO_SAML_MAX_BYTES) throw new SamlRejectedError('signature_invalid', 'SAMLResponse is too large')
  return xml
}

/** What a response says about itself before anything is verified: only to find its sign-in attempt. */
export interface SamlResponsePreview {
  inResponseTo: string | null
}

export async function previewResponse(xml: string): Promise<SamlResponsePreview> {
  const doc = await parseSamlXml(xml)
  const root = doc.documentElement
  if (!root || root.localName !== 'Response') throw new SamlRejectedError('signature_invalid', 'The document is not a SAML Response')
  return { inResponseTo: root.getAttribute('InResponseTo') || null }
}

/** The AuthnRequest id of a sign-in attempt: its state behind an underscore (an XML ID cannot start with a digit). */
export function requestIdOf(state: string): string {
  return `_${state}`
}

/** The state an `InResponseTo` names, or null. */
export function stateOfRequestId(requestId: string | null): string | null {
  return requestId && requestId.startsWith('_') ? requestId.slice(1) : null
}

// ---- certificates ----

export interface StoredCertificate extends SsoSamlCertificate {
  pem: string
}

/** A PEM certificate, or the base64 body metadata carries, as PEM. */
export function toPem(value: string): string {
  const trimmed = value.trim()
  if (trimmed.startsWith('-----BEGIN CERTIFICATE-----')) return `${trimmed}\n`
  const body = trimmed.replace(/\s+/g, '')
  return `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END CERTIFICATE-----\n`
}

/** A signing certificate as stored; refused when it is not a certificate or its `notAfter` has passed. */
export function readCertificate(value: string, nowMs: number): StoredCertificate {
  const pem = toPem(value)
  let cert: X509Certificate
  try {
    cert = new X509Certificate(pem)
  } catch {
    throw new SamlConfigError('samlCertificates', 'A certificate is not a valid PEM X.509 certificate')
  }
  const notAfter = new Date(cert.validTo)
  if (Number.isNaN(notAfter.getTime())) throw new SamlConfigError('samlCertificates', 'A certificate has no readable expiry')
  if (notAfter.getTime() <= nowMs) throw new SamlConfigError('samlCertificates', `A certificate expired on ${notAfter.toISOString()}`)
  return {
    pem: cert.toString(),
    fingerprint: cert.fingerprint256,
    subject: cert.subject.split('\n').join(', ').slice(0, 1024),
    notAfter: notAfter.toISOString(),
  }
}

/** The certificates metadata names: one that has expired is left out while it names another, as identity providers keep the old one there for a while. */
export function readMetadataCertificates(values: readonly string[], nowMs: number): StoredCertificate[] {
  const all = values.map((value) => readCertificate(value, Number.NEGATIVE_INFINITY))
  const valid = all.filter((cert) => Date.parse(cert.notAfter) > nowMs)
  return readCertificates((valid.length > 0 ? valid : all).map((cert) => cert.pem), nowMs)
}

/** The certificates of a provider as stored, one per fingerprint. */
export function readCertificates(values: readonly string[], nowMs: number): StoredCertificate[] {
  const out = new Map<string, StoredCertificate>()
  for (const value of values) {
    const cert = readCertificate(value, nowMs)
    out.set(cert.fingerprint, cert)
  }
  return [...out.values()]
}

/** The certificate that expires last: while it is good, one beside it that expires is only waiting to be removed. */
export function lastCertificate(certificates: readonly StoredCertificate[] | null): StoredCertificate | null {
  return (certificates ?? []).reduce<StoredCertificate | null>((last, cert) => (last && Date.parse(last.notAfter) >= Date.parse(cert.notAfter) ? last : cert), null)
}

// ---- the identity provider's metadata ----

export interface IdpMetadata {
  entityId: string
  ssoUrl: string
  certificates: string[]
}

const md = (name: string) => `*[local-name()='${name}' and namespace-uri()='${MD}']`

/**
 * The entity id, the HTTP-Redirect single sign-on URL and the signing certificates of the one identity provider an
 * owner's metadata XML describes (an `EntityDescriptor`, or an `EntitiesDescriptor` holding exactly one with an
 * `IDPSSODescriptor`).
 */
export async function readIdpMetadata(xml: string): Promise<IdpMetadata> {
  if (Buffer.byteLength(xml) > SSO_SAML_MAX_BYTES) throw new SamlConfigError('samlMetadataXml', 'The metadata is larger than 256 KiB')
  let doc: XmlDocument
  try {
    doc = await parseSamlXml(xml)
  } catch (err) {
    throw new SamlConfigError('samlMetadataXml', err instanceof SamlRejectedError ? err.message : 'The metadata is not well-formed XML')
  }
  const entities = xpath.selectElements(doc, `//${md('EntityDescriptor')}[${md('IDPSSODescriptor')}]`)
  if (entities.length !== 1) throw new SamlConfigError('samlMetadataXml', entities.length === 0 ? 'The metadata describes no identity provider' : 'The metadata describes more than one identity provider')
  const entity = entities[0] as XmlElement
  const entityId = entity.getAttribute('entityID')?.trim() ?? ''
  if (!entityId || entityId.length > 1024) throw new SamlConfigError('samlMetadataXml', 'The metadata has no entityID of at most 1,024 characters')
  const idp = xpath.selectElements(entity, `./${md('IDPSSODescriptor')}`)[0] as XmlElement
  const sso = xpath.selectElements(idp, `./${md('SingleSignOnService')}`).find((e) => e.getAttribute('Binding') === HTTP_REDIRECT)
  const ssoUrl = sso?.getAttribute('Location')?.trim() ?? ''
  if (!ssoUrl) throw new SamlConfigError('samlMetadataXml', 'The metadata has no SingleSignOnService with the HTTP-Redirect binding')
  const certificates = xpath
    .selectElements(idp, `./${md('KeyDescriptor')}`)
    .filter((k) => !k.getAttribute('use') || k.getAttribute('use') === 'signing')
    .flatMap((k) => xpath.selectElements(k, `.//*[local-name()='X509Certificate' and namespace-uri()='${DS}']`))
    .map((c) => (c.textContent ?? '').replace(/\s+/g, ''))
    .filter((c, i, all) => c.length > 0 && all.indexOf(c) === i)
  if (certificates.length === 0) throw new SamlConfigError('samlMetadataXml', 'The metadata has no signing certificate')
  return { entityId, ssoUrl, certificates }
}

// ---- this service as the provider sees it ----

export interface SamlEndpoints {
  /** This service's entity id for one provider, which is also its metadata URL. */
  spEntityId: string
  acsUrl: string
  metadataUrl: string
}

export function samlEndpoints(publicUrl: string, providerId: string): SamlEndpoints {
  const metadataUrl = `${publicUrl}/api/v1/auth/sso/saml/metadata/${providerId}`
  return { spEntityId: metadataUrl, acsUrl: samlAcsUrl(publicUrl), metadataUrl }
}

export function samlAcsUrl(publicUrl: string): string {
  return `${publicUrl}/api/v1/auth/sso/saml/acs`
}

/** This service's metadata for one provider: entity id, the ACS (HTTP-POST), signed assertions wanted. */
export function serviceProviderMetadata(endpoints: SamlEndpoints): string {
  return generateServiceProviderMetadata({ issuer: endpoints.spEntityId, callbackUrl: endpoints.acsUrl, identifierFormat: null, wantAssertionsSigned: true })
}

// ---- the provider ----

export interface OrgSamlConfig {
  providerId: string
  idpEntityId: string
  ssoUrl: string
  /** PEM certificates; a response signed by any of them is accepted (a rotation lists two). */
  certificates: string[]
  attributeMap: SsoAttributeMap
  endpoints: SamlEndpoints
}

/** A verified response: the person, and what the replay cache keeps. */
export interface SamlVerified {
  identity: OrgVerifiedIdentity
  assertionId: string
  /** Until when the assertion could still be accepted: its replay row is kept that long. */
  acceptedUntil: Date
}

type Node2 = { $?: Record<string, string>; _?: string } & Record<string, unknown>
const first = (v: unknown): Node2 | undefined => (Array.isArray(v) ? (v[0] as Node2 | undefined) : undefined)
const all = (v: unknown): Node2[] => (Array.isArray(v) ? (v as Node2[]) : [])
const timeOf = (value: string | undefined): number | null => {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/** The library's refusal as a reason of step 11. */
export function reasonOf(err: unknown): SamlFailureReason | 'provider_error' {
  if (err instanceof SamlRejectedError) return err.reason
  if (err instanceof SamlStatusError) return 'provider_error'
  const message = err instanceof Error ? err.message : ''
  if (/audience/i.test(message)) return 'audience_mismatch'
  if (/expired|not yet valid|too old|No valid subject confirmation/i.test(message)) return 'expired'
  return 'signature_invalid'
}

export class OrgSamlProvider implements Pick<IdentityProvider, 'id' | 'beginSignIn'> {
  readonly kind = 'saml' as const
  readonly id: string

  constructor(
    readonly config: OrgSamlConfig,
    private readonly now: () => number = Date.now,
  ) {
    this.id = orgProviderName(config.providerId)
  }

  private saml(requestId?: string, forceAuthn = false): SAML {
    return new SAML({
      forceAuthn,
      issuer: this.config.endpoints.spEntityId,
      audience: this.config.endpoints.spEntityId,
      callbackUrl: this.config.endpoints.acsUrl,
      entryPoint: this.config.ssoUrl,
      idpCert: this.config.certificates,
      idpIssuer: this.config.idpEntityId,
      wantAssertionsSigned: true,
      wantAuthnResponseSigned: false,
      acceptedClockSkewMs: SAML_CLOCK_SKEW_MS,
      maxAssertionAgeMs: SAML_MAX_ASSERTION_AGE_MS,
      // the attempt is the request store: its id is checked below against the verified InResponseTo
      validateInResponseTo: ValidateInResponseTo.never,
      identifierFormat: null,
      disableRequestedAuthnContext: true,
      ...(requestId ? { generateUniqueId: () => requestId } : {}),
    })
  }

  /**
   * The provider's page: the AuthnRequest (id `_<state>`) by the HTTP-Redirect binding, `RelayState` the state. For a sign-in
   * that has to be a new one (`prompt=login`) it has `ForceAuthn`.
   */
  async beginSignIn(input: Pick<BeginSignInInput, 'state' | 'prompt'>): Promise<{ authorizationUrl: string }> {
    return { authorizationUrl: await this.saml(requestIdOf(input.state), input.prompt === 'login').getAuthorizeUrlAsync(input.state, undefined, {}) }
  }

  /** Every check of the file comment but replay, for the response of the attempt whose state is `state`. */
  async verifyResponse(samlResponse: string, state: string): Promise<SamlVerified> {
    const xml = decodeSamlResponse(samlResponse)
    const doc = await parseSamlXml(xml)
    const root = doc.documentElement
    if (!root || root.localName !== 'Response') throw new SamlRejectedError('signature_invalid', 'The document is not a SAML Response')
    const { acsUrl } = this.config.endpoints

    // A signature on the response is checked too (the library ignores one that does not verify).
    const rootSigned = xpath.selectElements(root, `./*[local-name()='Signature' and namespace-uri()='${DS}']`).length > 0
    if (rootSigned) {
      let verified: string | null
      try {
        verified = getVerifiedXml(xml, root, this.config.certificates)
      } catch {
        verified = null
      }
      if (!verified) throw new SamlRejectedError('signature_invalid', 'The signature on the response does not verify')
    }
    const destination = root.getAttribute('Destination')
    if (rootSigned && !destination) throw new SamlRejectedError('audience_mismatch', 'The signed response has no Destination')
    if (destination && destination !== acsUrl) throw new SamlRejectedError('audience_mismatch', 'The response is for another Destination')
    if (xpath.selectElements(root, "./*[local-name()='EncryptedAssertion']").length > 0) {
      throw new SamlRejectedError('provider_error', 'Encrypted assertions are not accepted: the provider must send a signed, unencrypted assertion')
    }

    let profile: Profile | null
    try {
      ;({ profile } = await this.saml().validatePostResponseAsync({ SAMLResponse: samlResponse }))
    } catch (err) {
      throw new SamlRejectedError(reasonOf(err), err instanceof Error ? err.message.slice(0, 200) : 'The response was refused')
    }
    if (!profile?.getAssertion) throw new SamlRejectedError('signature_invalid', 'The response has no assertion')

    const requestId = requestIdOf(state)
    if (profile.inResponseTo !== requestId) throw new SamlRejectedError('not_in_response_to', 'The response does not answer this sign-in')

    const assertion = (profile.getAssertion() as { Assertion?: Node2 }).Assertion
    if (!assertion) throw new SamlRejectedError('signature_invalid', 'The response has no assertion')
    const nowMs = this.now()

    // the bearer confirmation must be for this ACS (and this request, when it names one)
    const confirmations = all(first(assertion.Subject)?.SubjectConfirmation)
    const timely = confirmations.filter((sc) => {
      const data = first(sc.SubjectConfirmationData)?.$ ?? {}
      const notOnOrAfter = timeOf(data.NotOnOrAfter)
      const notBefore = timeOf(data.NotBefore)
      return (
        sc.$?.Method === BEARER &&
        data.Recipient === acsUrl &&
        (data.InResponseTo === undefined || data.InResponseTo === requestId) &&
        notOnOrAfter !== null &&
        nowMs - SAML_CLOCK_SKEW_MS < notOnOrAfter &&
        (notBefore === null || notBefore <= nowMs + SAML_CLOCK_SKEW_MS)
      )
    })
    if (timely.length === 0) throw new SamlRejectedError('audience_mismatch', 'No bearer SubjectConfirmationData is for this ACS URL and valid now')

    const assertionId = assertion.$?.ID ?? ''
    if (!assertionId || assertionId.length > 256) throw new SamlRejectedError('signature_invalid', 'The assertion has no ID of at most 256 characters')
    const stated = timeOf(assertion.$?.IssueInstant)
    const issuedAt = stated ?? nowMs
    const ends = [first(assertion.Conditions)?.$?.NotOnOrAfter, ...confirmations.map((sc) => first(sc.SubjectConfirmationData)?.$?.NotOnOrAfter)]
      .map(timeOf)
      .filter((t): t is number => t !== null)
    const latestEnd = ends.length > 0 ? Math.max(...ends) : Number.POSITIVE_INFINITY
    const acceptedUntil = new Date(Math.min(issuedAt + SAML_MAX_ASSERTION_AGE_MS, latestEnd) + SAML_CLOCK_SKEW_MS)

    // the person: the configured email attribute, and the persistent NameID or that email as the subject
    const attributes = (profile.attributes ?? {}) as Record<string, unknown>
    const person = mapAttributes(attributes, this.config.attributeMap)
    if (!person.email) throw new SamlRejectedError('attribute_missing', 'The assertion has no email attribute')
    const persistent = profile.nameIDFormat === NAMEID_PERSISTENT && typeof profile.nameID === 'string' && profile.nameID.length > 0
    if (persistent && profile.nameID.length > 240) throw new SamlRejectedError('attribute_missing', 'The persistent NameID is longer than 240 characters')
    const authnInstant = timeOf(first(assertion.AuthnStatement)?.$?.AuthnInstant)
    return {
      identity: {
        provider: this.id,
        subject: persistent ? profile.nameID : `email:${person.email}`,
        email: person.email,
        emailVerified: false,
        name: person.name,
        organizationHint: null,
        authenticatedAt: authnInstant === null ? null : new Date(authnInstant),
        // the browser brings the response, whenever it likes: what it took is no part of a new sign-in
        provedAgoMs: authnInstant === null || stated === null ? null : Math.max(0, stated - authnInstant) + Math.max(0, nowMs - stated - SAML_DELIVERY_MS),
        claims: { ...attributes, ...(persistent ? { nameID: profile.nameID } : {}) },
        groups: groupsOf(attributes, this.config.attributeMap),
      },
      assertionId,
      acceptedUntil,
    }
  }
}
