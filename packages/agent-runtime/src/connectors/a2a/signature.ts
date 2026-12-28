/** Whether the signature of a card is right (A2A 1.0, section 8.4; RFC 7515). The keys come from the host of the card: only whoever holds this host can say that they are its own. */
import { constants, createPublicKey, type KeyObject, verify } from 'node:crypto'
import { type AgentCard, signedTexts } from '@nexgile/agent-spec/a2a'
import { isObject } from '../mcp/wire.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'

/**
 * - `none`: the card has no signature
 * - `right`: one of them is right
 * - `wrong`: the key is there, and the signature does not fit: somebody has changed the card
 * - `unknown`: its key cannot be read, or lies with somebody else
 */
export type SignatureState = 'none' | 'right' | 'wrong' | 'unknown'

const MOST_SIGNATURES = 5
const KEYS_PATH = '/.well-known/jwks.json'

type Check = (data: Buffer, key: KeyObject, signature: Buffer) => boolean
const rsa = (hash: string): Check => (data, key, signature) => key.asymmetricKeyType === 'rsa' && verify(hash, data, key, signature)
const pss = (hash: string, saltLength: number): Check => (data, key, signature) => key.asymmetricKeyType === 'rsa' && verify(hash, data, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength }, signature)
const curve = (hash: string, name: string): Check => (data, key, signature) => key.asymmetricKeyDetails?.namedCurve === name && verify(hash, data, { key, dsaEncoding: 'ieee-p1363' }, signature)
const edwards: Check = (data, key, signature) => key.asymmetricKeyType === 'ed25519' && verify(null, data, key, signature)
/** Only ways with a pair of keys: with a shared one, everybody who can check a card could sign one too. */
const CHECKS: Readonly<Record<string, Check>> = {
  ES256: curve('sha256', 'prime256v1'), ES384: curve('sha384', 'secp384r1'), ES512: curve('sha512', 'secp521r1'),
  RS256: rsa('sha256'), RS384: rsa('sha384'), RS512: rsa('sha512'), PS256: pss('sha256', 32), PS384: pss('sha384', 48), PS512: pss('sha512', 64),
  EdDSA: edwards, Ed25519: edwards,
}

/** `keysAt`: what lies at an address of the card's own host, or null when nothing can be read there. */
export async function signatureOf(card: AgentCard, cardUrl: string, keysAt: (url: string) => Promise<Json | null>): Promise<SignatureState> {
  if (card.signatures.length === 0) return 'none'
  const known = new Map<string, Promise<JsonObject[]>>()
  const keysOf = (url: string): Promise<JsonObject[]> => {
    let keys = known.get(url)
    if (!keys) known.set(url, (keys = keysAt(url).then((said) => (isObject(said) && Array.isArray(said.keys) ? said.keys.filter(isObject) : []))))
    return keys
  }
  const texts = signedTexts(card.whole)
  let state: SignatureState = 'unknown'
  for (const { protected: head, signature } of card.signatures.slice(0, MOST_SIGNATURES)) {
    const said = headIn(head)
    const check = said && Object.hasOwn(CHECKS, said.alg) ? CHECKS[said.alg]! : null
    const place = said && placeOf(said.jku, cardUrl)
    // a field that has to be understood, and is not, makes the signature worth nothing (RFC 7515, 4.1.11)
    if (!said || !check || said.hasMore || !place) continue
    const keys = (await keysOf(place)).filter(({ kid }) => said.kid === null || kid === said.kid)
    const found = keys.flatMap((key) => keyIn(key) ?? [])
    if (found.length === 0) continue
    const bytes = Buffer.from(signature, 'base64url')
    if (found.some((key) => texts.some((text) => fits(check, Buffer.from(`${head}.${Buffer.from(text).toString('base64url')}`), key, bytes)))) return 'right'
    state = 'wrong'
  }
  return state
}

function headIn(head: string): { alg: string; kid: string | null; jku: string | null; hasMore: boolean } | null {
  try {
    const said: unknown = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'))
    if (!isObject(said) || typeof said.alg !== 'string') return null
    return { alg: said.alg, kid: typeof said.kid === 'string' ? said.kid : null, jku: typeof said.jku === 'string' ? said.jku : null, hasMore: said.crit !== undefined }
  } catch {
    return null
  }
}

/** Where the keys lie, or null when that is not the host of the card. */
function placeOf(jku: string | null, cardUrl: string): string | null {
  const { origin } = new URL(cardUrl)
  const place = URL.parse(jku ?? KEYS_PATH, origin)
  return place?.origin === origin ? place.href : null
}

function keyIn(key: JsonObject): KeyObject | null {
  // one that is no public key is none that somebody may show
  if (key.d !== undefined || key.k !== undefined || (key.use !== undefined && key.use !== 'sig')) return null
  try {
    return createPublicKey({ key, format: 'jwk' })
  } catch {
    return null
  }
}

function fits(check: Check, data: Buffer, key: KeyObject, signature: Buffer): boolean {
  try {
    return check(data, key, signature)
  } catch {
    return false
  }
}
