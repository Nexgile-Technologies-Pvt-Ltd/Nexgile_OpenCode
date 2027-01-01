/**
 * The ways in which other systems show who sends an event (FLW-2, #2063), each as the documents of its vendor say it. Nothing of a message is
 * believed before one of these has said yes. Where a system knows two secrets for a while, each of them is right. docs/agents/event-addresses.md
 * names the documents.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { parseJson } from '@nexgile/agent-spec/json-text'
import type { Json } from '../contracts/json.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import { checkSignature, keyOfSecret, LEAST_SECRET_BYTES, MOST_AGE_MS, signatureOf } from '../triggers/signature.ts'
import { type CertificateProblem, certificateProblem } from './certificate.ts'
import { asObject } from './message.ts'
import { type Place, readPlace, valueIn } from './place.ts'
import type { Sign, SignForm } from './setting.ts'

/** What came in, before anything is believed. */
export interface Message {
  headerOf(name: string): string | null
  /** What stands behind the "?" of the address. */
  query: Readonly<Record<string, string>>
  bytes: Uint8Array
  /** The header in which the proxy hands on a certificate, when the settings file names one. */
  certificate: string | null
}

export type NotProven = 'no_secret' | 'short_secret' | 'wrong_signature' | 'wrong_key' | 'old_time' | 'wrong_organization' | CertificateProblem
/** `secret`: which of the secrets was the right one. Null for a certificate. */
export type Proof = { ok: true; secret: number | null } | { ok: false; why: NotProven }

/** One event of a message. A system may send several at once. */
export interface FoundEvent {
  /** What happened, the most exact name first: `issues.opened`, `issues`. */
  names: string[]
  /** Null: the message names none. Then what stands in it says whether it was here before. */
  id: string | null
  at: Date | null
  body: Json
  /** A question of the system whether somebody is there, or news about the address itself. It starts nothing. */
  isHello?: boolean
}

export interface Example {
  id: string
  event: string
  body: string
  contentType: string
  /** Where the setting of an address looks for the name and the id. */
  headers?: Record<string, string>
}
export interface SentExample {
  headers: Record<string, string>
  query: Record<string, string>
  body: string
}

interface Form<S extends Sign = Sign> {
  /** `there`: the other system makes the secret, and it is entered here. */
  secret: 'here' | 'there' | 'none'
  prove(sign: S, message: Message, secrets: readonly string[], now: Date, body: Json | null): Proof
  eventsIn(body: Json, message: Message): FoundEvent[]
  /** What the system would send. Undefined: a certificate cannot be made here. */
  example?(sign: S, secret: string, example: Example, now: Date): SentExample
}
type SignOf<F extends SignForm> = Extract<Sign, { form: F }>

const RIGHT = (secret: number | null): Proof => ({ ok: true, secret })
const wrong = (why: NotProven): Proof => ({ ok: false, why })
const digest = (value: string | Uint8Array): Buffer => createHash('sha256').update(value).digest()
/** Of two texts of any length, in a time that says nothing about them. */
const isSame = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b))
const isSameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.byteLength === b.byteLength && timingSafeEqual(a, b)
type Hash = 'sha256' | 'sha512' | 'sha1'
const hmac = (hash: Hash, secret: string, ...parts: Array<string | Uint8Array>): Buffer => {
  const made = createHmac(hash, Buffer.from(secret, 'utf8'))
  for (const part of parts) made.update(part)
  return made.digest()
}

/** Goes through the secrets that hold. All of them are too short: that is said, and not that the signature is wrong. */
function withSecrets(secrets: readonly string[], isRight: (secret: string) => boolean, why: NotProven = 'wrong_signature'): Proof {
  if (secrets.length === 0) return wrong('no_secret')
  const long = secrets.map((secret) => Buffer.byteLength(secret, 'utf8') >= LEAST_SECRET_BYTES)
  const found = secrets.findIndex((secret, index) => long[index] && isRight(secret))
  return found >= 0 ? RIGHT(found) : wrong(long.includes(true) ? why : 'short_secret')
}

