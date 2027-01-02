/** From what a system answered over HTTP to what is known about the call. */
import { startOf } from '@nexgile/agent-spec/cut'
import { answerOf, type DataSchema, type HttpAnswer } from '@nexgile/agent-spec/schema'
import { readingXml, readXml, valueOfXml, type XmlElement } from '@nexgile/agent-spec/xml'
import { inTurns, Turns } from '../../clock/index.ts'
import { type CameAlong, DAY_USED_UP, IN_USE, type Json, placeOfFile, SYSTEM_AWAY, TOO_MANY_CALLS, type ToolCall } from '../../contracts/index.ts'
import { LARGE_BYTES, roomForLarge } from '../../engine/large.ts'
import { numberThere, saidNumberThere } from '../../http/number-there.ts'
import { retryAfterOf } from '../../models/failures.ts'
import { withoutSecrets } from '../../secrets/without.ts'
import { answerWithFile, arriving, placeOfOneFile } from '../coming-files.ts'
import { CallFailure, notLetOut, proxyRefused, VERSION_CHANGED } from '../failure.ts'
import { bytesOf, readJson, readLargeJson, textOf } from '../json.ts'
import { charactersIn } from './characters.ts'
import { nameIn } from './file.ts'
import { filesInValue, withParts } from './files-in-values.ts'
import { rootPartOf } from './parts.ts'
import type { Operation } from './request.ts'
import { rowsOf } from './rows.ts'
import { isNoToAwsKey } from './sign-ins/aws.ts'
import { bodyOf, failureOfFault, faultIn, type Fault } from './soap.ts'

const MOST_BYTES = 10_000_000
/** Where the package takes a file out of the answer. As Base64 it has a third more bytes than by itself. */
const MOST_WITH_FILES = 40_000_000
/** Of a failure, only its first words are for a person. */
const MOST_FAILURE_BYTES = 100_000
const MOST_WORDS = 300

/** For a system whose answer says more than its status. */
export interface Meant {
  /** The status that its code really means. Null: its own one. */
  as: number | typeof DAY_USED_UP | null
  /** The words for a person, when they do not stand where every system has them. */
  words: string | null
  /** So long its limit still holds, when a header of its own says it and none of HTTP. */
  waitMs?: number | null
  /** Its code in the words of the system, for whoever wants only some of its refusals. */
  codes?: readonly string[]
}
export type Means = (answer: Json | undefined, status: number, headers: Headers, now: Date) => Meant

/** So long a system is left alone whose calls of a day are used up, by everybody here. */
const DAY_PAUSE_MS = 10 * 60_000
const DAY_OVER = 'takes no more calls today: the company has used all calls that it has for a day over there.'
/** The limit of a day is reached. Nothing was looked at, and it works again when the next day begins over there. */
export const usedUp = (system: string, words: string): CallFailure =>
  new CallFailure('refused', DAY_USED_UP, `${system} ${DAY_OVER} It goes on by itself when there are some again.${words}`, false, DAY_PAUSE_MS)

/** The system counts these calls for themselves, so nobody has to give up on the others. */
export const ofItsKind = ({ kind, code, message, mayPass, waitMs }: CallFailure): CallFailure =>
  new CallFailure(kind, code, message.replace(DAY_OVER, 'takes no more calls of this kind today: the company has used all that it has of them for a day over there. Its other calls go on.'), mayPass, waitMs)

/** What stands in the way of using this answer, or null when the system says that it did it. */
export async function failureIn(response: Response, system: string, now: Date, secrets: readonly string[], means?: Means): Promise<CallFailure | null> {
  const { status, headers } = response
  if (status >= 200 && status < 300) return null
  const stayed = notLetOut(response, system)
  if (stayed) return stayed
  // the person would look for a right in the system, while the company's proxy does not know the address
  const { text } = await firstWords(response, system)
  const root = xmlIn(text)
  const fault = root && faultOf(root)
  const json = root ? undefined : readJson(text)
  // some systems refuse with a line of text. Whoever knows the system can tell what it says
  const line = fault ? { fault: fault.codes } : json === undefined && isPlainText(headers) && text.trim() !== '' ? startOf(text.trim(), MOST_WORDS) : json
  const { as: meant, words: more, waitMs } = means?.(line, status, headers, now) ?? { as: null, words: null }
  const words = (more !== null ? quoted(more, secrets) : fault ? quoted(fault.words, secrets) : root ? quoted(saidInXml(root), secrets) : saidBy(json, secrets)) || (isPage(headers) ? ' The answer is a page: a proxy or a firewall on the way may have sent it.' : '')
  if (meant === DAY_USED_UP) return usedUp(system, words)
  if (meant !== null) return failureOf(meant, { system, headers, now, words, said: `(HTTP ${status})`, waitMs })
  // SOAP sends each of its errors with 500, also when only our message was wrong. The other numbers come from what stands in front of it
  if (fault && (status === 500 || status === 400)) return failureOfFault(fault, words, system)
  // AWS has no 401: it names the key in place of the right
  if (isNoToAwsKey(response, json, root)) return failureOf(401, { system, headers, now, words, said: `(HTTP ${status})` })
  return failureOf(status, { system, headers, now, words, said: `(HTTP ${status})`, waitMs })
}

