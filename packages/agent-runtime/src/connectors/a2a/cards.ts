/** The card of another agent, as it is now: fetched, its signature looked at, and held for a minute. */
import { addressToAsk, type AgentCard, MAX_CARD_BYTES, readCard } from '@nexgile/agent-spec/a2a'
import type { Json } from '../../contracts/index.ts'
import type { TalkAddress } from '../../store/index.ts'
import { CallFailure } from '../failure.ts'
import { digestOf } from '../http/tokens.ts'
import type { HttpRequest, OpenSystem } from '../http/index.ts'
import { bytesOf, readJson } from '../json.ts'
import { isObject } from '../mcp/wire.ts'
import { answerIn, Talk } from './protocol.ts'
import type { A2aSettings } from './settings.ts'
import { type SignatureState, signatureOf } from './signature.ts'

/** Before a read, a card is good for this long. Before an action there is always a new one. */
const CARD_HOLDS_MS = 60_000
/** With the spaces that somebody wrote between its values. */
const MOST_BYTES = 2 * MAX_CARD_BYTES
/** With these an agent says in its own words why it did not do something. */
export const MAY_SAY_WHY = [400, 404, 405, 409, 415, 422, 500, 501] as const

export interface SeenCard {
  /** What the agent says to us: the longer card, when it has one for whoever signs in. */
  card: AgentCard
  signature: SignatureState
  /** Where the longer card came from. */
  isLonger: boolean
}

const get = (url: string): HttpRequest => ({ method: 'GET', url, headers: new Headers({ accept: 'application/json, */*;q=0.5', 'user-agent': 'Nexgile-Agents', 'a2a-version': '1.0' }), body: null })
/** The numbers of a card are signed as they stand there, so none becomes a text here. */
function plainJson(text: string): Json | undefined {
  try {
    return JSON.parse(text) as Json
  } catch {
    return undefined
  }
}

export class Cards {
  private readonly known = new Map<string, { seen: SeenCard; until: number }>()

  async of(system: OpenSystem<A2aSettings>, place: { areaId: string; connection: string }, { isFresh }: { isFresh: boolean }): Promise<SeenCard> {
    const key = digestOf(place.areaId, place.connection, system.settings)
    const at = performance.now()
    for (const [one, { until }] of this.known) if (until <= at) this.known.delete(one)
    const last = isFresh ? undefined : this.known.get(key)
    if (last) return last.seen
    const seen = await cardOf(system)
    this.known.set(key, { seen, until: at + CARD_HOLDS_MS })
    return seen
  }
}

export async function cardOf(system: OpenSystem<A2aSettings>): Promise<SeenCard> {
  const { settings, name, ask } = system
  const said = await ask(get(settings.url), async ({ body }) => plainJson(new TextDecoder().decode(await bytesOf(body, { maxBytes: MOST_BYTES, system: name }))), { isRead: true }).catch((error: unknown) => {
    if (error instanceof CallFailure && error.code === 'not_found') throw new CallFailure('refused', 'no_card', 'There is no card of an agent at the address of the connection.')
    throw error
  })
  const read = readCard(said)
  if (!read.ok) throw new CallFailure('refused', 'bad_card', read.problem)
  const { card } = read
  const signature = await signatureState(card, system)
  if (!card.hasMore || settings.sign_in === 'none') return { card, signature, isLonger: false }
  const address = addressOf(card, settings, name)
  const longer = await longerCard(system, address)
  if (longer === null) return { card, signature, isLonger: false }
  // the first card has said where this one lies, and whoever has signed it has said that
  const own = await signatureState(longer, system)
  return { card: longer, signature: own === 'none' ? signature : own, isLonger: true }
}

async function signatureState(card: AgentCard, { settings, name, ask }: OpenSystem<A2aSettings>): Promise<SignatureState> {
  const state = await signatureOf(card, settings.url, (url) =>
    ask(get(url), async ({ body }) => readJson(new TextDecoder().decode(await bytesOf(body, { maxBytes: MOST_BYTES, system: name }))) ?? null, { isRead: true, withoutSignIn: true }).catch((error: unknown) => {
      if (error instanceof CallFailure && !error.mayPass) return null
      throw error
    }),
  )
  if (state === 'wrong') throw new CallFailure('refused', 'bad_signature', `The signature on the card of ${name} is wrong: somebody has changed the card after it was signed. Nothing was sent.`)
  if (settings.signed && state !== 'right') throw new CallFailure('refused', 'not_signed', `The card of ${name} ${state === 'none' ? 'is not signed any more' : 'has a signature that cannot be checked'}, and the settings of the connection want a right one. Nothing was sent.`)
  return state
}

/** Null: it has none for us, and the card that everybody sees holds. */
async function longerCard({ ask, name }: OpenSystem<A2aSettings>, address: TalkAddress): Promise<AgentCard | null> {
  const answer = await ask(new Talk(address).longerCard(), async ({ body, status }) => answerIn(address.binding, plainJson(new TextDecoder().decode(await bytesOf(body, { maxBytes: MOST_BYTES, system: name }))), status), { isRead: true, takesStatus: MAY_SAY_WHY })
  if (!answer.ok || !isObject(answer.value)) return null
  const read = readCard(answer.value)
  if (!read.ok) throw new CallFailure('refused', 'bad_card', `The card that ${name} shows to whoever signs in cannot be used. ${read.problem}`)
  return read.card
}

/** Where the agent takes our texts. Only the host of its card, or the one that the settings name: a card that changes leads nothing away. */
export function addressOf(card: AgentCard, settings: Pick<A2aSettings, 'url' | 'agent_at' | 'tls'>, name: string): TalkAddress {
  const address = addressToAsk(card)
  if (!address) throw new CallFailure('refused', 'no_way', `The card of ${name} names no address over which the Runtime can speak with it: A2A 1.0 over JSON-RPC or HTTP, or A2A 0.3 over JSON-RPC.`)
  const url = URL.parse(address.url, settings.url)
  const own = new URL(settings.agent_at ?? settings.url)
  if (!url || url.origin !== own.origin || url.username !== '' || url.password !== '') {
    throw new CallFailure('refused', 'other_address', `The card of ${name} leads to another host${url ? `, ${url.host}` : ''}. Nothing was sent there: an administrator has to look at it, and can allow this host in the settings of the connection.`)
  }
  return { url: url.href, tenant: address.tenant, binding: address.binding, version: address.version }
}