const isRecent = (at: number, now: Date): boolean => Math.abs(now.getTime() - at) <= MOST_AGE_MS
const inTime = (proof: Proof, at: number | null, now: Date): Proof => (proof.ok && (at === null || Number.isNaN(at) || !isRecent(at, now)) ? wrong('old_time') : proof)

/** A signature as hexadecimal digits with something in front, such as `sha256=`. */
function hexBehind(before: string, given: string | null): Buffer | null {
  if (given === null || !given.startsWith(before)) return null
  const digits = given.slice(before.length)
  return /^(?:[0-9a-f]{2})+$/i.test(digits) ? Buffer.from(digits, 'hex') : null
}

const textAt = (body: Json, ...way: string[]): string | null => {
  const value = valueIn(body, way)
  return typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : null
}
const SECONDS = /^\d{1,11}$/
const secondsOf = (text: string | null): number | null => (text !== null && SECONDS.test(text) ? Number(text) * 1000 : null)
const dateOf = (ms: number | null): Date | null => (ms === null || Number.isNaN(ms) ? null : new Date(ms))
const seconds = (now: Date): string => String(Math.floor(now.getTime() / 1000))
const one = (names: Array<string | null>, id: string | null, at: Date | null, body: Json, isHello = false): FoundEvent[] => [
  { names: names.filter((name) => name !== null), id, at, body, ...(isHello && { isHello }) },
]
/** What somebody has written into an example. Null: it is no JSON, and the address will say so. */
function jsonOf(text: string): Json {
  try {
    return parseJson(text)
  } catch {
    return null
  }
}
const json = (example: Example): Record<string, string> => ({ ...example.headers, 'content-type': example.contentType })

const standard: Form<SignOf<'standard'>> = {
  secret: 'here',
  prove(_, message, secrets, now) {
    if (secrets.length === 0) return wrong('no_secret')
    const event = { id: message.headerOf('webhook-id') ?? '', timestamp: message.headerOf('webhook-timestamp') ?? '', signature: message.headerOf('webhook-signature') ?? '', body: message.bytes }
    const keys = secrets.map(keyOfSecret)
    if (keys.every((key) => key === null)) return wrong('short_secret')
    const found = keys.map((key) => (key === null ? 'wrong' : checkSignature(event, [key], now)))
    const right = found.indexOf('right')
    return right >= 0 ? RIGHT(right) : wrong(found.includes('old') ? 'old_time' : 'wrong_signature')
  },
  eventsIn: (body, message) => one([textAt(body, 'type')], message.headerOf('webhook-id'), dateOf(secondsOf(message.headerOf('webhook-timestamp'))), body),
  example(_, secret, example, now) {
    const event = { id: example.id, timestamp: seconds(now), body: Buffer.from(example.body) }
    return { headers: { ...json(example), 'webhook-id': event.id, 'webhook-timestamp': event.timestamp, 'webhook-signature': signatureOf(keyOfSecret(secret)!, event) }, query: {}, body: example.body }
  },
}

const github: Form<SignOf<'github'>> = {
  secret: 'here',
  prove(_, message, secrets) {
    const given = hexBehind('sha256=', message.headerOf('x-hub-signature-256'))
    return withSecrets(secrets, (secret) => given !== null && isSameBytes(given, hmac('sha256', secret, message.bytes)))
  },
  eventsIn(body, message) {
    const name = message.headerOf('x-github-event')
    const action = textAt(body, 'action')
    return one([name && action ? `${name}.${action}` : null, name], message.headerOf('x-github-delivery'), null, body, name === 'ping')
  },
  example(_, secret, example) {
    // `issues.opened` is `issues` in the header and `opened` in the message. Without that, the header says all of it
    const action = textAt(jsonOf(example.body), 'action')
    const name = action !== null && example.event.endsWith(`.${action}`) ? example.event.slice(0, -action.length - 1) : example.event
    return {
      headers: { ...json(example), 'x-github-event': name, 'x-github-delivery': example.id, 'x-hub-signature-256': `sha256=${hmac('sha256', secret, example.body).toString('hex')}` },
      query: {},
      body: example.body,
    }
  },
}