const isPlainText = (headers: Headers): boolean => /^text\/plain\b/i.test(headers.get('content-type') ?? '')
export const isPage = (headers: Headers): boolean => /html/i.test(headers.get('content-type') ?? '')
const A_PAGE = ', but a page. Often this is a page to sign in'

/** What a status means. `words`: what the system says about it, as `saidBy` gives it. `said`: how a person hears of the status. */
export function failureOf(status: number, { system, headers, now, words, said: http, waitMs = null }: { system: string; headers: Headers; now: Date; words: string; said: string; waitMs?: number | null | undefined }): CallFailure {
  const refused = (code: string, message: string, mayPass = false, waitMs: number | null = null) => new CallFailure('refused', code, message + words, mayPass, waitMs)
  /** For what nobody here can put right: whoever runs the system asks for it. */
  const number = saidNumberThere(numberThere(headers), words)
  if (status < 400) {
    // these two say that the call was not done here
    if (status === 307 || status === 308) return refused('redirected', `${system} sends the call to another address ${http}. Write the right address into the settings of the connection.`)
    // another one can come from a page that took the call first
    return new CallFailure('unusable', 'redirected', `${system} answers with another address in place of a result ${http}. Often this is a page to sign in.`)
  }
  switch (status) {
    case 401: return refused('sign_in_needed', `${system} does not accept the sign-in of the connection ${http}.`)
    case 403: return new CallFailure('refused', 'not_allowed', `The account of the connection may not do this in ${system} ${http}.${words}${words === '' ? number : ''}`)
    case 404: return refused('not_found', `${system} does not have this ${http}.`)
    // it comes from the way there, not from the system
    case 407: return proxyRefused(headers, system)
    case 412: return refused(VERSION_CHANGED, `The record in ${system} has changed since it was read ${http}.`)
    case 423: return refused(IN_USE, `Somebody else is at work on this in ${system} at the moment, so it cannot be changed now ${http}.`, true, retryAfterOf(headers, now) ?? waitMs)
    case 429: return refused(TOO_MANY_CALLS, `${system} takes no more calls for now ${http}.`, true, retryAfterOf(headers, now) ?? waitMs)
    case 408:
    case 425: return new CallFailure('not_known', 'server_error', `${system} did not wait for the whole call ${http}.${number}`, true)
  }
  // without a word of why, only the other side can say it
  if (status < 500) return new CallFailure('refused', 'server_refused', `${system} refused the call ${http}.${words}${words === '' ? number : ''}`)
  if (status === 502 || status === 503 || status === 504) return new CallFailure('not_known', SYSTEM_AWAY, `${system} is away ${http}.${words}${number}`, true, retryAfterOf(headers, now))
  // the same read ends in the same way when a system cannot do it at all
  const mayPass = status !== 501 && status !== 505
  return new CallFailure('not_known', 'server_error', `${system} answered with a failure of its own ${http}.${words}${number}`, mayPass, retryAfterOf(headers, now))
}

export interface Answer {
  /** Undefined: there was nothing in it. */
  value: Json | undefined
  /** The package names a limit, and the system has more. */
  more?: boolean
  notes: string[]
  /** Those that stand in `value` with `placeOfFile`. */
  files?: CameAlong[]
}

/** For an answer that is a file: what it is called when the system does not say it, and who takes it when it is large. */
export interface ForFile extends Pick<ToolCall, 'takeFile' | 'mostOfAFile'> {
  name: string | null
}

