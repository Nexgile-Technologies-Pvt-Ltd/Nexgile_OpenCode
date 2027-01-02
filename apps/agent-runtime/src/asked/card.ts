/**
 * The card of one of our agents, made from its active release (OPN-4). Everybody who knows its address can read the short one, so it says no more
 * than what a caller needs to ask: the words of the package, and the names of the fields. Whoever may ask gets the longer one.
 */
import { createECDH, createHash, createPrivateKey, hkdfSync, type KeyObject, sign } from 'node:crypto'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { firstWords, testSentence } from '@nexgile/agent-runtime/for-tests'
import type { RuntimeKeys } from '@nexgile/agent-runtime/record'
import { CARD_PATH, signedTexts } from '@nexgile/agent-spec/a2a'
import { NUMBER_EXAMPLES, NUMBER_WORDS } from '@nexgile/agent-spec/checked-numbers'
import { languageOf } from '@nexgile/agent-spec/judges'
import { type AgentPackage, type DataSchema, jsonSchemaOf, listsInside, type ObjectData, type Step, type Workflow } from '@nexgile/agent-spec/schema'
import { VERSION } from './protocol.ts'

/** Names what the longer card says beside the protocol: the fields of the input and of the result as JSON Schema, and the languages of the package. */
export const FORM_EXTENSION = 'urn:nexgile:a2a:form:1'

/** What somebody can be asked for here: a workflow that programs or people start, or an agent with which people talk. */
export type Offered =
  | { kind: 'workflow'; pkg: AgentPackage; id: string }
  | { kind: 'agent'; pkg: AgentPackage; id: string }

/** Who can ask for it: a program for itself, and one in the name of a person. */
export function openToOf({ kind, pkg, id }: Offered): { programs: boolean; people: boolean } {
  const has = (start: 'api' | 'manual'): boolean => kind === 'workflow' && pkg.workflows[id]!.triggers.some((trigger) => trigger.kind === start)
  return { programs: has('api'), people: kind === 'agent' || has('manual') }
}

/** How callers sign in, beside an access key. */
export interface CardSignIns {
  /** Where a program of the company gets its token, and with which scopes. */
  program: { tokenUrl: string; scopes: readonly string[] } | null
  /** Where the sign-in service describes itself, for a token in the name of a person. */
  person: string | null
}

export interface CardPlace {
  /** `https://agents.acme.test/a2a/finance/refund` */
  url: string
  area: string
  signIns: CardSignIns
  /** A key that somebody made for one example speaks for them, so with it a program reaches also what only people start (TLK-3). */
  hasKeysOfPeople: boolean
  canCallBack: boolean
  /** The same agent often stands in an area for real work too, and the list of another program shows both. */
  isForTests: boolean
}

type FieldWords = { name: string; is: string; needed: boolean; description: string | null }

const KIND_WORDS: Partial<Record<string, string>> = { decimal: 'an exact amount as text, such as "120.00"', date: 'a day such as 2027-01-15', 'date-time': 'a time such as 2027-01-15T10:00:00Z', time: 'a time of day such as 14:30', email: 'an email address', uri: 'an address', file: 'a file', sql: 'SQL', openapi: 'an OpenAPI document', ...NUMBER_WORDS }
function kindWords(schema: DataSchema): string {
  switch (schema.type) {
    case 'string': return (schema.format && KIND_WORDS[schema.format]) ?? (schema.enum ? `one of ${schema.enum.slice(0, 20).join(', ')}` : 'text')
    case 'integer': return 'a whole number'
    case 'boolean': return 'true or false'
    case 'array': return `a list, each ${kindWords(schema.items)}`
    case 'object': return `an object with ${Object.keys(schema.properties).join(', ')}`
  }
}
export const fieldsOf = (input: ObjectData): FieldWords[] =>
  Object.entries(input.properties).map(([name, schema]) => ({ name, is: kindWords(schema), needed: input.required?.includes(name) ?? false, description: schema.description ?? null }))

/** A value that nobody takes for a true one. */
function sampleOf(schema: DataSchema, name: string): Json {
  switch (schema.type) {
    case 'string': {
      if (schema.enum) return schema.enum[0]!
      switch (schema.format) {
        case 'decimal': return schema.minimum ?? '120.00'
        case 'date': return '2027-01-15'
        case 'date-time': return '2027-01-15T10:00:00Z'
        case 'time': return '14:30'
        case 'email': return 'name@example.com'
        case 'uri': return 'https://example.com'
        case 'iban': case 'bic': case 'routing-number': case 'vat-id': case 'gtin': return NUMBER_EXAMPLES[schema.format]
        default: return `<${name}>`
      }
    }
    case 'integer': return schema.enum?.[0] ?? schema.minimum ?? 1
    case 'boolean': return true
    case 'array': return [sampleOf(schema.items, name)]
    case 'object': return sampleInput(schema)
  }
}
const isFile = (schema: DataSchema): boolean => (schema.type === 'string' && schema.format === 'file') || (schema.type === 'array' && isFile(schema.items))
/** An input as it could come: only what has to be there, and never a file, which goes beside it. */
export const sampleInput = (input: ObjectData): JsonObject =>
  Object.fromEntries(Object.entries(input.properties).filter(([name, schema]) => (input.required?.includes(name) ?? false) && !isFile(schema)).map(([name, schema]) => [name, sampleOf(schema, name)]))

