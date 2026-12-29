/**
 * A statement in SAML 2.0 that the Runtime signs with a key of the connection. A service takes it as the permission itself, for one account
 * (RFC 7522). SAP SuccessFactors gives its programs a token for nothing else.
 *
 * - The statement: https://docs.oasis-open.org/security/saml/v2.0/saml-core-2.0-os.pdf (2.3.3 and 5.4)
 * - Its signature: https://www.w3.org/TR/xmldsig-core1/, over the one form of https://www.w3.org/TR/xml-exc-c14n/
 *
 * XML can be written in many ways, and a signature holds for the one form alone in which attributes are sorted, no element closes itself and
 * nothing stands between two of them. So the statement is written in this form from the start, and what is signed is what is sent.
 */
import { createHash, randomUUID, type X509Certificate } from 'node:crypto'
import { CallFailure } from '../../failure.ts'
import { checkFits, type PrivateKey, signatureOf, UnusableKey } from '../../../secrets/keys.ts'
import type { StatementSettings } from './settings.ts'

/** A statement begins a little in the past, so that a system whose clock is behind takes it too. */
const BEFORE_S = 30
const [SAML, DSIG, EXCLUSIVE] = ['urn:oasis:names:tc:SAML:2.0:', 'http://www.w3.org/2000/09/xmldsig#', 'http://www.w3.org/2001/10/xml-exc-c14n#']
const SIGN: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\r': '&#xD;', '\n': '&#xA;', '\t': '&#x9;' }
const text = (value: string): string => value.replace(/[&<>\r]/g, (sign) => SIGN[sign]!)
const quoted = (value: string): string => value.replace(/[&<"\r\n\t]/g, (sign) => SIGN[sign]!)

export function signedStatement(
  { issuer, subject, audience, seconds, says }: StatementSettings,
  { key, chain }: Pick<PrivateKey, 'key'> & { chain: readonly X509Certificate[] },
  { recipient, now, system, id = `_${randomUUID()}` }: { recipient: string; now: Date; system: string; id?: string },
): string {
  try {
    checkFits(key, 'RS256')
  } catch (error) {
    if (error instanceof UnusableKey) throw new CallFailure('not_sent', 'bad_secret', `The key in the secret of the connection to ${system} ${error.message}.`)
    throw error
  }
  const begin = Math.floor(now.getTime() / 1000) - BEFORE_S
  const at = (second: number): string => new Date(second * 1000).toISOString().replace('.000Z', 'Z')
  const [from, to] = [at(begin), at(begin + seconds)]
  const of = (signature: string): string =>
    `<saml2:Assertion xmlns:saml2="${SAML}assertion" ID="${id}" IssueInstant="${from}" Version="2.0"><saml2:Issuer>${text(issuer)}</saml2:Issuer>${signature}` +
    `<saml2:Subject><saml2:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified">${text(subject)}</saml2:NameID>` +
    `<saml2:SubjectConfirmation Method="${SAML}cm:bearer"><saml2:SubjectConfirmationData NotOnOrAfter="${to}" Recipient="${quoted(recipient)}"></saml2:SubjectConfirmationData></saml2:SubjectConfirmation></saml2:Subject>` +
    `<saml2:Conditions NotBefore="${from}" NotOnOrAfter="${to}"><saml2:AudienceRestriction><saml2:Audience>${text(audience)}</saml2:Audience></saml2:AudienceRestriction></saml2:Conditions>` +
    `<saml2:AuthnStatement AuthnInstant="${from}" SessionIndex="${id}"><saml2:AuthnContext><saml2:AuthnContextClassRef>${SAML}ac:classes:X509</saml2:AuthnContextClassRef></saml2:AuthnContext></saml2:AuthnStatement>` +
    `<saml2:AttributeStatement>${Object.entries(says).map(([name, value]) => `<saml2:Attribute Name="${quoted(name)}"><saml2:AttributeValue>${text(value)}</saml2:AttributeValue></saml2:Attribute>`).join('')}</saml2:AttributeStatement></saml2:Assertion>`
  const digest = createHash('sha256').update(of('')).digest('base64')
  // by itself it names its namespace, and inside of the signature the signature does
  const signed = (space: string): string =>
    `<ds:SignedInfo${space}><ds:CanonicalizationMethod Algorithm="${EXCLUSIVE}"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></ds:SignatureMethod>` +
    `<ds:Reference URI="#${id}"><ds:Transforms><ds:Transform Algorithm="${DSIG}enveloped-signature"></ds:Transform><ds:Transform Algorithm="${EXCLUSIVE}"></ds:Transform></ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo>`
  const signature = signatureOf('RS256', signed(` xmlns:ds="${DSIG}"`), key).toString('base64')
  const about = chain.length === 0 ? '' : `<ds:KeyInfo><ds:X509Data><ds:X509Certificate>${chain[0]!.raw.toString('base64')}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>`
  return Buffer.from(of(`<ds:Signature xmlns:ds="${DSIG}">${signed('')}<ds:SignatureValue>${signature}</ds:SignatureValue>${about}</ds:Signature>`)).toString('base64')
}