/** GitLab signs with a token that it makes itself, `whsec_…`, in the form of Standard Webhooks. An older secret token stands in a header as it is. */
const gitlab: Form<SignOf<'gitlab'>> = {
  secret: 'here',
  prove(_, message, secrets, now) {
    const signing = secrets.map((secret) => secret.startsWith('whsec_'))
    const token = message.headerOf('x-gitlab-token')
    if (message.headerOf('webhook-signature') !== null && signing.includes(true)) {
      const kept = secrets.flatMap((secret, index) => (signing[index] ? [{ secret, index }] : []))
      const found = standard.prove({ form: 'standard' }, message, kept.map(({ secret }) => secret), now, null)
      if (found.ok) return RIGHT(kept[found.secret!]!.index)
      if (!signing.includes(false)) return found
    }
    // a signing token never comes as it is: whoever sends it so has it from somewhere else
    return withSecrets(secrets, (secret) => !secret.startsWith('whsec_') && token !== null && isSame(token, secret))
  },
  eventsIn(body, message) {
    const kind = textAt(body, 'object_kind') ?? textAt(body, 'event_name') ?? message.headerOf('x-gitlab-event')
    const action = textAt(body, 'object_attributes', 'action')
    return one([kind && action ? `${kind}.${action}` : null, kind], message.headerOf('webhook-id') ?? message.headerOf('idempotency-key'), dateOf(secondsOf(message.headerOf('webhook-timestamp'))), body)
  },
  example(_, secret, example, now) {
    const sent = secret.startsWith('whsec_') ? standard.example!({ form: 'standard' }, secret, example, now) : { headers: { ...json(example), 'x-gitlab-token': secret }, query: {}, body: example.body }
    return { ...sent, headers: { ...sent.headers, 'idempotency-key': example.id } }
  },
}

const stripe: Form<SignOf<'stripe'>> = {
  secret: 'there',
  prove(_, message, secrets, now) {
    const { time, given } = stripeHeader(message.headerOf('stripe-signature'))
    const proof = withSecrets(secrets, (secret) => {
      if (time === null) return false
      const wanted = hmac('sha256', secret, `${time}.`, message.bytes)
      return given.some((found) => isSameBytes(found, wanted))
    })
    return inTime(proof, secondsOf(time), now)
  },
  eventsIn: (body) => one([textAt(body, 'type')], textAt(body, 'id'), dateOf(secondsOf(textAt(body, 'created'))), body),
  example: (_, secret, example, now) => ({
    headers: { ...json(example), 'stripe-signature': `t=${seconds(now)},v1=${hmac('sha256', secret, `${seconds(now)}.`, example.body).toString('hex')}` },
    query: {},
    body: example.body,
  }),
}
const MOST_SIGNATURES = 20
/** `t=1492774577,v1=…,v1=…`, with other entries that say nothing for us. While a secret is renewed there is a `v1` for each. */
function stripeHeader(header: string | null): { time: string | null; given: Buffer[] } {
  const parts = (header ?? '').split(',').slice(0, MOST_SIGNATURES).map((part) => part.trim())
  const time = parts.find((part) => part.startsWith('t='))?.slice(2) ?? null
  return { time: time !== null && SECONDS.test(time) ? time : null, given: parts.map((part) => hexBehind('v1=', part)).filter((found) => found !== null) }
}

const shopify: Form<SignOf<'shopify'>> = {
  secret: 'there',
  prove(_, message, secrets) {
    const given = Buffer.from(shopifyHeader(message, 'hmac-sha256') ?? '', 'base64')
    return withSecrets(secrets, (secret) => isSameBytes(given, hmac('sha256', secret, message.bytes)))
  },
  eventsIn: (body, message) => one([shopifyHeader(message, 'topic')], shopifyHeader(message, 'webhook-id'), dateOf(Date.parse(shopifyHeader(message, 'triggered-at') ?? '')), body),
  example: (_, secret, example, now) => ({
    headers: { ...json(example), 'x-shopify-topic': example.event, 'x-shopify-webhook-id': example.id, 'x-shopify-triggered-at': now.toISOString(), 'x-shopify-hmac-sha256': hmac('sha256', secret, example.body).toString('base64') },
    query: {},
    body: example.body,
  }),
}
/** The newer events of Shopify have the same headers without the "X". */
const shopifyHeader = (message: Message, name: string): string | null => message.headerOf(`x-shopify-${name}`) ?? message.headerOf(`shopify-${name}`)

