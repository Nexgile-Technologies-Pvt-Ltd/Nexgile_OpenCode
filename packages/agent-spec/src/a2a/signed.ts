/**
 * What a signature of a card covers (A2A 1.0, section 8.4): the card without its signatures, as one text (RFC 8785).
 *
 * The document leaves out each field that has its usual value and is not required. The kits of the protocol leave out everything that is empty,
 * required or not, and differ from it in more points. A signature counts when it fits one of these texts: each of them holds everything that is
 * read of the card (`readOf`), but for names with nothing beside them, such as which of its ways to sign in the agent wants. Tried with cards
 * that the kits signed: `connectors/a2a/__tests__/signature.test.ts` of the Runtime.
 */
import { canonical, isObject, type JsonObject } from '../mcp/canonical.ts'
import type { Json } from '../schema/values.ts'

/** Of each part of a card: the fields that stay although they have their usual value, and the parts inside it. `[]`: a list of them. `{}`: by name. */
interface Shape {
  stays: string
  parts?: Record<string, string>
}
const SHAPES: Record<string, Shape> = {
  Card: {
    stays: 'name description supportedInterfaces version capabilities defaultInputModes defaultOutputModes skills documentationUrl iconUrl',
    parts: { supportedInterfaces: 'Interface[]', provider: 'Provider', capabilities: 'Capabilities', securitySchemes: 'Scheme{}', securityRequirements: 'Requirement[]', skills: 'Skill[]' },
  },
  Interface: { stays: 'url protocolBinding protocolVersion' },
  Provider: { stays: 'url organization' },
  Capabilities: { stays: 'streaming pushNotifications extendedAgentCard', parts: { extensions: 'Extension[]' } },
  Extension: { stays: '' },
  Skill: { stays: 'id name description tags', parts: { securityRequirements: 'Requirement[]' } },
  Requirement: { stays: '', parts: { schemes: 'Names{}' } },
  Names: { stays: '' },
  Scheme: {
    stays: '',
    parts: { apiKeySecurityScheme: 'Key', httpAuthSecurityScheme: 'Http', oauth2SecurityScheme: 'Oauth', openIdConnectSecurityScheme: 'OpenId', mtlsSecurityScheme: 'Names' },
  },
  Key: { stays: 'location name' },
  Http: { stays: 'scheme' },
  Oauth: { stays: 'flows', parts: { flows: 'Flows' } },
  OpenId: { stays: 'openIdConnectUrl' },
  Flows: { stays: '', parts: { authorizationCode: 'CodeFlow', clientCredentials: 'ProgramFlow', deviceCode: 'DeviceFlow', implicit: 'Names', password: 'Names' } },
  CodeFlow: { stays: 'authorizationUrl tokenUrl scopes' },
  ProgramFlow: { stays: 'tokenUrl scopes' },
  DeviceFlow: { stays: 'deviceAuthorizationUrl tokenUrl scopes' },
}

const isUsual = (value: Json, isMap: boolean): boolean =>
  value === null || value === '' || value === false || value === 0 || (Array.isArray(value) && value.length === 0) || (isMap && isObject(value) && Object.keys(value).length === 0)

function withoutUsual(name: string, value: JsonObject): JsonObject {
  const { stays, parts = {} } = SHAPES[name]!
  const kept = stays.split(' ')
  return Object.fromEntries(
    Object.entries(value).flatMap(([field, given]): Array<[string, Json]> => {
      const part = Object.hasOwn(parts, field) ? /^(\w+)(\[\]|\{\})?$/.exec(parts[field]!)! : null
      const inside = (one: Json): Json => (part && isObject(one) ? withoutUsual(part[1]!, one) : one)
      const own = part?.[2] === '[]' && Array.isArray(given) ? given.map(inside) : part?.[2] === '{}' && isObject(given) ? Object.fromEntries(Object.entries(given).map(([key, one]) => [key, inside(one)])) : inside(given)
      return isUsual(own, part?.[2] === '{}' || field === 'scopes') && !kept.includes(field) ? [] : [[field, own]]
    }),
  )
}

function withoutEmpty(value: Json): Json | undefined {
  if (Array.isArray(value)) {
    const kept = value.map(withoutEmpty).filter((one): one is Json => one !== undefined)
    return kept.length > 0 ? kept : undefined
  }
  if (isObject(value)) {
    const kept = Object.entries(value).flatMap(([name, one]): Array<[string, Json]> => {
      const own = withoutEmpty(one)
      return own === undefined ? [] : [[name, own]]
    })
    return kept.length > 0 ? Object.fromEntries(kept) : undefined
  }
  return value === '' || value === null ? undefined : value
}

