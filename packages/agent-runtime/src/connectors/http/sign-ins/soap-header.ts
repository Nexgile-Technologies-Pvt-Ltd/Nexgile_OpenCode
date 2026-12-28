/**
 * A name and a password in the header of a SOAP message: the UsernameToken of WS-Security.
 * https://docs.oasis-open.org/wss-m/wss/v1.1.1/os/wss-UsernameTokenProfile-v1.1.1-os.html (read on 28 December 2026)
 */
import { createHash, randomBytes } from 'node:crypto'
import { elementOf, XmlValueError } from '@nexgile/agent-spec/xml'
import { CallFailure } from '../../failure.ts'
import { envelopeOf, type SoapMessage } from '../soap.ts'
import type { SoapHeaderSettings } from './settings.ts'

const BASE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-'
const SECURITY = `${BASE}wssecurity-secext-1.0.xsd`
const UTILITY = `${BASE}wssecurity-utility-1.0.xsd`
const PASSWORD = `${BASE}username-token-profile-1.0#Password`
const IN_BASE64 = `${BASE}soap-message-security-1.0#Base64Binary`

/** The standard names SHA-1 for this one digest, over a number that is used once, the time and the password. */
export const passwordDigest = (nonce: Buffer, created: string, password: string): string => createHash('sha1').update(nonce).update(created, 'utf8').update(password, 'utf8').digest('base64')

/** The whole message with the sign-in in it, in front of what the package has written into its header. */
export function withSignIn(message: SoapMessage, { user, password_as: as = 'digest', seconds }: SoapHeaderSettings, password: string, { now, system, nonce = randomBytes(16) }: { now: Date; system: string; nonce?: Buffer }): string {
  const moment = (at: Date) => at.toISOString()
  const created = moment(now)
  const until = seconds === undefined ? '' : `<wsu:Timestamp><wsu:Created>${created}</wsu:Created><wsu:Expires>${moment(new Date(now.getTime() + seconds * 1000))}</wsu:Expires></wsu:Timestamp>`
  const shown = as === 'text' ? password : passwordDigest(nonce, created, password)
  const word = () => elementOf('wsse:Password', shown, ` Type="${PASSWORD}${as === 'text' ? 'Text' : 'Digest'}"`)
  const once = `<wsse:Nonce EncodingType="${IN_BASE64}">${nonce.toString('base64')}</wsse:Nonce><wsu:Created>${created}</wsu:Created>`
  try {
    const signIn = `<wsse:Security xmlns:wsse="${SECURITY}" xmlns:wsu="${UTILITY}" soap:mustUnderstand="1">${until}<wsse:UsernameToken>${elementOf('wsse:Username', user)}${word()}${once}</wsse:UsernameToken></wsse:Security>`
    return envelopeOf({ ...message, header: signIn + message.header })
  } catch (error) {
    if (error instanceof XmlValueError) throw new CallFailure('not_sent', 'bad_secret', `The name or the password of the connection to ${system} has a sign in it that XML cannot hold.`)
    throw error
  }
}
