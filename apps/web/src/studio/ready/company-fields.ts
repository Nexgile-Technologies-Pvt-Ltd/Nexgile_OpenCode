/** What a connected Runtime has said about a company's systems, kept for as long as the page is open, and the way to ask it: the fields (CNX-8), and what is set up there (CNX-7). */
import { CompanyChoices, CompanyFields, CompanyKinds } from '@nexgile/agent-spec/studio-link'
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
  kept: Map<string, CompanyKinds | CompanyFields | CompanyChoices>
}
/** The states of one project: `of` and `within` are ids of the catalogue. */
export interface ChoiceAsked {
  of: string
  within: Readonly<Record<string, string>>
}

export const placeKey = ({ runtimeId, area, connection }: Place): string => JSON.stringify([runtimeId, area, connection])
/** `what`: null for the list of the kinds, else the kind whose fields they are, or the choice. */
const answerKey = (place: Place, what: string | ChoiceAsked | null): string =>
  JSON.stringify([placeKey(place), what === null || typeof what === 'string' ? what : [what.of, Object.entries(what.within).toSorted(([a], [b]) => (a < b ? -1 : 1))]])
const keyOfWork = (work: StudioSystemsWork): string => answerKey(work, work.do === 'choices' ? { of: work.of ?? '', within: work.within ?? {} } : work.kind)
const SHAPES = { kinds: CompanyKinds, fields: CompanyFields, choices: CompanyChoices } as const

export const keptKinds = ({ kept }: Company, place: Place): CompanyKinds | null => (kept.get(answerKey(place, null)) as CompanyKinds | undefined) ?? null
export const keptFields = ({ kept }: Company, place: Place, kind: string): CompanyFields | null => (kept.get(answerKey(place, kind)) as CompanyFields | undefined) ?? null
export const keptChoices = ({ kept }: Company, place: Place, asked: ChoiceAsked): CompanyChoices | null => (kept.get(answerKey(place, asked)) as CompanyChoices | undefined) ?? null
/** What people call something that a package names by its number, or null: nobody has asked for it on this page, or its name stands there already. */
export function titleOfChoice({ kept }: Company, of: string, value: string): string | null {
  for (const answer of kept.values()) {
    const one = 'of' in answer && answer.of === of ? answer.choices.find((choice) => choice.value === value) : undefined
    if (one) return one.title === value ? null : one.title
  }
  return null
}

function keep({ kept }: Company, work: StudioSystemsWork): void {
  const read = SHAPES[work.do].safeParse(work.result)
  if (read.success) kept.set(keyOfWork(work), read.data)
}
/** It is done, and nobody can read what came back: the Runtime is newer than this page. */
export const isUnread = ({ kept }: Company, work: StudioSystemsWork | null): boolean => work?.state === 'done' && !kept.has(keyOfWork(work))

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
