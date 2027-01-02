/**
 * The addresses that an agent puts into an action or into its answer, held against all that it was told (docs/agents/who-gets-it.md). A model writes `mara.hil@…`
 * for `mara.hill@…`, or makes up an address from a name and a company. The agent hears of it once and mostly puts it right by itself. When it stays with
 * that, the gateway asks a person.
 */
import { addressesAt, addressesInText, ReadAddresses, textsAt } from '@nexgile/agent-spec/mail-addresses'
import type { Json, UnreadAddress } from '../contracts/index.ts'

export interface Told {
  instructions: string
  /** Before its first word, and by its tools since then. */
  texts: readonly string[]
  /** All that it has seen is a text here. Otherwise an address can stand in a picture that no program could read, and nobody knows better. */
  isWhole: boolean
}

type Look = (value: Json | undefined) => ReadonlyArray<{ path: string; address: string }>
/** In the input of an action or in an answer: a value that is an address. What a text says around one is for people. */
const asValues: Look = addressesAt
/** In what an agent gives its helper, which knows nothing else and takes each address for a true one: also in the middle of a text. */
export const inTexts: Look = (value) => textsAt(value).flatMap(({ path, text }) => addressesInText(text).map((address) => ({ path, address })))

export class AddressesRead {
  /** Of which addresses it has heard something, by the tool. */
  private readonly heard = new Set<string>()

  constructor(private readonly told: () => Told) {}

  /** Those of `value` that stand in nothing that the agent was told, each once. */
  unreadIn(value: Json | undefined, look = asValues): UnreadAddress[] {
    const all = look(value)
    if (all.length === 0) return []
    const { instructions, texts, isWhole } = this.told()
    if (!isWhole) return []
    const read = new ReadAddresses(instructions, texts)
    const unread = new Map<string, string>()
    for (const { path, address } of all) if (!unread.has(address) && !read.has(address)) unread.set(address, path)
    return [...unread].flatMap(([address, path]) => {
      const near = read.near(address)
      // the company has said how its addresses are made, and one that is a slip of the pen of another one is no such address
      return near.length === 0 && read.isMadeByRule(address) ? [] : [{ path, address, near }]
    })
  }

  /** It has heard what is odd about exactly these addresses. */
  hears(where: string, value: Json | undefined, look = asValues): void {
    this.heard.add(keyOf(where, look(value)))
  }
  hasHeard(where: string, value: Json | undefined, look = asValues): boolean {
    return this.heard.has(keyOf(where, look(value)))
  }
}

const keyOf = (where: string, all: ReturnType<Look>): string => JSON.stringify([where, ...all.map(({ path, address }) => `${path.replace(/\/\d+(?=\/|$)/gu, '')} ${address}`).sort()])

/** What the agent hears in place of the answer of a helper. */
export const unreadForHelper = (unread: readonly UnreadAddress[]): string =>
  `Refused (address_not_read): ${said(unread)} The helper was not asked, because it would take that for a true address. Take each address from where you have read it, sign by sign. When it is right as it is, ask once more in the same way.`

const said = (unread: readonly UnreadAddress[]): string =>
  unread.slice(0, 10).map(({ address, near }) => `Nothing that you have read says "${address}".${near.length === 0 ? '' : ` You have read ${near.map((one) => `"${one}"`).join(' and ')}.`}`).join(' ')

/** What the agent hears about its answer, where no gateway stands between. */
export const unreadInAnswer = (unread: readonly UnreadAddress[]): string =>
  `${unread.slice(0, 10).map(({ path, address, near }) => `${path.slice(1).replaceAll('/', '.')}: nothing that you have read says "${address}".${near.length === 0 ? '' : ` You have read ${near.map((one) => `"${one}"`).join(' and ')}.`}`).join(' ')} Take each address from where you have read it, sign by sign, and never work one out from a name. When you have read none, say so in the way that your answer allows. Then write the whole answer again. What is right as it is stays.`