/** The fields for the files that come beside the data, as over REST: `photo`, and `sender.letter` in a group. None for one inside of a list of groups: nobody could say of which. */
export const fileFieldsOf = ({ properties }: ObjectData): Array<{ field: string; types: readonly string[] }> =>
  Object.entries(properties).flatMap(([name, schema]) => (isFile(schema) ? [{ field: name, types: fileTypes(schema) }] : schema.type === 'object' ? fileFieldsOf(schema).map(({ field, types }) => ({ field: `${name}.${field}`, types })) : []))

/** The only field that a text alone can be meant for: the one that has to be there, or the only one there is. Files go beside it. */
export function fieldForText(input: ObjectData): string | null {
  const isPlain = ([, schema]: [string, DataSchema]) => schema.type === 'string' && !schema.enum && (schema.format === undefined || schema.format === 'sql' || schema.format === 'openapi')
  const all = Object.entries(input.properties).filter(([, schema]) => !isFile(schema))
  const needed = all.filter(([name]) => input.required?.includes(name))
  const one = needed.length === 1 ? needed[0]! : needed.length === 0 && all.length === 1 ? all[0]! : null
  return one && isPlain(one) ? one[0] : null
}

/** The card without its signature. `isLong`: for whoever may ask. */
export function cardOf({ url, area, signIns, hasKeysOfPeople, canCallBack, isForTests }: CardPlace, offered: Offered, { isLong }: { isLong: boolean }): JsonObject {
  const { pkg, id } = offered
  const isAgent = offered.kind === 'agent'
  const { title, description } = isAgent ? pkg.agents[id]! : pkg.workflows[id]!
  const name = firstWords(isForTests, title)
  const words = [...testSentence(isForTests, 'en', 'agent'), description ?? pkg.manifest.description].join(' ')
  const modes = isAgent ? ['text/plain'] : inputModes(pkg.workflows[id]!.input)
  const examples = isAgent ? (pkg.agents[id]!.chat?.examples ?? []) : [JSON.stringify(sampleInput(pkg.workflows[id]!.input))]
  const schemes: JsonObject = {}
  // each way names something: a list that is empty is signed in one way by the document and in another one by the kits
  const requirements: JsonObject[] = []
  const openTo = openToOf(offered)
  if (openTo.programs || (openTo.people && hasKeysOfPeople)) {
    schemes.key = { httpAuthSecurityScheme: { scheme: 'Bearer', description: 'An access key that an administrator of this Runtime has made for you.' } }
    requirements.push({ schemes: { key: { list: ['ask'] } } })
  }
  if (signIns.program && openTo.programs) {
    const { tokenUrl, scopes } = signIns.program
    schemes.program = { oauth2SecurityScheme: { description: 'A program that the sign-in service of the company knows.', flows: { clientCredentials: { tokenUrl, scopes: Object.fromEntries(scopes.map((scope) => [scope, 'Ask the agents of this Runtime'])) } } } }
    requirements.push({ schemes: { program: { list: [...scopes] } } })
  }
  if (signIns.person !== null && openTo.people) {
    schemes.person = { openIdConnectSecurityScheme: { openIdConnectUrl: signIns.person, description: 'In the name of a person: a token of the sign-in service that was made for this person.' } }
    requirements.push({ schemes: { person: { list: signIns.program ? [...signIns.program.scopes] : ['openid'] } } })
  }
  return {
    name,
    description: isAgent ? words : `${words} ${inputWords(pkg.workflows[id]!.input, isLong)}`,
    supportedInterfaces: [{ url, protocolBinding: 'JSONRPC', protocolVersion: VERSION }, { url, protocolBinding: 'HTTP+JSON', protocolVersion: VERSION }],
    version: pkg.manifest.version,
    capabilities: {
      streaming: true, pushNotifications: canCallBack, extendedAgentCard: true,
      ...(isLong && { extensions: [{ uri: FORM_EXTENSION, description: 'The fields as JSON Schema.', params: formOf(offered) }] }),
    },
    securitySchemes: schemes,
    securityRequirements: requirements,
    defaultInputModes: modes,
    defaultOutputModes: isAgent ? ['text/plain'] : outputModes(pkg.workflows[id]!),
    skills: [{ id, name, description: words, tags: [...new Set([area, pkg.manifest.name])], ...(examples.length > 0 && { examples }) }],
  }
}

const inputModes = (input: ObjectData): string[] => ['application/json', ...(fieldForText(input) === null ? [] : ['text/plain']), ...new Set(fileFieldsOf(input).flatMap(({ types }) => types))]

