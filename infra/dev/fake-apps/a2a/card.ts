/** The card of the made-up agent: what it can do, where it is reached, how one signs in, and its signature (BAS-3, #1982). */
import { createHash, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto'
import { isRecord } from '../core.ts'
import { canonicalCard, canonicalCardOfKits } from './protocol.ts'

export const FREIGHT_HOST = 'freight.partner.test'
/** Belongs to somebody else. A card can lead here, and whoever comes is written down. */
export const ELSEWHERE_HOST = 'freight.elsewhere.test'
/**
 * Where that other host is reached. All made-up hosts have one origin here, and an app compares origins, so this one takes the other
 * name of the machine: `localhost` for 127.0.0.1.
 */
export const elsewhereAt = (at: (host: string) => string): string => at(ELSEWHERE_HOST).replace(/^http:\/\/(127\.0\.0\.1|localhost)(?=[:/])/, (_, name: string) => `http://${name === 'localhost' ? '127.0.0.1' : 'localhost'}`)

export const CARD_PATH = '/.well-known/agent-card.json'
export const KEYS_PATH = '/.well-known/jwks.json'
export const KEY_HEADER = 'X-Freight-Key'

/** Made up: they open nothing but this agent. Two, so that one app can ask for a task of the other. */
export const FREIGHT_KEYS = { 'made-up-freight-key': 'nexgile', 'made-up-freight-key-2': 'somebody-else' } as const

export const SIGNATURES = ['right', 'none', 'wrong', 'unknown_key', 'elsewhere', 'as_kits'] as const
export const SIGN_INS = ['oauth', 'key', 'none'] as const
export const BINDINGS = ['JSONRPC', 'HTTP+JSON'] as const
export type Binding = (typeof BINDINGS)[number]

export interface CardSettings {
  version: string
  description: string
  protocols: readonly ('1.0' | '0.3')[]
  bindings: readonly Binding[]
  /** Another host than the one from which the card comes. */
  elsewhere: boolean
  signature: (typeof SIGNATURES)[number]
  sign_in: (typeof SIGN_INS)[number]
  streaming: boolean
  call_backs: boolean
  /** `missing`: the card says that there is a longer one, and there is none. */
  extended: boolean | 'missing'
  tenant: string | null
  /** The address of an extension that an app has to know. */
  extension: string | null
  more_skills: readonly { id: string; name: string; description: string; tags?: string[] }[]
}
export const USUAL_CARD: CardSettings = {
  version: '3.1', description: 'Finds shipments of Partner Freight and changes the day of a delivery.', protocols: ['1.0'], bindings: BINDINGS, elsewhere: false, signature: 'right', sign_in: 'oauth',
  streaming: true, call_backs: true, extended: true, tenant: null, extension: null, more_skills: [],
}

const SKILLS = [
  { id: 'find-shipment', name: 'Find a shipment', description: 'Says where a shipment is and on which day it comes, with the delivery note. It changes nothing.', tags: ['freight', 'read'], examples: ['Where is shipment 88213?', 'Wo ist die Sendung 88213?'], outputModes: ['text/plain', 'application/json', 'application/pdf'] },
  { id: 'change-delivery-day', name: 'Change a delivery day', description: 'Moves the delivery of a shipment to another day.', tags: ['freight', 'change'], examples: ['Deliver shipment 88213 on 2027-01-15'] },
]
/** Only somebody who signed in reads of it. */
const MORE_WHEN_SIGNED_IN = { id: 'get-invoice', name: 'Get an invoice', description: 'Gives the invoice of a shipment as a file. It changes nothing.', tags: ['freight', 'read'], examples: ['The invoice of shipment 88213, please'], outputModes: ['text/plain', 'application/pdf'] }

/** The kinds of content that it takes. A part of another kind is refused. */
export const INPUT_MODES = ['text/plain', 'application/json', 'application/pdf', 'text/csv'] as const

// ── Keys ────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface CardKey { kid: string; privateKey: KeyObject; publicKey: KeyObject }
const makeKey = (): CardKey => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return { kid: createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('base64url').slice(0, 16), privateKey, publicKey }
}
let made: { own: CardKey; elsewhere: CardKey } | null = null
/** Made when somebody first needs them: no private key stands in the repository. */
const cardKeys = () => (made ??= { own: makeKey(), elsewhere: makeKey() })
export function publishedKeys(host: string): Record<string, unknown> {
  const { kid, publicKey } = host === ELSEWHERE_HOST ? cardKeys().elsewhere : cardKeys().own
  return { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'ES256' }] }
}

