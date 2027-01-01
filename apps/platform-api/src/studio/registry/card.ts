/**
 * The card of an agent of another platform (LIB-1): a JSON document of the A2A protocol in which an agent says what it is and where it takes
 * work. https://a2a-protocol.org, version 1.0: `supportedInterfaces` names the addresses, the first one is the one to take. Until 0.3 there was
 * one `url`. It stands at `/.well-known/agent-card.json` of the host, until 0.2 at `/.well-known/agent.json`.
 *
 * What a card says is the word of somebody else: this takes what it can show, cuts what is too long, and nothing in it is ever run or asked.
 * The one address that is asked is the one that a person typed, and `safeFetch` refuses it when it leads into a private network.
 */
import { STUDIO_REGISTRY_LIMITS as L, type StudioAgentCard, type StudioCardProblem } from '@nexgile/platform-client'
import { cleanText } from '../../audit/clean-text.ts'
import { safeFetch, SafeFetchError, type SafeFetchOptions } from '../../http/safe-fetch.ts'

export type CardRules = Pick<SafeFetchOptions, 'resolve' | 'fetch' | 'timeoutMs'>
export type CardFound = { ok: true; card: StudioAgentCard; at: string } | { ok: false; problem: StudioCardProblem }

const ANSWERS_WITHIN_MS = 8_000
const WELL_KNOWN = ['/.well-known/agent-card.json', '/.well-known/agent.json']
const PROTOCOL_CHARS = 40
/** The database has room for 64 KB. A skill that would not fit is left out. */
const CARD_BYTES = 60_000

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const text = (value: unknown, most: number): string => (typeof value === 'string' ? cleanText([...value.trim()].slice(0, most).join('')) : '')
const line = (value: unknown, most: number): string => text(typeof value === 'string' ? value.replace(/\s+/g, ' ') : value, most)

/** Null: this is no card. */
export function readCard(json: string): StudioAgentCard | null {
  let said: Record<string, unknown>
  try {
    said = record(JSON.parse(json))
  } catch {
    return null
  }
  const [first] = list(said.supportedInterfaces).map(record)
  const address = line(first?.url, L.address) || line(said.url, L.address)
  const name = line(said.name, L.name)
  if (!name || !address) return null
  const card: StudioAgentCard = {
    name, address, description: text(said.description, L.text), provider: line(record(said.provider).organization, L.name) || null, version: line(said.version, PROTOCOL_CHARS) || null,
    protocol: line(first?.protocolVersion, PROTOCOL_CHARS) || line(said.protocolVersion, PROTOCOL_CHARS) || null, skills: [],
  }
  let bytes = Buffer.byteLength(JSON.stringify(card))
  for (const skill of list(said.skills).slice(0, L.skills).map(record)) {
    const one = { name: line(skill.name, L.name) || line(skill.id, L.name), description: text(skill.description, L.text) }
    bytes += Buffer.byteLength(JSON.stringify(one)) + 1
    if (bytes > CARD_BYTES) break
    if (one.name) card.skills.push(one)
  }
  return card
}

/** Where the card can stand, for the address of a card, of an agent or of its host. */
function placesFor(address: string): string[] {
  const url = new URL(address)
  url.hash = ''
  const base = url.pathname.replace(/\/+$/, '')
  if (base.endsWith('.json')) return [url.href]
  const below = base === '' ? [] : [`${url.origin}${base}${WELL_KNOWN[0]}`]
  return [...(base === '' ? [] : [url.href]), ...below, ...WELL_KNOWN.map((path) => `${url.origin}${path}`)]
}

async function askAt(address: string, rules: CardRules): Promise<CardFound> {
  try {
    const { status, body } = await safeFetch(address, { out: 'addresses', timeoutMs: ANSWERS_WITHIN_MS, maxBytes: L.card, maxRedirects: 3, headers: { accept: 'application/json' }, ...rules })
    if (status === 401 || status === 403) return { ok: false, problem: 'sign_in' }
    if (status >= 500) return { ok: false, problem: 'not_reached' }
    if (status !== 200) return { ok: false, problem: 'not_found' }
    const card = readCard(new TextDecoder().decode(body))
    return card ? { ok: true, card, at: address } : { ok: false, problem: 'no_card' }
  } catch (error) {
    if (!(error instanceof SafeFetchError)) throw error
    const { reason } = error
    return { ok: false, problem: reason === 'too_large' ? 'too_large' : reason === 'dns_failed' || reason === 'timeout' || reason === 'network' ? 'not_reached' : 'not_allowed' }
  }
}

/** Asks the address, and the places where a card stands for it. `exact`: only the address itself, which is known to be the one of a card. */
export async function findCard(address: string, rules: CardRules, exact = false): Promise<CardFound> {
  if (!URL.canParse(address)) return { ok: false, problem: 'not_allowed' }
  let last: CardFound = { ok: false, problem: 'not_found' }
  for (const place of exact ? [address] : placesFor(address)) {
    const found = await askAt(place, rules)
    // whoever cannot be reached at one place is not reached at the next one either
    if (found.ok || found.problem === 'not_reached' || found.problem === 'not_allowed') return found
    // that somebody has to sign in says more than that another place has nothing
    if (last.ok || last.problem !== 'sign_in') last = found
  }
  return last
}
