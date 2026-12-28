/**
 * The card in which an agent of another platform says what it is, what it can do and where it takes work (A2A, versions 1.0 and 0.3).
 * docs/agents/other-agents.md
 *
 * What a card says is the word of somebody else. Nothing in it is believed: a person reads it, and says of each skill whether it only reads.
 */
import { canonical, digestOf, isObject, type JsonObject } from '../mcp/canonical.ts'
import { bytesOf } from '../release/bytes.ts'
import { readOf } from './signed.ts'
import type { Json } from '../schema/values.ts'

export const CARD_PATH = '/.well-known/agent-card.json'
export const A2A_VERSIONS = ['1.0', '0.3'] as const
export type A2aVersion = (typeof A2A_VERSIONS)[number]
/** The ways of the protocol that the Runtime speaks. A third one, gRPC, is no HTTP with JSON. */
export const A2A_BINDINGS = ['JSONRPC', 'HTTP+JSON'] as const
export type A2aBinding = (typeof A2A_BINDINGS)[number]

/** An address at which the agent takes work. */
export interface CardAddress {
  url: string
  /** As the card writes it. One that is not in `A2A_BINDINGS` is not spoken here. */
  binding: string
  version: string
  /** Goes along with each request when it is there. */
  tenant: string | null
}

export interface CardSkill {
  id: string
  name: string
  description: string
  tags: string[]
  examples: string[]
  /** Kinds of content, such as "text/plain". */
  takes: string[]
  gives: string[]
}

/** How the agent wants to know who asks. `other`: a way that the Runtime does not have. */
export type CardSignIn =
  | { way: 'none' }
  | { way: 'bearer' }
  | { way: 'basic' }
  | { way: 'header'; header: string }
  | { way: 'program'; tokenUrl: string; scopes: string[] }
  | { way: 'certificate' }
  | { way: 'other'; name: string }

export interface AgentCard {
  name: string
  description: string
  version: string
  provider: { name: string; url: string | null } | null
  documentation: string | null
  addresses: CardAddress[]
  canStream: boolean
  canCallBack: boolean
  /** Whoever signs in gets a longer card. */
  hasMore: boolean
  /** Extensions of the protocol without which the agent does no work. */
  needs: string[]
  signIns: CardSignIn[]
  skills: CardSkill[]
  signatures: Array<{ protected: string; signature: string }>
  /** As it came. */
  whole: JsonObject
}

/** More than a person can read before they agree to it. */
export const MAX_CARD_BYTES = 512 * 1024
const MOST_SKILLS = 1_000
const MOST_LEVELS = 40

const isDeeper = (value: Json, levels: number): boolean => typeof value === 'object' && value !== null && (levels === 0 || Object.values(value).some((item) => isDeeper(item, levels - 1)))
const textIn = (value: unknown): string => (typeof value === 'string' ? value : '')
const textsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])
const objectsIn = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : [])

/** The card, or why this is none that can be used, for a person. */
export function readCard(whole: unknown): { ok: true; card: AgentCard } | { ok: false; problem: string } {
  const no = (problem: string) => ({ ok: false as const, problem })
  if (!isObject(whole)) return no('This is no card of an agent: it is no JSON object.')
  if (isDeeper(whole, MOST_LEVELS)) return no(`The card has more than ${MOST_LEVELS} levels.`)
  if (bytesOf(canonical(whole)).length > MAX_CARD_BYTES) return no(`The card has more than ${MAX_CARD_BYTES / 1024} KB.`)
  const said = readOf(whole)
  const name = textIn(said.name)
  const addresses = addressesIn(said)
  if (name === '' || addresses.length === 0) return no(`This is no card of an agent: it has no ${name === '' ? 'name' : 'address at which the agent takes work'}.`)
  const capabilities = isObject(said.capabilities) ? said.capabilities : {}
  const [takes, gives] = [textsIn(said.defaultInputModes), textsIn(said.defaultOutputModes)]
  const skills = objectsIn(said.skills).flatMap((skill): CardSkill[] => {
    if (textIn(skill.id) === '') return []
    const [own, back] = [textsIn(skill.inputModes), textsIn(skill.outputModes)]
    return [{ id: textIn(skill.id), name: textIn(skill.name) || textIn(skill.id), description: textIn(skill.description), tags: textsIn(skill.tags), examples: textsIn(skill.examples), takes: own.length > 0 ? own : takes, gives: back.length > 0 ? back : gives }]
  })
  if (skills.length > MOST_SKILLS) return no(`The card names more than ${MOST_SKILLS} skills.`)
  const provider = isObject(said.provider) ? said.provider : null
  return {
    ok: true,
    card: {
      name, description: textIn(said.description), version: textIn(said.version),
      provider: provider && { name: textIn(provider.organization), url: textIn(provider.url) || null },
      documentation: textIn(said.documentationUrl) || null,
      addresses,
      canStream: capabilities.streaming === true, canCallBack: capabilities.pushNotifications === true,
      hasMore: capabilities.extendedAgentCard === true || said.supportsAuthenticatedExtendedCard === true,
      needs: objectsIn(capabilities.extensions).filter(({ required }) => required === true).map(({ uri }) => textIn(uri)),
      signIns: signInsOf(said),
      skills,
      signatures: objectsIn(said.signatures).map((one) => ({ protected: textIn(one.protected), signature: textIn(one.signature) })),
      whole,
    },
  }
}