const slack: Form<SignOf<'slack'>> = {
  secret: 'there',
  prove(_, message, secrets, now) {
    const time = message.headerOf('x-slack-request-timestamp')
    const given = hexBehind('v0=', message.headerOf('x-slack-signature'))
    const proof = withSecrets(secrets, (secret) => given !== null && time !== null && SECONDS.test(time) && isSameBytes(given, hmac('sha256', secret, `v0:${time}:`, message.bytes)))
    return inTime(proof, secondsOf(time), now)
  },
  eventsIn(body, message) {
    const type = textAt(body, 'type')
    const at = dateOf(secondsOf(message.headerOf('x-slack-request-timestamp')))
    // a command that somebody writes comes as a form, with its name in `command`
    const name = type === 'event_callback' ? (textAt(body, 'event', 'type') ?? type) : (type ?? textAt(body, 'command'))
    return one([name], textAt(body, 'event_id') ?? textAt(body, 'trigger_id'), at, body, type === 'url_verification')
  },
  example: (_, secret, example, now) => ({
    headers: { ...json(example), 'x-slack-request-timestamp': seconds(now), 'x-slack-signature': `v0=${hmac('sha256', secret, `v0:${seconds(now)}:`, example.body).toString('hex')}` },
    query: {},
    body: example.body,
  }),
}

const jira: Form<SignOf<'jira'>> = {
  secret: 'here',
  prove(_, message, secrets) {
    const given = hexBehind('sha256=', message.headerOf('x-hub-signature'))
    return withSecrets(secrets, (secret) => given !== null && isSameBytes(given, hmac('sha256', secret, message.bytes)))
  },
  eventsIn(body, message) {
    const at = valueIn(body, ['timestamp'])
    return one([textAt(body, 'webhookEvent')], message.headerOf('x-atlassian-webhook-identifier'), typeof at === 'number' && Number.isSafeInteger(at) ? dateOf(at) : null, body)
  },
  example: (_, secret, example) => ({
    headers: { ...json(example), 'x-atlassian-webhook-identifier': example.id, 'x-hub-signature': `sha256=${hmac('sha256', secret, example.body).toString('hex')}` },
    query: {},
    body: example.body,
  }),
}

/** Outbound messages have no signature. They come with the certificate of Salesforce, or with a key in the address, and name the organisation. */
const salesforce: Form<SignOf<'salesforce'>> = {
  secret: 'here',
  prove(sign, message, secrets, now, body) {
    const proof = sign.certificate ? certificateProof(message, sign.certificate, now) : keyInAddress(message, secrets)
    if (!proof.ok) return proof
    // the same id has 15 signs, or three more that only repeat which letters are large
    const said = textAt(notificationsIn(body), 'OrganizationId')
    return said !== null && said.slice(0, 15) === sign.organization.slice(0, 15) ? proof : wrong('wrong_organization')
  },
  eventsIn(body) {
    const all = asObject(notificationsIn(body)) ?? {}
    // a key with which one could act in Salesforce. Nobody here needs it, so it goes no further
    const { SessionId: _, Notification: told = [], ...rest } = all
    return (Array.isArray(told) ? told : [told]).map((entry): FoundEvent => {
      const type = textAt(entry, 'sObject', '_type')
      return { names: type === null ? [] : [type.split(':').at(-1)!], id: textAt(entry, 'Id'), at: null, body: { ...rest, Notification: entry } }
    })
  },
  example: (_, secret, example) => ({ headers: json(example), query: { key: secret }, body: example.body }),
}
const keyInAddress = (message: Message, secrets: readonly string[]): Proof => withSecrets(secrets, (secret) => typeof message.query.key === 'string' && isSame(message.query.key, secret), 'wrong_key')
/** What stands in the envelope of SOAP. */
const notificationsIn = (body: Json | null): Json => (body === null ? null : (valueIn(body, ['Envelope', 'Body', 'notifications']) ?? null))