function signatureOf(card: Record<string, unknown>, kind: CardSettings['signature'], at: (host: string) => string): Record<string, unknown> {
  const key = kind === 'elsewhere' || kind === 'unknown_key' ? cardKeys().elsewhere : cardKeys().own
  const head = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JOSE', kid: key.kid, jku: `${kind === 'elsewhere' ? elsewhereAt(at) : at(FREIGHT_HOST)}${KEYS_PATH}` })).toString('base64url')
  // `wrong`: somebody changed the card after it was signed
  const signed = kind === 'as_kits' ? canonicalCardOfKits(card) : canonicalCard(kind === 'wrong' ? { ...card, version: `${String(card.version)}-signed` } : card)
  return { protected: head, signature: sign('sha256', Buffer.from(`${head}.${Buffer.from(signed).toString('base64url')}`), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url') }
}

/** Which of the two canonical forms the signature covers, or null when no key of the list opened it. */
export function signedAs(card: Record<string, unknown>, signature: unknown, keys: unknown): 'document' | 'kits' | null {
  if (!isRecord(signature) || typeof signature.protected !== 'string' || typeof signature.signature !== 'string' || !isRecord(keys) || !Array.isArray(keys.keys)) return null
  try {
    const head: unknown = JSON.parse(Buffer.from(signature.protected, 'base64url').toString('utf8'))
    const jwk = isRecord(head) ? keys.keys.find((key: unknown) => isRecord(key) && key.kid === head.kid) : undefined
    if (!isRecord(head) || !jwk || (head.alg !== 'ES256' && head.alg !== 'RS256')) return null
    const publicKey = createPublicKey({ key: jwk, format: 'jwk' })
    const holds = (form: string) => verify('sha256', Buffer.from(`${signature.protected as string}.${Buffer.from(form).toString('base64url')}`), head.alg === 'ES256' ? { key: publicKey, dsaEncoding: 'ieee-p1363' } : publicKey, Buffer.from(signature.signature as string, 'base64url'))
    return holds(canonicalCard(card)) ? 'document' : holds(canonicalCardOfKits(card)) ? 'kits' : null
  } catch {
    return null
  }
}

// ── The card ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `at`: where a host is reached here. `tokenUrl`: where an app gets its token. */
export function cardOf(settings: CardSettings, at: (host: string) => string, tokenUrl: string, signedIn: boolean): Record<string, unknown> {
  const base = settings.elsewhere ? elsewhereAt(at) : at(FREIGHT_HOST)
  const tenant = settings.tenant === null ? {} : { tenant: settings.tenant }
  const card: Record<string, unknown> = {
    name: 'Freight agent',
    description: settings.description,
    supportedInterfaces: [
      ...(settings.protocols.includes('1.0') ? settings.bindings.map(binding => ({ url: `${base}${binding === 'JSONRPC' ? '/a2a/v1' : '/a2a/rest'}`, protocolBinding: binding, ...tenant, protocolVersion: '1.0' })) : []),
      ...(settings.protocols.includes('0.3') ? [{ url: `${base}/a2a/v0.3`, protocolBinding: 'JSONRPC', protocolVersion: '0.3' }] : []),
    ],
    provider: { organization: 'Partner Freight', url: 'https://partner.test' },
    version: settings.version,
    documentationUrl: 'https://freight.partner.test/docs',
    capabilities: { streaming: settings.streaming, pushNotifications: settings.call_backs, extendedAgentCard: settings.extended !== false, ...(settings.extension === null ? {} : { extensions: [{ uri: settings.extension, description: 'An app has to know it.', required: true }] }) },
    ...(settings.sign_in === 'oauth' ? { securitySchemes: { program: { oauth2SecurityScheme: { description: 'The app signs in as itself.', flows: { clientCredentials: { tokenUrl, scopes: { 'agents.ask': 'Ask the agent and read its tasks' } } } } } }, securityRequirements: [{ schemes: { program: { list: ['agents.ask'] } } }] } : {}),
    ...(settings.sign_in === 'key' ? { securitySchemes: { key: { apiKeySecurityScheme: { description: 'A key of Partner Freight.', location: 'header', name: KEY_HEADER } } }, securityRequirements: [{ schemes: { key: {} } }] } : {}),
    defaultInputModes: INPUT_MODES,
    defaultOutputModes: ['text/plain', 'application/json'],
    skills: [...SKILLS, ...(signedIn && settings.extended === true ? [MORE_WHEN_SIGNED_IN] : []), ...settings.more_skills.map(skill => ({ ...skill, tags: skill.tags ?? ['freight'] }))],
  }
  return settings.signature === 'none' ? card : { ...card, signatures: [signatureOf(card, settings.signature, at)] }
}
