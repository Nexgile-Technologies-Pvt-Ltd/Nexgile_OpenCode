/** The ways to sign in that Yardly knows (infra/dev/fake-business/yardly-sign-ins.ts), as the settings of a connection, and two calls that Yardly takes. */
import { YARDLY_SIGN_INS, yardlyKeys } from '../../../../../../../infra/dev/fake-business.ts'
import type { HttpSettings } from '../../index.ts'

const { client, signing } = yardlyKeys()
const { token, oauth, aws, signedBody, soap } = YARDLY_SIGN_INS
const WITH_CERTIFICATE = JSON.stringify({ certificate: client.certificate, certificate_key: client.key })

export interface Way {
  settings(at: { url: string }): Partial<HttpSettings>
  secret: string
  /** It needs the line with a certificate. */
  tls?: true
  /** It signs in inside of a SOAP message, and nothing else can be asked. */
  onlySoap?: true
  /** Its parts that nobody may read in an answer. */
  hidden: string[]
}
export const signed_token = (algorithm: 'RS256' | 'PS256' | 'ES256', more: Partial<Extract<HttpSettings['sign_in'], { signed_token: unknown }>['signed_token']> = {}): HttpSettings['sign_in'] => ({ signed_token: { algorithm, issuer: token.issuer, audience: token.audience, ...more } })
const proof = (as: 'client' | 'grant', url: string): HttpSettings['sign_in'] => ({ oauth: { token_url: url + oauth.tokenPath, client_id: oauth.clientId, signed: { as, algorithm: 'RS256', key_id: signing.rsa.id, ...(as === 'grant' && { subject: oauth.account }) } } })
export const YARDLY_BODY = {
  header: 'X-Yardly-Signature', value: 'sha256={signature}', over: '{time}.{number}.{method}.{path_and_query}.{body}', key_id: signedBody.keyId,
  headers: { 'X-Yardly-Time': '{time}', 'X-Yardly-Number': '{number}', 'X-Yardly-Key': '{key_id}' },
}
const KEYS = JSON.stringify({ access_key_id: aws.accessKeyId, secret_access_key: aws.secretAccessKey })
const BASIC = { basic: { user: soap.user } }

export const WAYS: Record<string, Way> = {
  'a token of RS256': { settings: () => ({ sign_in: signed_token('RS256', { key_id: signing.rsa.id }) }), secret: signing.rsa.pem, hidden: [signing.rsa.pem] },
  'a token of PS256': { settings: () => ({ sign_in: signed_token('PS256', { key_id: signing.rsa.id }) }), secret: signing.rsa.pem, hidden: [signing.rsa.pem] },
  'a token of ES256': { settings: () => ({ sign_in: signed_token('ES256', { key_id: signing.ec.id }) }), secret: signing.ec.pem, hidden: [signing.ec.pem] },
  'a token that names the certificate': { settings: () => ({ sign_in: signed_token('RS256', { certificate_as: 'x5t#S256' }) }), secret: `${client.certificate}\n${client.key}`, hidden: [client.key] },
  'a token with the whole certificate': { settings: () => ({ sign_in: signed_token('RS256', { certificate_as: 'x5c' }) }), secret: JSON.stringify({ certificate: client.certificate, key: client.key }), hidden: [client.key] },
  'a signed client of OAuth': { settings: ({ url }) => ({ sign_in: proof('client', url) }), secret: signing.rsa.pem, hidden: [signing.rsa.pem] },
  'a signed grant of OAuth': { settings: ({ url }) => ({ sign_in: proof('grant', url) }), secret: signing.rsa.pem, hidden: [signing.rsa.pem] },
  'the signature of AWS': { settings: () => ({ sign_in: { aws: { service: aws.service, region: aws.region } } }), secret: KEYS, hidden: [aws.secretAccessKey] },
  'a role of AWS': { settings: ({ url }) => ({ sign_in: { aws: { service: aws.service, region: aws.region, role: aws.role, external_id: aws.externalId, sts_url: url + aws.stsPath } } }), secret: KEYS, hidden: [aws.secretAccessKey] },
  'a signature over the body': { settings: () => ({ sign_in: { signed_body: YARDLY_BODY } }), secret: signedBody.key, hidden: [signedBody.key] },
  'a digest in the message': { settings: () => ({ sign_in: { soap_header: { user: soap.user, seconds: 60 } } }), secret: soap.password, onlySoap: true, hidden: [soap.password] },
  'a password in the message': { settings: () => ({ sign_in: { soap_header: { user: soap.user, password_as: 'text' } } }), secret: soap.password, onlySoap: true, hidden: [soap.password] },
  'a certificate alone': { settings: () => ({ sign_in: 'none', client_certificate: true }), secret: `${client.certificate}\n${client.key}`, tls: true, hidden: [client.key] },
  'a certificate and a password': { settings: () => ({ sign_in: BASIC, client_certificate: true }), secret: JSON.stringify({ ...(JSON.parse(WITH_CERTIFICATE) as object), password: soap.password }), tls: true, hidden: [client.key, soap.password] },
  'OAuth with the certificate': { settings: ({ url }) => ({ client_certificate: true, sign_in: { oauth: { token_url: url + oauth.tokenPath, client_id: oauth.clientId, client_in: 'certificate' } } }), secret: WITH_CERTIFICATE, tls: true, hidden: [client.key] },
  'a certificate for the line and for the token': { settings: () => ({ client_certificate: true, sign_in: signed_token('RS256', { certificate_as: 'x5t' }) }), secret: WITH_CERTIFICATE, tls: true, hidden: [client.key] },
}

const F = 'xmlns:f="http://freight.example/2009"'
/** What a package writes for a value of the input. */
export const given = (name: string) => `\${input.${name}}`
export const READ = { method: 'POST', path: '/services/delivery', soap: { version: '1.1', action: 'http://freight.example/GetDelivery', body: `<f:GetDelivery ${F}><f:Number>${given('number')}</f:Number></f:GetDelivery>` } }
export const MOVE = { method: 'POST', path: '/services/planning', soap: { version: '1.2', action: 'http://freight.example/MoveDelivery', header: '<a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing"/>', body: `<f:MoveDelivery ${F}><f:Number>${given('number')}</f:Number><f:Day>${given('day')}</f:Day></f:MoveDelivery>` }, key_sent_as: { field: 'MessageID' } }
