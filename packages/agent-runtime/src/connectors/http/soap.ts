/**
 * SOAP 1.1 and 1.2: the envelope around what a package sends, what stands inside of the one that comes back, and an error of SOAP as the end of
 * a call. (docs/agents/xml.md, https://www.w3.org/TR/2000/NOTE-SOAP-20000508/, https://www.w3.org/TR/soap12-part1/)
 */
import type { Soap } from '@nexgile/agent-spec/schema'
import { asXml, childrenOf, elementOf, type TemplateElement, type XmlElement } from '@nexgile/agent-spec/xml'
import { CallFailure } from '../failure.ts'

const SPACES: Readonly<Record<Soap['version'], string>> = { '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' }
const isEnvelope = ({ name, space }: XmlElement): boolean => name === 'Envelope' && Object.values(SPACES).includes(space)

export const XML_HEAD = '<?xml version="1.0" encoding="utf-8"?>\n'

export interface SoapMessage {
  version: Soap['version']
  /** What stands inside of "Header" and of "Body", with every value written. */
  header: string
  body: string
  /** The token of the sign-in goes into this field of this element of the header, and not into a header of HTTP. */
  session?: { space: string; at: readonly [string, string] }
}

export const envelopeOf = ({ version, header, body }: SoapMessage): string =>
  `${XML_HEAD}<soap:Envelope xmlns:soap="${SPACES[version]}">${header === '' ? '' : `<soap:Header>${header}</soap:Header>`}<soap:Body>${body}</soap:Body></soap:Envelope>`

/** The whole message with the token in it, for a system that calls it a session. */
export function withSession({ session, ...message }: SoapMessage, token: string): string {
  const { space, at: [element, field] } = session!
  return envelopeOf({ ...message, header: `${elementOf(element, { [field]: token }, ` xmlns="${asXml(space)}"`)}${message.header}` })
}

/** The heads that say what is sent. In 1.1 the action has a head of its own, which has to be there also when there is none. */
export const soapHeaders = ({ version, action }: Pick<Soap, 'version' | 'action'>): Record<string, string> =>
  version === '1.1' ? { 'content-type': 'text/xml; charset=utf-8', soapaction: `"${action ?? ''}"` } : { 'content-type': `application/soap+xml; charset=utf-8${action === undefined ? '' : `; action="${action}"`}` }

/** https://www.w3.org/TR/ws-addr-core/ and the draft of it that older services still speak. */
const ADDRESSING: ReadonlySet<string> = new Set(['http://www.w3.org/2005/08/addressing', 'http://schemas.xmlsoap.org/ws/2004/08/addressing'])

/**
 * What WS-Addressing wants in each message, and a package cannot know: an empty "MessageID" gets a number of its own, and an empty "To" the
 * address of the call. `keyIn`: the element that our key goes into, which stays as it is.
 */
export function withAddressing(header: readonly TemplateElement[], { to, keyIn }: { to: string; keyIn: string | undefined }): TemplateElement[] {
  const values: Readonly<Record<string, () => string>> = { MessageID: () => `urn:uuid:${crypto.randomUUID()}`, To: () => to }
  return header.map((element) => {
    const [prefix, name] = element.tag.includes(':') ? (element.tag.split(':') as [string, string]) : ['', element.tag]
    const space = element.attributes.find((one) => one.name === (prefix === '' ? 'xmlns' : `xmlns:${prefix}`))?.text
    if (element.content.length > 0 || name === keyIn || !Object.hasOwn(values, name) || space === undefined || !ADDRESSING.has(space)) return element
    return { ...element, content: [{ text: values[name]!(), from: element.from }] }
  })
}

export interface Fault {
  /** The codes from the outer to the inner one, without the prefix: `Server`, or `Sender` and `FailedAuthentication`. */
  codes: string[]
  /** What it says, for a person. */
  words: string
}

/** The element inside of "Body", or null when there is none. A message that is no SOAP is undefined. */
export function bodyOf(root: XmlElement): XmlElement | null | undefined {
  if (!isEnvelope(root)) return undefined
  const [body] = childrenOf(root, 'Body', root.space)
  return body && (body.children[0] ?? null)
}

const textAt = (element: XmlElement | undefined, ...names: string[]): string => {
  let at = element
  for (const name of names) at = at && childrenOf(at, name)[0]
  return at?.text.trim() ?? ''
}
const localName = (code: string): string => code.slice(code.indexOf(':') + 1).trim()

/** The error of SOAP in this element, if it is one. `wordsOf`: what a detail says, by the names that services use for it. */
export function faultIn(element: XmlElement, wordsOf: (detail: XmlElement) => string): Fault | null {
  if (element.name !== 'Fault' || !Object.values(SPACES).includes(element.space)) return null
  const codes: string[] = []
  let said: string
  let detail: XmlElement | undefined
  if (element.space === SPACES['1.1']) {
    codes.push(...localName(textAt(element, 'faultcode')).split('.'))
    said = textAt(element, 'faultstring')
    detail = childrenOf(element, 'detail')[0]
  } else {
    for (let at = childrenOf(element, 'Code')[0]; at; at = childrenOf(at, 'Subcode')[0]) codes.push(localName(textAt(at, 'Value')))
    said = textAt(element, 'Reason', 'Text')
    detail = childrenOf(element, 'Detail')[0]
  }
  // "Server was unable to process request" says nothing, and the detail does
  const more = detail === undefined ? '' : wordsOf(detail).trim()
  return { codes: codes.filter((code) => code !== ''), words: said === '' || more.includes(said) ? more : more === '' || said.includes(more) ? said : `${said}: ${more}` }
}

/** It is our message that was not right, so nothing was done with it. */
const OURS = new Set(['Client', 'Sender', 'MustUnderstand', 'VersionMismatch', 'DataEncodingUnknown'])
/** https://docs.oasis-open.org/wss-m/wss/v1.1.1/os/wss-SOAPMessageSecurity-v1.1.1-os.html#_Toc307407981 */
const SIGN_IN = new Set(['FailedAuthentication', 'InvalidSecurity', 'InvalidSecurityToken', 'SecurityTokenUnavailable', 'UnsupportedSecurityToken', 'UnsupportedAlgorithm', 'FailedCheck', 'MessageExpired', 'Authentication', 'Unauthenticated'])

/** What an error of SOAP says about the call. One of the system may come after it has done a part of the work, so an action is open then. */
export function failureOfFault({ codes }: Fault, words: string, system: string): CallFailure {
  if (codes.some((code) => SIGN_IN.has(code))) return new CallFailure('refused', 'sign_in_needed', `${system} does not accept the sign-in of the connection.${words}`)
  if (OURS.has(codes[0] ?? '')) return new CallFailure('refused', 'server_refused', `${system} refused the call.${words}`)
  return new CallFailure('not_known', 'server_error', `${system} answered with a failure of its own.${words}`, true)
}
