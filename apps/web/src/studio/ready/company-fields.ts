/** What a connected Runtime has said about the fields of a company (CNX-8), kept for as long as the page is open, and the way to ask it. */
import { CompanyFields, CompanyKinds } from '@nexgile/agent-spec/studio-link'
import type { StudioSystem, StudioSystemsAsk, StudioSystemsWork } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { OrderStore, type OrderStoreOptions } from '../runtimes/order-store'

export type Place = Pick<StudioSystem, 'runtimeId' | 'area' | 'connection'>
export interface Company {
  client: StudioClient
  params: { orgId: string; projectId: string }
  /** Where somebody connects a Runtime. */
  runtimesHref: string
  /** By `answerKey`. The next action of the same kind of record asks nobody. */
  kept: Map<string, CompanyKinds | CompanyFields>
}

export const placeKey = ({ runtimeId, area, connection }: Place): string => JSON.stringify([runtimeId, area, connection])
/** `kind`: null for the list of the kinds. */
const answerKey = (place: Place, kind: string | null): string => JSON.stringify([placeKey(place), kind])

export const keptKinds = ({ kept }: Company, place: Place): CompanyKinds | null => (kept.get(answerKey(place, null)) as CompanyKinds | undefined) ?? null
export const keptFields = ({ kept }: Company, place: Place, kind: string): CompanyFields | null => (kept.get(answerKey(place, kind)) as CompanyFields | undefined) ?? null

function keep({ kept }: Company, work: StudioSystemsWork): void {
  const read = (work.do === 'kinds' ? CompanyKinds : CompanyFields).safeParse(work.result)
  if (read.success) kept.set(answerKey(work, work.kind), read.data)
}
/** It is done, and nobody can read what came back: the Runtime is newer than this page. */
export const isUnread = ({ kept }: Company, work: StudioSystemsWork | null): boolean => work?.state === 'done' && !kept.has(answerKey(work, work.kind))

export class FieldsStore extends OrderStore<StudioSystemsAsk, StudioSystemsWork> {
  constructor(company: Company, options?: OrderStoreOptions) {
    const { client, params } = company
    super({
      ask: (body, idempotencyKey) => client.call('studio.systems.ask', { params, body }, { idempotencyKey }),
      look: async (workId, signal) => {
        const work = await client.call('studio.systems.work', { params: { ...params, workId } }, { signal })
        // before the page draws that it is done
        if (work.state === 'done') keep(company, work)
        return work
      },
      stop: (workId) => client.call('studio.systems.stop', { params: { ...params, workId } }),
    }, options)
  }
}