const LIFECYCLE = ['subscriptionRemoved', 'missed', 'reauthorizationRequired']
/** Microsoft Graph sends the secret in each entry, as `clientState`. It never goes further than here. */
const graph: Form<SignOf<'graph'>> = {
  secret: 'here',
  prove(_, __, secrets, ___, body) {
    const told = entriesOfGraph(body)
    return withSecrets(secrets, (secret) => told.length > 0 && told.every((entry) => isSame(textAt(entry, 'clientState') ?? '', secret)), 'wrong_key')
  },
  eventsIn: (body) =>
    entriesOfGraph(body).map((entry): FoundEvent => {
      const { clientState: _, ...rest } = asObject(entry) ?? {}
      const kind = /(?<![A-Za-z])([A-Za-z]+)$/.exec(textAt(entry, 'resourceData', '@odata.type') ?? '')?.[1]
      const change = textAt(entry, 'changeType')
      const about = textAt(entry, 'lifecycleEvent')
      const names = about ? [about] : [kind && change ? `${kind[0]!.toLowerCase()}${kind.slice(1)}.${change}` : null, change].filter((name) => name !== null)
      return { names, id: textAt(entry, 'id'), at: null, body: rest, ...(about !== null && LIFECYCLE.includes(about) && { isHello: true }) }
    }),
  example(_, secret, example) {
    const read = jsonOf(example.body)
    if (read === null) return { headers: json(example), query: {}, body: example.body }
    const all = entriesOfGraph(read)
    const value = (all.length > 0 ? all : [read]).map((entry) => ({ id: example.id, ...(asObject(entry) ?? {}), clientState: secret }))
    return { headers: json(example), query: {}, body: JSON.stringify({ value }) }
  },
}
const entriesOfGraph = (body: Json | null): Json[] => {
  const value = body === null ? undefined : valueIn(body, ['value'])
  return Array.isArray(value) ? value : []
}

/** What a system signs that has a form of its own: `{headers.x-time}.{body}`. */
type Piece = { text: string } | { header: string } | { body: true }
export function signedPieces(signs: string): Piece[] | null {
  const pieces: Piece[] = []
  for (const part of signs.split(/(\{[^{}]*\})/)) {
    if (part === '') continue
    const inside = /^\{(.*)\}$/.exec(part)?.[1]
    if (inside === undefined) {
      if (/[{}]/.test(part)) return null
      pieces.push({ text: part })
      continue
    }
    const place: Place | null = readPlace(inside)
    if (place?.of === 'headers') pieces.push({ header: place.name })
    else if (inside === 'body') pieces.push({ body: true })
    else return null
  }
  return pieces.filter((piece) => 'body' in piece).length === 1 ? pieces : null
}