/** The first one is the one that the agent likes best. Until version 0.3, one address stood for all, and the others beside it. */
function addressesIn(said: JsonObject): CardAddress[] {
  const now = objectsIn(said.supportedInterfaces).flatMap((one): CardAddress[] =>
    textIn(one.url) === '' ? [] : [{ url: textIn(one.url), binding: textIn(one.protocolBinding), version: shortVersion(textIn(one.protocolVersion)), tenant: textIn(one.tenant) || null }],
  )
  if (now.length > 0 || textIn(said.url) === '') return now
  const version = shortVersion(textIn(said.protocolVersion) || '0.3')
  const own: CardAddress = { url: textIn(said.url), binding: textIn(said.preferredTransport) || 'JSONRPC', version, tenant: null }
  const others = objectsIn(said.additionalInterfaces).flatMap((one): CardAddress[] => (textIn(one.url) === '' ? [] : [{ url: textIn(one.url), binding: textIn(one.transport), version, tenant: null }]))
  return [own, ...others.filter((one) => one.url !== own.url || one.binding !== own.binding)]
}
/** "1.0.1" speaks as "1.0" does: only the first two numbers say how. */
const shortVersion = (version: string): string => /^\d+\.\d+/.exec(version)?.[0] ?? version

/** The first address that the Runtime can speak with: the newer version before the older one, and else in the order of the card. */
export function addressToAsk({ addresses }: Pick<AgentCard, 'addresses'>): (CardAddress & { binding: A2aBinding; version: A2aVersion }) | null {
  for (const version of A2A_VERSIONS) {
    // the older version is only spoken over JSON-RPC: its other way has no fixed form
    const found = addresses.find((one) => one.version === version && (one.binding === 'JSONRPC' || (version === '1.0' && one.binding === 'HTTP+JSON')))
    if (found) return found as CardAddress & { binding: A2aBinding; version: A2aVersion }
  }
  return null
}

/** Each way that the card names, the first one that it would take first. No way at all: nobody has to sign in. */
function signInsOf(said: JsonObject): CardSignIn[] {
  const schemes = isObject(said.securitySchemes) ? said.securitySchemes : {}
  // one requirement can want several ways at once, and nobody can say that with one sign-in. The names of all of them are shown
  const wanted = objectsIn(said.securityRequirements ?? said.security).flatMap((one) => Object.keys(isObject(one.schemes) ? one.schemes : one))
  const names = [...new Set(wanted.length > 0 ? wanted : Object.keys(schemes))]
  if (names.length === 0) return [{ way: 'none' }]
  return names.map((name) => signInOf(name, isObject(schemes[name]) ? schemes[name] : {}))
}

function signInOf(name: string, scheme: JsonObject): CardSignIn {
  const now = (field: string): JsonObject | null => (isObject(scheme[field]) ? scheme[field] : null)
  const key = now('apiKeySecurityScheme') ?? (scheme.type === 'apiKey' ? { ...scheme, location: scheme.in! } : null)
  if (key) return textIn(key.location) === 'header' && textIn(key.name) !== '' ? { way: 'header', header: textIn(key.name) } : { way: 'other', name }
  const http = now('httpAuthSecurityScheme') ?? (scheme.type === 'http' ? scheme : null)
  if (http) {
    const way = textIn(http.scheme).toLowerCase()
    return way === 'bearer' || way === 'basic' ? { way } : { way: 'other', name }
  }
  const oauth = now('oauth2SecurityScheme') ?? (scheme.type === 'oauth2' ? scheme : null)
  const program = isObject(oauth?.flows) && isObject(oauth.flows.clientCredentials) ? oauth.flows.clientCredentials : null
  if (program && textIn(program.tokenUrl) !== '') return { way: 'program', tokenUrl: textIn(program.tokenUrl), scopes: Object.keys(isObject(program.scopes) ? program.scopes : {}) }
  if (now('mtlsSecurityScheme') ?? (scheme.type === 'mutualTLS' ? scheme : null)) return { way: 'certificate' }
  return { way: 'other', name }
}

/** The name of a skill beside the tools of MCP servers, so that nobody takes one for the other. */
export const skillKey = (id: string): string => `skill:${id}`

/**
 * What a package pins of a skill: who the agent says it is, in which version, and what it says about this skill. Another skill that comes or goes
 * changes nothing for this one. Neither does another address, sign-in or way to talk: those belong to the area, whose settings say where a card
 * may lead, and the same package works with the agent for tests and with the real one. Null: the card has no such skill, or two different ones.
 */
export async function skillDigest(card: Pick<AgentCard, 'name' | 'description' | 'version' | 'provider' | 'needs' | 'skills'>, id: string): Promise<string | null> {
  const [skill, ...others] = card.skills.filter((one) => one.id === id).map((one) => canonical({ ...one }))
  if (skill === undefined || others.some((other) => other !== skill)) return null
  const { name, description, version, provider, needs } = card
  return digestOf({ agent: { name, description, version, provider, needs }, skill })
}