/** What an answer says, in the form that the package names for it. An error of SOAP is a failure of the call, whatever the status says. */
export async function answerIn(response: Response, operation: Operation, schema: DataSchema | null, system: string, secrets: readonly string[], forFile: ForFile = { name: null }): Promise<Answer> {
  const kind = answerOf({ ...(operation.xml !== undefined && { xml: operation.xml }), ...(operation.soap && { soap: operation.soap }), ...(operation.answer && { answer: operation.answer }) })
  if (kind.kind === 'file') return fileIn(response, schema, system, forFile)
  if (kind.kind === 'json') {
    const answer = await valueIn(response, system, holdsFile(schema) ? MOST_WITH_FILES : MOST_BYTES)
    if (answer.value === undefined) return answer
    const { value, files, notes } = filesInValue(schema, answer.value, { system })
    return { ...answer, value, notes: [...answer.notes, ...notes], ...(files && { files }) }
  }
  if (kind.kind === 'xml') return xmlValueIn(response, { schema, system, secrets, namespaces: kind.namespaces, isSoap: operation.soap !== undefined })
  if (isPage(response.headers)) throw new CallFailure('unusable', 'bad_answer', `${system} gave no ${kind.kind === 'text' ? 'text' : 'table'}${A_PAGE}.`)
  return kind.kind === 'text' ? plainTextIn(response, kind, system) : tableIn(response, kind, schema, system)
}

/** The answer is a file as it is. A page in its place is one to sign in, or the words of a proxy, unless the package wants pages. */
async function fileIn({ headers, body }: Response, schema: DataSchema | null, system: string, { name, takeFile, mostOfAFile }: ForFile): Promise<Answer> {
  const place = placeOfOneFile(schema, mostOfAFile)
  if (place === null) {
    await body?.cancel()
    return { value: undefined, notes: [] }
  }
  if (isPage(headers) && !place.types?.some((type) => /html/i.test(type))) throw new CallFailure('unusable', 'bad_answer', `${system} gave no file${A_PAGE}.`)
  const length = headers.has('content-encoding') ? null : headers.get('content-length')
  const said = nameIn(headers.get('content-disposition'))
  const arrived = body && (await arriving({ name: said ?? name, mediaType: headers.get('content-type'), size: length === null ? null : Number(length), bytes: body as unknown as AsyncIterable<Uint8Array> }, { most: place.most, system, ...(takeFile && { takeFile }) }))
  if (!arrived) throw new CallFailure('unusable', 'bad_answer', `${system} answered without a file.`)
  return { value: answerWithFile(place, arrived, placeOfFile(0)), files: [arrived.file], notes: [] }
}

const holdsFile = (schema: DataSchema | null): boolean =>
  schema?.type === 'object' ? Object.values(schema.properties).some(holdsFile) : schema?.type === 'array' ? holdsFile(schema.items) : schema?.type === 'string' && schema.format === 'file'

export const charsetOf = (type: string | null): string | undefined => /;\s*charset\s*=\s*"?([^\s";]+)/i.exec(type ?? '')?.[1]

interface XmlOptions {
  schema: DataSchema | null
  system: string
  secrets: readonly string[]
  namespaces: Readonly<Record<string, string>> | undefined
  isSoap: boolean
}

export async function xmlValueIn({ headers, body }: Response, { schema, system, secrets, namespaces, isSoap }: XmlOptions): Promise<Answer> {
  const takesFiles = holdsFile(schema)
  const all = await bytesOf(body, { maxBytes: takesFiles ? MOST_WITH_FILES : MOST_BYTES, system, onLarge: { bytes: LARGE_BYTES, tell: roomForLarge } })
  const part = rootPartOf(all, headers.get('content-type'))
  const { text, notes } = charactersIn(part.bytes, { said: charsetOf(part.type), system })
  const beside = part.others.length
  if (beside > 0 && !takesFiles) notes.push(beside === 1 ? 'A file came with the answer. It is not read.' : `${beside} files came with the answer. They are not read.`)
  if (text.trim() === '') return { value: undefined, notes }
  const turns = new Turns()
  const read = await inTurns(readingXml(text), turns)
  if (!read.ok) {
    const why = {
      // it could name a file or an address, and a small one can become a thousand million signs
      doctype: 'brings a document type. Such an answer can fetch files and fill the memory, so it is not read',
      not_xml: `is no XML${isPage(headers) ? A_PAGE : `: something is wrong in line ${read.line}`}`,
      too_large: 'has too many elements, or too many of them inside of each other',
    }[read.why]
    throw new CallFailure('unusable', 'bad_answer', `${system} gave an answer that ${read.why === 'doctype' && isPage(headers) ? `is no XML${A_PAGE}` : why}.`)
  }
  await turns.rest()
  let root: XmlElement | null = read.root
  if (isSoap) {
    const inside = bodyOf(root)
    if (inside === undefined) throw new CallFailure('unusable', 'bad_answer', `${system} gave an answer that is no message of SOAP${isPage(headers) ? A_PAGE : ''}.`)
    root = inside
  } else if (isPage(headers) && root.name.toLowerCase() === 'html') throw new CallFailure('unusable', 'bad_answer', `${system} gave an answer that is no XML${A_PAGE}.`)
  if (root === null) return { value: undefined, notes }
  const fault = isSoap ? faultIn(root, saidInXml) : null
  if (fault) throw failureOfFault(fault, quoted(fault.words, secrets), system)
  const value = valueOfXml(takesFiles ? withParts(root) : root, schema, namespaces ? { namespaces } : {})
  await turns.rest()
  const found = filesInValue(schema, value, { system, parts: part.others })
  const left = beside - (found.taken ?? 0)
  if (takesFiles && left > 0) notes.push(left === 1 ? 'One more file came with the answer, and nothing in it names this file. It is not read.' : `${left} more files came with the answer, and nothing in it names them. They are not read.`)
  return { value: found.value, notes: [...notes, ...found.notes], ...(found.files && { files: found.files }) }
}