const byHand: Form<SignOf<'hmac'>> = {
  secret: 'here',
  prove(sign, message, secrets, now, body) {
    const wanted = partsOf(sign, (name) => message.headerOf(name), message.bytes)
    const said = message.headerOf(sign.header)
    const before = sign.before ?? ''
    const given = said === null || !said.startsWith(before) ? null : sign.encoding === 'base64' ? Buffer.from(said.slice(before.length), 'base64') : hexBehind(before, said)
    const proof = withSecrets(secrets, (secret) => wanted !== null && given !== null && isSameBytes(given, hmac(sign.hash ?? 'sha256', secret, ...wanted)))
    if (sign.time === undefined) return proof
    const place = readPlace(sign.time)
    const at = place?.of === 'headers' ? message.headerOf(place.name) : place?.of === 'body' && body !== null ? valueIn(body, place.way) : null
    return inTime(proof, timeOf(at ?? null), now)
  },
  eventsIn: (body) => one([], null, null, body),
  example(sign, secret, example, now) {
    const time = sign.time === undefined ? null : readPlace(sign.time)
    const headers: Record<string, string> = json(example)
    // the other headers that are signed have to be there too: the id of the event is as good as any
    for (const piece of signedPieces(sign.signs ?? '{body}') ?? []) if ('header' in piece) headers[piece.header] ??= example.id
    if (time?.of === 'headers') headers[time.name] = seconds(now)
    const digits = hmac(sign.hash ?? 'sha256', secret, ...partsOf(sign, (name) => headers[name] ?? null, Buffer.from(example.body))!)
    return { headers: { ...headers, [sign.header]: `${sign.before ?? ''}${digits.toString(sign.encoding ?? 'hex')}` }, query: {}, body: example.body }
  },
}
function partsOf(sign: SignOf<'hmac'>, headerOf: (name: string) => string | null, bytes: Uint8Array): Array<string | Uint8Array> | null {
  const parts = (signedPieces(sign.signs ?? '{body}') ?? []).map((piece) => ('text' in piece ? piece.text : 'header' in piece ? headerOf(piece.header) : bytes))
  return parts.some((part) => part === null) ? null : (parts as Array<string | Uint8Array>)
}
/** Seconds, thousandths of a second, or a date as a text: systems write all three. */
export function timeOf(value: Json): number | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  const at = /^\d{1,11}(?:\.\d+)?$/.test(text) ? Number(text) * 1000 : /^\d{12,14}$/.test(text) ? Number(text) : /^\d{4}-\d\d-\d\d[T ]/.test(text) ? Date.parse(text) : Number.NaN
  return Number.isNaN(at) ? null : at
}

const header: Form<SignOf<'header'>> = {
  secret: 'here',
  prove: (sign, message, secrets) => withSecrets(secrets, (secret) => isSame(message.headerOf(sign.header) ?? '', `${sign.before ?? ''}${secret}`), 'wrong_key'),
  eventsIn: (body) => one([], null, null, body),
  example: (sign, secret, example) => ({ headers: { ...json(example), [sign.header]: `${sign.before ?? ''}${secret}` }, query: {}, body: example.body }),
}

const basic: Form<SignOf<'basic'>> = {
  secret: 'here',
  prove(sign, message, secrets) {
    const given = /^basic +([A-Za-z0-9+/=]+)$/i.exec(message.headerOf('authorization') ?? '')?.[1]
    const said = given === undefined ? '' : Buffer.from(given, 'base64').toString('utf8')
    return withSecrets(secrets, (secret) => isSame(said, `${sign.user}:${secret}`), 'wrong_key')
  },
  eventsIn: (body) => one([], null, null, body),
  example: (sign, secret, example) => ({ headers: { ...json(example), authorization: `Basic ${Buffer.from(`${sign.user}:${secret}`).toString('base64')}` }, query: {}, body: example.body }),
}

function certificateProof(message: Message, rule: { certificates: readonly string[]; names?: readonly string[] | undefined }, now: Date): Proof {
  const problem = certificateProblem(message.certificate, rule, now)
  return problem === null ? RIGHT(null) : wrong(problem)
}
const certificate: Form<SignOf<'certificate'>> = {
  secret: 'none',
  prove: (sign, message, _, now) => certificateProof(message, sign, now),
  eventsIn: (body) => one([], null, null, body),
}

const FORMS: { [F in SignForm]: Form<SignOf<F>> } = { standard, github, gitlab, stripe, shopify, slack, jira, salesforce, graph, hmac: byHand, header, basic, certificate }
/** One that only a newer version of the Runtime knows. Nobody here can say who sends, so the sender comes again, when that version is back. */
const ofLater: Form = {
  secret: 'there',
  prove: () => {
    throw new SecretUnreadable('away', 'Only a newer version of the Runtime knows how the messages to this address show who sends them.')
  },
  eventsIn: (body) => one([], null, null, body),
}
const formOf = (sign: Sign): Form => ((FORMS as Partial<typeof FORMS>)[sign.form] as unknown as Form | undefined) ?? ofLater