const OLDER = { card: 'url preferredTransport protocolVersion additionalInterfaces supportsAuthenticatedExtendedCard security', capabilities: 'stateTransitionHistory', skill: 'security' }
const without = (value: JsonObject, names: string): JsonObject => Object.fromEntries(Object.entries(value).filter(([name]) => !names.split(' ').includes(name)))
/** The card with each of its ways to sign in as `own` makes it. Null: it is left out. */
function schemesOf(card: JsonObject, own: (scheme: JsonObject) => JsonObject | null): JsonObject {
  if (!isObject(card.securitySchemes)) return card
  const kept = Object.entries(card.securitySchemes).flatMap(([name, scheme]): Array<[string, Json]> => {
    const now = isObject(scheme) ? own(scheme) : scheme
    return now === null ? [] : [[name, now]]
  })
  return { ...card, securitySchemes: Object.fromEntries(kept) }
}
const inCase = (value: Json | undefined): { name: string; value: JsonObject } | null => (isObject(value) && typeof value.$case === 'string' && isObject(value.value) ? { name: value.$case, value: value.value } : null)
function caseNamed(value: Json): JsonObject {
  const { name, value: said } = inCase(value)!
  const flow = isObject(said.flows) ? inCase(said.flows.flow) : null
  return { [name]: flow ? { ...said, flows: { [flow.name]: flow.value } } : said }
}

/**
 * What is read of a card: without what a kit writes into it beside or after signing it, because nobody has signed that.
 *
 * - Fields that only version 0.3 has, in a card of version 1.0. The kit for Python writes them there for apps that know nothing newer.
 * - Ways to sign in as the kit for JavaScript 1.3 writes them: `{ scheme: { $case: 'apiKeySecurityScheme', value: {…} } }`, which no document
 *   knows, and which it leaves out of what it signs. In a card without a signature they are read as what they mean.
 */
export function readOf(card: JsonObject): JsonObject {
  const isSigned = Array.isArray(card.signatures) && card.signatures.length > 0
  const ways = schemesOf(card, (scheme) => inCase(scheme.scheme) === null ? scheme : isSigned ? null : caseNamed(scheme.scheme!))
  if (!Array.isArray(card.supportedInterfaces) || card.supportedInterfaces.length === 0) return ways
  const own = schemesOf(without(ways, OLDER.card), (scheme) => {
    const now = Object.entries(scheme).filter(([name]) => Object.hasOwn(SHAPES.Scheme!.parts!, name))
    return now.length > 0 ? Object.fromEntries(now) : scheme
  })
  if (isObject(own.capabilities)) {
    own.capabilities = without(own.capabilities, OLDER.capabilities)
    // that an extension is not required is so when nothing says it
    if (Array.isArray(own.capabilities.extensions)) own.capabilities.extensions = own.capabilities.extensions.map((one) => (isObject(one) && one.required === false ? without(one, 'required') : one))
  }
  if (Array.isArray(own.skills)) own.skills = own.skills.map((skill) => (isObject(skill) ? without(skill, OLDER.skill) : skill))
  return own
}

const FIELD_OF_TYPE: Readonly<Record<string, string>> = { apiKey: 'in', http: 'scheme', oauth2: 'flows', openIdConnect: 'openIdConnectUrl' }
/** What a kit of version 0.3 leaves out of a card of that version: each field that says what holds without it, or what another field says already. */
function withoutSaidTwice(card: JsonObject): JsonObject {
  const own = schemesOf(card, (scheme) => {
    const { type, ...rest } = scheme
    const field = Object.values(FIELD_OF_TYPE).find((name) => Object.hasOwn(rest, name))
    return typeof type === 'string' && (type === 'mutualTLS' ? field === undefined : FIELD_OF_TYPE[type] === field) ? rest : scheme
  })
  return without(own, `${own.protocolVersion === '0.3.0' ? 'protocolVersion' : ''} ${own.preferredTransport === 'JSONRPC' ? 'preferredTransport' : ''}`)
}

/** The kits for Python wrote each letter beyond ASCII with its number, until version 1.3 at least. */
const inAscii = (text: string): string => text.replace(/[\u007f-\uffff]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** The texts of which a signature may cover one, the one of the document first. */
export function signedTexts(card: JsonObject): string[] {
  const whole = without(card, 'signatures')
  const now = without(readOf(card), 'signatures')
  const texts = [whole, now].flatMap((one) => [canonical(withoutUsual('Card', one)), canonical(withoutEmpty(one) ?? {})])
  if (!Array.isArray(card.supportedInterfaces)) texts.push(canonical(withoutEmpty(withoutSaidTwice(now)) ?? {}))
  return [...new Set([...texts, ...texts.map(inAscii)])]
}