/** As many signs as the package wants. The rest is not fetched. */
async function plainTextIn({ headers, body }: Response, { limit }: Extract<HttpAnswer, { kind: 'text' }>, system: string): Promise<Answer> {
  // no character set needs more than four bytes for one sign
  const enough = 4 * (limit + 2)
  const bytes = await bytesOf(body, { maxBytes: MOST_BYTES, system, isEnough: (bytes) => bytes >= enough })
  const { text, notes } = charactersIn(bytes, { said: charsetOf(headers.get('content-type')), system, isPart: bytes.length >= enough })
  if (text.length <= limit) return { value: text, more: false, notes }
  // half of a sign would be another one
  const end = /[\ud800-\udbff]/.test(text.charAt(limit - 1)) ? limit - 1 : limit
  return { value: text.slice(0, end), more: true, notes: [...notes, `The text is longer than the ${limit} characters that the package takes. The rest was left out.`] }
}

async function tableIn({ headers, body }: Response, answer: Extract<HttpAnswer, { kind: 'csv' }>, schema: DataSchema | null, system: string): Promise<Answer> {
  const turns = new Turns()
  const read = async (bytes: Uint8Array, isPart: boolean) => {
    const { text, notes } = charactersIn(bytes, { said: charsetOf(headers.get('content-type')), system, isPart })
    await turns.rest()
    const { rows, more } = await inTurns(rowsOf(text, answer, schema, system), turns)
    return { value: rows, more, notes: more ? [...notes, `The table has more than the ${answer.limit} rows that the package takes. The rest was left out.`] : notes }
  }
  // the titles, the rows, and one that says that there are more. A line break within a value makes it more lines
  let wanted = answer.limit + 2
  let found: Answer | null = null
  let lines = 0
  const bytes = await bytesOf(body, {
    maxBytes: MOST_BYTES, system, onLarge: { bytes: LARGE_BYTES, tell: roomForLarge },
    isEnough: (_, chunk) => {
      for (const byte of chunk) if (byte === 0x0a) lines++
      return lines > wanted
    },
    look: async (bytes) => {
      wanted = lines * 2
      try {
        const part = await read(bytes, true)
        if (part.more) found = part
      } catch (error) {
        // the end of a part can be the middle of a value. What is wrong with the whole table is said about the whole one
        if (!(error instanceof CallFailure)) throw error
      }
      return found !== null
    },
  })
  return found ?? read(bytes, false)
}

/** The JSON of an answer. A text that is no JSON, such as a page to sign in, is no answer. */
export async function valueIn(response: Response, system: string, maxBytes = MOST_BYTES): Promise<Answer> {
  const { headers, body } = response
  const type = headers.get('content-type') ?? ''
  const charset = charsetOf(type)
  let text = ''
  for await (const part of textOf(body, { maxBytes, system, charset })) {
    text += part
    if (text.length >= LARGE_BYTES) roomForLarge()
  }
  if (text.trim() === '') return { value: undefined, notes: [] }
  const value = await readLargeJson(text, new Turns())
  if (value === undefined) throw new CallFailure('unusable', 'bad_answer', `${system} gave an answer that is no JSON${isPage(headers) ? A_PAGE : ''}.`)
  return { value, notes: text.includes('\uFFFD') ? ['Some signs in the answer could not be read and stand as "\uFFFD".'] : [] }
}