/** Whether it has a secret at all, and who makes it. */
export const secretOfForm = (sign: Sign): 'here' | 'there' | 'none' => (sign.form === 'salesforce' && sign.certificate ? 'none' : formOf(sign).secret)
/** Whether a certificate shows who it is: then the proxy has to hand it on. */
/** What the certificate of the sender is held against. Null: it shows none. */
export const certificateRule = (sign: Sign) => (sign.form === 'certificate' ? sign : sign.form === 'salesforce' ? (sign.certificate ?? null) : null)
export const needsCertificate = (sign: Sign): boolean => sign.form === 'certificate' || (sign.form === 'salesforce' && sign.certificate !== undefined)
/** Whether what shows who it is comes as it is, in the message: then nothing of a message that was not proven is kept, for it may hold the right one. */
export const isBareSecret = (sign: Sign): boolean => ['header', 'basic', 'graph', 'salesforce', 'gitlab'].includes(sign.form)

/** `body`: null when it could not be read. Only the forms that name their secret in it look at it before the proof. */
export const proofOf = (sign: Sign, message: Message, secrets: readonly string[], now: Date, body: Json | null): Proof => formOf(sign).prove(sign, message, secrets, now, body)

/** The events of a message that was proven, with a place of the area for the name or the id where it names one. */
export function eventsIn(sign: Sign, body: Json, message: Message, own: { event?: string | undefined; id?: string | undefined } = {}): FoundEvent[] {
  return formOf(sign).eventsIn(body, message).map((event) => {
    const name = own.event === undefined ? null : textOf(valueAt(readPlace(own.event), event, message))
    const id = own.id === undefined ? event.id : textOf(valueAt(readPlace(own.id), event, message))
    return { ...event, names: own.event === undefined ? event.names : name === null ? [] : [name], id }
  })
}
const textOf = (value: Json | undefined): string | null => (typeof value === 'string' && value.trim() !== '' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : null)

/** What stands at a place of one event. Undefined: nothing. */
export function valueAt(place: Place | null, event: FoundEvent, message: Pick<Message, 'headerOf'>): Json | undefined {
  switch (place?.of) {
    case 'body': return valueIn(event.body, place.way)
    case 'headers': return message.headerOf(place.name) ?? undefined
    case 'event': return event.names[0]
    case 'id': return event.id ?? undefined
    case 'at': return event.at?.toISOString()
    default: return undefined
  }
}

/** `issues` takes every `issues.opened` too, and `customer.*` all that begins so. */
export const isTaken = (take: readonly string[] | undefined, names: readonly string[]): boolean =>
  take === undefined || take.some((wanted) => (wanted.endsWith('*') ? names.some((name) => name.startsWith(wanted.slice(0, -1))) : names.includes(wanted)))

export function exampleOf(sign: Sign, secret: string, example: Example, now: Date): SentExample | null {
  return formOf(sign).example?.(sign, secret, example, now) ?? null
}

/** What Microsoft Graph asks an address before it sends anything: it wants its own words back, as a text. */
export function questionOf(sign: Sign, query: Readonly<Record<string, string>>): string | null {
  const { validationToken } = query
  return sign.form === 'graph' && typeof validationToken === 'string' && validationToken.length <= 4_000 ? validationToken : null
}
/** What Slack wants back when it asks whether somebody is there. */
export const challengeIn = (sign: Sign, body: Json): string | null => (sign.form === 'slack' && textAt(body, 'type') === 'url_verification' ? textAt(body, 'challenge') : null)

const LONGEST_SECRET = 1_000
const HEX = /^[0-9a-f]+$/i
/** Why a secret cannot be one of this address. Null: it can. */
export function wrongSecret(value: string, sign: Sign): 'too_short' | 'too_long' | null {
  if (value.length > LONGEST_SECRET) return 'too_long'
  const bytes = value.startsWith('whsec_') && (sign.form === 'standard' || sign.form === 'gitlab') ? Buffer.from(value.slice('whsec_'.length), 'base64').byteLength : Buffer.byteLength(value, 'utf8')
  return bytes < LEAST_SECRET_BYTES || (HEX.test(value) && new Set(value).size < 6) ? 'too_short' : null
}
