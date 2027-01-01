/**
 * Questions to the company map for the program in the terminal (USE-2, docs/terminal/data.md), with the sign-in of this computer. Rights, limits, switches and the record are the
 * platform's. An answer goes through and is kept nowhere: not in a file, not in a log. The chats of this computer ask with it too (`own-map.ts`).
 */
import type { MapAskBody, PlatformClient } from '@nexgile/platform-client'
import { readAskLines } from '@nexgile/platform-client/ask-lines'
import type { CloudMapAnswer } from '@nexgile/shared/cloud/company-map'
import { z } from 'zod'
import type { NexgileCloudAccount } from './cloud-account'
import { callCloud } from './cloud-call'

/** The platform gives a question two and a half minutes, and the program in the terminal waits a little longer than this. */
const LONGEST_MS = 160_000

/** What the body holds is compared with the API by its client. */
const Call = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('places') }),
  z.strictObject({ do: z.literal('ask'), orgId: z.uuid(), body: z.looseObject({ id: z.uuid() }) }),
  z.strictObject({ do: z.literal('stop'), id: z.uuid() }),
])

export interface CloudMapOptions {
  account: Pick<NexgileCloudAccount, 'status' | 'getMapToken' | 'hasMap' | 'offersMap' | 'wantsMap' | 'forgetApiToken'>
  clientName: string
  fetch?: typeof fetch
  longestMs?: number
}

/** What is done for a question, and what a rule for messages did with its words, as it happens. */
export type WhileAsking = Pick<NonNullable<Parameters<typeof readAskLines>[2]>, 'onStep' | 'onRules'>

export class CloudMap {
  private readonly asking = new Map<string, AbortController>()

  constructor(private readonly o: CloudMapOptions) {}

  async call(input: unknown, hears: WhileAsking = {}): Promise<CloudMapAnswer> {
    const call = Call.parse(input)
    const { account } = this.o
    if (call.do === 'stop') {
      this.asking.get(call.id)?.abort()
      const { address } = account.status()
      return address === null ? { state: 'signed_out', address } : { state: 'ok', address, value: null }
    }
    return callCloud({
      account, has: (address) => account.hasMap(address),
      offers: async (address) => {
        // the next sign-in asks for it, also when one before did not get it
        account.wantsMap(address)
        return account.offersMap(address)
      },
    }, async (address) => {
      const client = await this.client(address)
      return call.do === 'places' ? client.call('companyMap.places', {}) : this.ask(client, call.orgId, call.body as MapAskBody, hears)
    })
  }

  private async ask(client: PlatformClient, orgId: string, body: MapAskBody, hears: WhileAsking): Promise<unknown> {
    // the same question again is the same one: whoever asked before it has gone
    this.asking.get(body.id)?.abort()
    const stop = new AbortController()
    this.asking.set(body.id, stop)
    try {
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(this.o.longestMs ?? LONGEST_MS)])
      return await readAskLines(await client.download('companyMap.ask', { params: { orgId }, body }, { signal }), signal, hears)
    } catch (error) {
      if (stop.signal.aborted) return { stopped: true }
      throw error
    } finally {
      if (this.asking.get(body.id) === stop) this.asking.delete(body.id)
    }
  }

  private async client(address: string): Promise<PlatformClient> {
    const { createPlatformClient } = await import('@nexgile/platform-client')
    return createPlatformClient({
      baseUrl: address.replace(/\/+$/, ''), auth: { type: 'token', token: () => this.o.account.getMapToken(address) }, clientName: this.o.clientName, ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
    })
  }
}