/** What an answer says that a function has asked for although it is a no. Some systems, such as Trello, say no in plain words and not in JSON. */
export async function noIn(response: Response, system: string, secrets: readonly string[]): Promise<Answer> {
  if (!/^\s*text\/plain\b/i.test(response.headers.get('content-type') ?? '')) return valueIn(response, system)
  const { text } = await firstWords(response, system)
  if (text.trim() === '') return { value: undefined, notes: [] }
  const value = await readLargeJson(text, new Turns())
  return { value: value === undefined ? withoutSecrets(text, secrets).trim() : value, notes: [] }
}

/** The begin of an answer that says no, or nothing when it cannot be read: what is known stands in the first line of the answer already. */
async function firstWords({ headers, body }: Response, system: string): Promise<{ text: string }> {
  try {
    const { bytes, type } = rootPartOf(await bytesOf(body, { maxBytes: MOST_FAILURE_BYTES, system }), headers.get('content-type'))
    if (/xml/i.test(type ?? '')) return charactersIn(bytes, { said: charsetOf(type), system })
    return { text: new TextDecoder().decode(bytes) }
  } catch {
    return { text: '' }
  }
}

function xmlIn(text: string): XmlElement | null {
  const read = /^\s*</.test(text) ? readXml(text) : null
  return read?.ok && read.root.name.toLowerCase() !== 'html' ? read.root : null
}

function faultOf(root: XmlElement): Fault | null {
  const inside = bodyOf(root)
  return inside ? faultIn(inside, saidInXml) : null
}

/** The words of an answer that says no, as a sentence behind our own; nothing when it has none. */
export const saidBy = (value: Json | undefined, secrets: readonly string[]): string => quoted(saidIn(value), secrets)

function quoted(words: string, secrets: readonly string[]): string {
  // before anything is cut: half of a secret is found by nobody any more
  const said = withoutSecrets(words, secrets).replaceAll(/[\s\p{Cc}]+/gu, ' ').trim()
  return said === '' ? '' : ` It says: "${said.length > MOST_WORDS ? `${said.slice(0, MOST_WORDS).toWellFormed()}…` : said}"`
}

/** The names that services use for it, RFC 9457 and both forms of OData included. */
function saidIn(value: Json | undefined, depth = 0): string {
  if (typeof value === 'string') return depth === 0 ? '' : value
  if (typeof value !== 'object' || value === null || depth > 3) return ''
  if (Array.isArray(value)) return saidIn(value[0], depth + 1)
  // systems on .NET write "Message", and an answer in XML has the names of its elements
  const nameIn = (name: string) => (Object.hasOwn(value, name) ? name : Object.keys(value).find((one) => one.toLowerCase() === name))
  const [message, detail] = ['message', 'detail'].map((name) => value[nameIn(name) ?? ''])
  // ServiceNow writes "Operation Failed" into the first one, and the reason into the second
  if (typeof message === 'string' && typeof detail === 'string' && message.trim() !== '' && detail.trim() !== '') return detail.includes(message) ? detail : `${message}: ${detail}`
  for (const name of ['message', 'detail', 'error_description', 'value', 'error', 'odata.error', 'errors', 'title']) {
    const own = nameIn(name)
    const said = own === undefined ? '' : saidIn(value[own], depth + 1)
    if (said !== '') return said
  }
  return ''
}

/** The names in XML, small and without the signs between the words. An error code alone tells a person nothing. */
const IN_XML = ['errormessage', 'errortext', 'message', 'messagetext', 'detail', 'faultstring', 'description', 'errordescription', 'reason', 'text', 'error', 'title']

/** The same for an answer in XML: the first element with one of these names and a text in it, the names in this order. */
function saidInXml(root: XmlElement): string {
  const found = new Map<string, string>()
  const look = (element: XmlElement, depth: number): void => {
    const name = element.name.toLowerCase().replaceAll(/[^a-z]/g, '')
    if (IN_XML.includes(name) && element.text.trim() !== '' && !found.has(name)) found.set(name, element.text.trim())
    if (depth < 6) for (const child of element.children.slice(0, 50)) look(child, depth + 1)
  }
  look(root, 0)
  return IN_XML.map((name) => found.get(name)).find((words) => words !== undefined) ?? ''
}