const saysHow = (step: Step): boolean => (step.kind === 'end' && step.message !== undefined) || listsInside(step).some(({ steps }) => steps.some(saysHow))
/** Data where the workflow gives some, and a text where it ends with a sentence, gives one thing alone, or nothing. */
function outputModes({ output = {}, steps }: Workflow): string[] {
  const gives = Object.keys(output).length
  return [...(gives > 0 ? ['application/json'] : []), ...(gives <= 1 || steps.some(saysHow) ? ['text/plain'] : [])]
}
const fileTypes = (schema: DataSchema): readonly string[] => (schema.type === 'array' ? fileTypes(schema.items) : (schema.type === 'string' && schema.types) || ['application/octet-stream'])

function inputWords(input: ObjectData, isLong: boolean): string {
  const fields = fieldsOf(input)
  if (fields.length === 0) return 'It needs no fields: send {} as data.'
  const [needed, others] = [fields.filter((one) => one.needed), fields.filter((one) => !one.needed)]
  const say = ({ name, is, description }: FieldWords) => (isLong && description !== null ? `${name} (${is}: ${description})` : `${name} (${is})`)
  return [`Send one part "data" with ${needed.length > 0 ? needed.map(say).join(', ') : 'no field that has to be there'}.`, others.length > 0 ? `Can be there too: ${others.map(say).join(', ')}.` : ''].filter(Boolean).join(' ')
}

function formOf({ kind, pkg, id }: Offered): JsonObject {
  const all = kind === 'agent' ? [pkg.agents[id]!.title, pkg.agents[id]!.description ?? '', ...(pkg.agents[id]!.chat?.examples ?? [])] : [pkg.workflows[id]!.title, pkg.workflows[id]!.description ?? '', ...fieldsOf(pkg.workflows[id]!.input).map(({ description }) => description ?? '')]
  const language = languageOf([...all, pkg.manifest.description].join('. '))
  return { ...(language !== null && { languages: [language] }), ...(kind === 'workflow' && { input: jsonSchemaOf(pkg.workflows[id]!.input), ...(pkg.workflows[id]!.output && { result: Object.keys(pkg.workflows[id]!.output!) }) }) }
}

// ── the signature ─────────────────────────────────────────────────────────

/** The order of the curve P-256: a private key is a number below it. */
const ORDER = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')

export interface CardKey {
  id: string
  /** What everybody may know. */
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string; kid: string; alg: 'ES256'; use: 'sig' }
  privateKey: KeyObject
}

/** A key of its own from a key of the installation, so that a signature says nothing about the one that encrypts, and every copy of the program has the same. */
function cardKeyOf(key: Uint8Array): CardKey {
  // sixteen bytes more than the number has, so that none is more likely than another
  const drawn = Buffer.from(hkdfSync('sha256', key, new Uint8Array(0), 'cards of agents: sign', 48))
  const number = (BigInt(`0x${drawn.toString('hex')}`) % (ORDER - 1n)) + 1n
  const d = Buffer.from(number.toString(16).padStart(64, '0'), 'hex')
  const curve = createECDH('prime256v1')
  curve.setPrivateKey(d)
  const point = curve.getPublicKey()
  const [x, y] = [point.subarray(1, 33).toString('base64url'), point.subarray(33).toString('base64url')]
  // RFC 7638
  const id = createHash('sha256').update(JSON.stringify({ crv: 'P-256', kty: 'EC', x, y })).digest('base64url')
  return { id, jwk: { kty: 'EC', crv: 'P-256', x, y, kid: id, alg: 'ES256', use: 'sig' }, privateKey: createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x, y, d: d.toString('base64url') }, format: 'jwk' }) }
}

export interface SignedCard {
  card: JsonObject
  /** The same for the same card and the same key, in every copy of the program. */
  etag: string
}

export class CardSigner {
  private readonly keys = new Map<string, CardKey>()
  private readonly signed = new Map<string, SignedCard>()

  constructor(private readonly runtime: RuntimeKeys) {}

  private keyOf(name: string): CardKey {
    let key = this.keys.get(name)
    if (!key) this.keys.set(name, (key = cardKeyOf(this.runtime.keys.get(name)!)))
    return key
  }

  /** Those of now and of before, so that a card that somebody has kept can still be checked. */
  publicKeys(): JsonObject {
    return { keys: [...this.runtime.keys.keys()].map((name) => ({ ...this.keyOf(name).jwk })) }
  }

  sign(card: JsonObject, keysAt: string): SignedCard {
    const { id, privateKey } = this.keyOf(this.runtime.current)
    // the kits of the protocol differ in what a signature covers. Whoever checks the card looks for one that fits, so there is one for each of them
    const texts = signedTexts(card)
    const etag = `W/"${createHash('sha256').update(`${id} ${texts[0]}`).digest('hex').slice(0, 32)}"`
    const known = this.signed.get(etag)
    if (known) return known
    const head = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JOSE', kid: id, jku: keysAt })).toString('base64url')
    const signatures = texts.map((text) => ({
      protected: head, signature: sign('sha256', Buffer.from(`${head}.${Buffer.from(text).toString('base64url')}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url'),
    }))
    const made: SignedCard = { card: { ...card, signatures }, etag }
    // a card changes with a release: those of before are not asked for again
    if (this.signed.size >= 1_000) this.signed.clear()
    this.signed.set(etag, made)
    return made
  }
}

export { CARD_PATH }
