/**
 * Who reads whose address (#2215). An agent that writes to ten customers puts all of them into "to", and each of them has the addresses of the nine others: that
 * is the mistake with emails about which authorities for data protection write most. Nobody notices it in the text of the mail. What is known here is who of
 * them belongs to the company, who belongs together, and who has stood together in a mail before.
 */
import { addressesAt, isOneOf, partyOf } from '@nexgile/agent-spec/mail-addresses'
import type { Json, JsonObject, RunScope, UnreadAddress } from '../contracts/index.ts'
import { type Store, whoIsOurs } from '../store/index.ts'
import { howToGoOn, toldOdd } from '../telephones/told.ts'
import type { SaidAmounts } from './said-amounts.ts'

const MOST_NAMED = 10
const named = (all: readonly string[]): string => `${all.slice(0, MOST_NAMED).join(', ')}${all.length > MOST_NAMED ? ` and ${all.length - MOST_NAMED} more` : ''}`

/** What an agent reads when its addresses are odd, and how it goes on. `strangers`: those that it may read, which can be none. */
export function addressesRefused(unread: readonly UnreadAddress[], areStrangers: boolean, strangers: readonly string[]): string {
  return [
    ...unread.slice(0, MOST_NAMED).map(toldOdd),
    howToGoOn(unread),
    ...(areStrangers ? [`Everybody would read the addresses of all the others${strangers.length === 0 ? '' : ` (${named(strangers)})`}, and nothing that you have read says that they know each other. Send each of them one of their own, or put them into a hidden copy where there is one.`] : []),
    'When it is right as it is, send exactly the same once more: then a person decides.',
  ].filter((one) => one !== '').join(' ')
}

/**
 * The same input with the addresses that its writer has read in the place of those with a slip of the pen. Nobody knows `ana@hill.test`, so nobody knows either in which
 * language she writes, or whose account is hers: looked at as it stands, all of that would only be found once the address is right.
 */
export function asMeant(input: JsonObject, unread: ReadonlyArray<Pick<UnreadAddress, 'address' | 'near'>>): JsonObject {
  const meant = new Map(unread.flatMap(({ address, near }) => (near[0] === undefined ? [] : [[address, near[0]] as const])))
  if (meant.size === 0) return input
  // several can stand in one text, with commas between them
  const at = Map.groupBy(addressesAt(input).filter(({ address }) => meant.has(address)), ({ path }) => path)
  const look = (value: Json, path: string): Json =>
    typeof value === 'string' ? (at.get(path) ?? []).reduce((text, { written, address }) => text.replace(written, () => meant.get(address)!), value)
    : Array.isArray(value) ? value.map((one, index) => look(one, `${path}/${index}`))
    : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, look(one, `${path}/${name}`)])) : value
  return look(input, '') as JsonObject
}

export interface RecipientsParts {
  store: Store
  said: Pick<SaidAmounts, 'together'>
}

export class Recipients {
  constructor(private readonly parts: RecipientsParts) {}

  /**
   * Whether somebody outside gets what goes to `addresses`. `answers`: it answers a mail, and no field says who wrote that. Then those count who stand in the mails
   * that were read, and somebody outside is meant while nobody knows who it is. `ours`: as in `strangers`.
   */
  async isOutside({ areaId, ...scope }: RunScope, observationIds: readonly string[], addresses: readonly string[], { answers, ours }: { answers: boolean; ours: readonly string[] }): Promise<boolean> {
    const isOut = async (all: readonly string[]): Promise<boolean> => (await this.outside(areaId, all, ours)).length > 0
    if (await isOut(addresses)) return true
    if (!answers) return false
    const read = await this.inMailsRead({ areaId, ...scope }, observationIds)
    return read.length === 0 || isOut(read)
  }

  /** Those of `addresses` who do not belong to the company. `ours`: as in `strangers`. */
  async outside(areaId: string, addresses: readonly string[], ours: readonly string[]): Promise<string[]> {
    const mine = new Set(ours.map(partyOf))
    const others = [...new Set(addresses)].filter((address) => !isOneOf(address, mine))
    if (others.length === 0) return []
    const people = new Set((await this.parts.store.inArea(areaId, (tx) => whoIsOurs(tx, others), 'gateway.ours')).map(partyOf))
    return others.filter((address) => !isOneOf(address, people))
  }

  /** Who stands in the mails that were read. */
  async inMailsRead(scope: RunScope, observationIds: readonly string[]): Promise<string[]> {
    return (await this.parts.said.together(scope, observationIds)).flat()
  }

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
