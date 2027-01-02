/**
 * Who reads whose address (#2215). An agent that writes to ten customers puts all of them into "to", and each of them has the addresses of the nine others: that
 * is the mistake with emails about which authorities for data protection write most. Nobody notices it in the text of the mail. What is known here is who of
 * them belongs to the company, who belongs together, and who has stood together in a mail before.
 */
import { partyOf } from '@nexgile/agent-spec/mail-addresses'
import type { RunScope, UnreadAddress } from '../contracts/index.ts'
import { type Store, whoIsOurs } from '../store/index.ts'
import type { SaidAmounts } from './said-amounts.ts'

const MOST_NAMED = 10
const named = (all: readonly string[]): string => `${all.slice(0, MOST_NAMED).join(', ')}${all.length > MOST_NAMED ? ` and ${all.length - MOST_NAMED} more` : ''}`

/** What an agent reads when its addresses are odd, and how it goes on. `strangers`: those that it may read, which can be none. */
export function addressesRefused(unread: readonly UnreadAddress[], areStrangers: boolean, strangers: readonly string[]): string {
  return [
    ...unread.slice(0, MOST_NAMED).map(({ address, near }) => `Nothing that you have read says "${address}".${near.length === 0 ? '' : ` You have read ${near.map((one) => `"${one}"`).join(' and ')}.`}`),
    ...(unread.length === 0 ? [] : ['Take each address from where you have read it, sign by sign. When you have read none, look for it or ask for it, and never work one out from a name.']),
    ...(areStrangers ? [`Everybody would read the addresses of all the others${strangers.length === 0 ? '' : ` (${named(strangers)})`}, and nothing that you have read says that they know each other. Send each of them one of their own, or put them into a hidden copy where there is one.`] : []),
    'When it is right as it is, send exactly the same once more: then a person decides.',
  ].join(' ')
}

export interface RecipientsParts {
  store: Store
  said: Pick<SaidAmounts, 'together'>
}

export class Recipients {
  constructor(private readonly parts: RecipientsParts) {}

  /**
   * Those of `addresses` who would read the address of somebody outside whom they do not know, as far as the case says it. `ours`: addresses of the company
   * itself, whose domain is ours too. Empty: all of them know each other, or only one party is outside.
   */
  async strangers({ areaId, ...scope }: RunScope, observationIds: readonly string[], addresses: readonly string[], ours: readonly string[]): Promise<string[]> {
    const mine = new Set(ours.map(partyOf))
    const outside = (all: readonly string[], parties: ReadonlySet<string>): Map<string, string[]> => {
      const found = new Map<string, string[]>()
      for (const address of new Set(all)) {
        const party = partyOf(address)
        if (!parties.has(party)) found.set(party, [...(found.get(party) ?? []), address])
      }
      return found
    }
    const possible = outside(addresses, mine)
    if (possible.size < 2) return []
    const people = await this.parts.store.inArea(areaId, (tx) => whoIsOurs(tx, [...possible.values()].flat()), 'gateway.ours')
    const left = outside([...possible.values()].flat(), new Set([...mine, ...people.map(partyOf)]))
    if (left.size < 2) return []

    const knows = new Map([...left.keys()].map((party) => [party, new Set([party])]))
    for (const group of await this.parts.said.together({ areaId, ...scope }, observationIds)) {
      const here = [...new Set(group.map(partyOf))].filter((party) => knows.has(party))
      for (const party of here) for (const other of here) knows.get(party)!.add(other)
    }
    return [...left].filter(([party]) => knows.get(party)!.size < left.size).flatMap(([, its]) => its)
  }
}
