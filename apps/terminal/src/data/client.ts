/**
 * The way to the company map: with a token of the environment straight to the platform, as on a build server, and otherwise through the engine of this computer, which has the
 * person's sign-in. What is asked and answered is the same on both, and nothing of it is kept here.
 */
import type { MapAskBody, MapPlaces, PlatformClient } from '@nexgile/platform-client'
import type { AskEnd } from '@nexgile/platform-client/ask-lines'
import type { CompanyMapNumberOffer, CompanyMapNumberValue } from '@nexgile/platform-client/schemas/company-map-numbers'
import type { CloudMapAnswer, CloudMapCall } from '@nexgile/shared/cloud/company-map'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CloudAwayError, hostOf, refusedToken, surely, tokenOf, valueOf } from '../cloud/client'
import { EngineGoneError } from '../engine/connection'
import type { Here } from '../here'
import { noValue } from './no-answer'

export interface MapClient {
  places(): Promise<MapPlaces>
  ask(orgId: string, body: MapAskBody): Promise<AskEnd>
  /** Nobody waits any more */
  stop(): Promise<void>
  /** Only for a token that asks numbers */
  numbers(orgId: string): Promise<CompanyMapNumberOffer[]>
  value(orgId: string, numberId: string, query: { from?: string; to?: string; by?: string }): Promise<CompanyMapNumberValue>
}

const WORDS = {
  again: (host: string) => `The sign-in of this computer at ${host} may not ask the company map yet. nexgile login cloud asks you once more, and gives it where one of your organisations has the map.`,
  notOffered: (host: string) => `${host} has no company map to ask, or nobody switched it on yet.`,
}

/** The line broke: the same question goes again and is answered once. */
const again = <T>(ask: () => Promise<T>, isOver: () => boolean, waits: readonly number[]): Promise<T> => surely(ask, waits, isOver)

function throughEngine(here: Here, waits: readonly number[]): MapClient {
  let ready: Promise<void> | null = null
  let asking: string | null = null
  const invoke = async (call: CloudMapCall): Promise<unknown> => {
    await (ready ??= here.engine.open())
    let answer: CloudMapAnswer
    try {
      answer = await here.engine.invoke(RPC_CHANNELS.terminalProgram.CLOUD_MAP, call) as CloudMapAnswer
    } catch (error) {
      // The desktop app takes the engine's place, or it was ended: the next call finds another one
      if (error instanceof EngineGoneError) throw new CloudAwayError('The engine of this computer')
      throw error
    }
    return valueOf(`companyMap.${call.do}`, answer, WORDS)
  }
  const onlyToken = () => { throw new Error('A person asks in words.') }
  return {
    places: () => surely(() => invoke({ do: 'places' }) as Promise<MapPlaces>),
    async ask(orgId, body) {
      asking = body.id
      try {
        const end = await again(() => invoke({ do: 'ask', orgId, body }) as Promise<AskEnd | { stopped: true }>, () => asking === null, waits)
        if ('stopped' in end) throw new Error('Somebody stopped the question.')
        return end
      } finally {
        asking = null
      }
    },
    async stop() {
      const id = asking
      asking = null
      if (id !== null) await invoke({ do: 'stop', id })
    },
    numbers: onlyToken,
    value: onlyToken,
  }
}

function withToken({ token, address }: { token: string; address: string }, waits: readonly number[], { fetchFn, looks }: Pick<Ways, 'fetchFn' | 'looks'>): MapClient {
  let client: Promise<PlatformClient> | null = null
  const open = () => (client ??= import('@nexgile/platform-client').then(({ createPlatformClient }) => createPlatformClient({ baseUrl: address, auth: { type: 'token', token }, clientName: 'terminal-data', ...(fetchFn ? { fetch: fetchFn } : {}) })))
  const gone = new AbortController()
  const said = async <T>(route: string, call: (client: PlatformClient) => Promise<T>): Promise<T> => {
    const [{ PlatformApiError }, { AskLineBroken }] = await Promise.all([import('@nexgile/platform-client/errors'), import('@nexgile/platform-client/ask-lines')])
    try {
      return await call(await open())
    } catch (error) {
      if (error instanceof AskLineBroken) throw new CloudAwayError(hostOf(address))
      throw error instanceof PlatformApiError ? (noValue(route, error) ?? refusedToken(address, route, error)) : error
    }
  }
  return {
    places: () => surely(() => said('companyMap.places', (platform) => platform.call('companyMap.places', {})), looks),
    ask: (orgId, body) => again(() => said('companyMap.ask', async (platform) => {
      const { readAskLines } = await import('@nexgile/platform-client/ask-lines')
      return readAskLines(await platform.download('companyMap.ask', { params: { orgId }, body }, { signal: gone.signal }), gone.signal)
    }), () => gone.signal.aborted, waits),
    async stop() { gone.abort() },
    async numbers(orgId) {
      const all: CompanyMapNumberOffer[] = []
      for (let after: string | undefined; ;) {
        const page = await surely(() => said('companyMapNumbers.list', (platform) => platform.call('companyMapNumbers.list', { params: { orgId }, query: { limit: 100, ...(after === undefined ? {} : { after }) } })))
        all.push(...page.numbers)
        if (page.next === null) return all
        after = page.next
      }
    },
    // A source that is away was asked already: only an answer that was lost on its way is asked for again
    value: (orgId, numberId, query) => surely(() => said('companyMapNumbers.value', (platform) => platform.call('companyMapNumbers.value', { params: { orgId, numberId }, query }, { retry: false }))),
  }
}

/** After a line that broke. Another copy of the platform takes a question over after 20 seconds. */
const WAITS = [500, 3_000, 10_000, 20_000]

interface Ways { fetchFn?: typeof fetch; waits?: readonly number[]; /** Before it looks again where it can ask */ looks?: readonly number[] }
export function openMap(here: Here, env: Record<string, string>, { waits = WAITS, ...ways }: Ways = {}): MapClient {
  const token = tokenOf(env)
  return token ? withToken(token, waits, ways) : throughEngine(here, waits)
}
