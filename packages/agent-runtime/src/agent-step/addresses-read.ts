/**
 * The addresses and the telephone numbers that an agent puts into an action or into its answer, held against all that it was told (docs/agents/who-gets-it.md,
 * docs/agents/telephone-numbers.md). A model writes `mara.hil@…` for `mara.hill@…`, or makes up an address from a name and a company, and it puts a country in
 * front of a number that was written without one. The agent hears of it once and mostly puts it right by itself. When it stays with that, the gateway asks a person.
 */
import { addressesAt, addressesInText, ReadAddresses, textsAt } from '@nexgile/agent-spec/mail-addresses'
import { aboutPhone, ReadPhones, wholePhone } from '@nexgile/agent-spec/telephones'
import type { Json, UnreadAddress } from '../contracts/index.ts'
import { phonesAt, phonesInText } from '../night-rest/reaches.ts'
import { howToGoOn, toldOdd } from '../telephones/told.ts'

export interface Told {
  instructions: string
  /** Before its first word, and by its tools since then. */
  texts: readonly string[]
  /** All that it has seen is a text here. Otherwise an address can stand in a picture that no program could read, and nobody knows better. */
  isWhole: boolean
}
/** For an agent whose package reaches telephones. `home`: the country of a number that says none. Null: nobody knows it. */
export interface PhonesHere { home: string | null }

export interface Looked { path: string; address: string; isPhone?: true }
type Look = (value: Json | undefined) => readonly Looked[]
const asPhones = (all: ReadonlyArray<{ path: string; written: string }>): Looked[] => all.map(({ path, written }) => ({ path, address: written, isPhone: true }))
/** In an answer: a value that is an address, or a telephone number in a field for one. What a text says around one is for people. */
const asValues: Look = (value) => [...addressesAt(value), ...asPhones(phonesAt(value, { isNamed: true }))]
/** In the input of an action. Which of the numbers is a telephone, the gateway knows: it knows what the action does with them. */
export const inActions: Look = (value) => [...addressesAt(value), ...asPhones(phonesAt(value))]
/** In what an agent gives its helper, which knows nothing else and takes each address for a true one: also in the middle of a text. */
export const inTexts: Look = (value) => textsAt(value).flatMap(({ path, text }) => [...addressesInText(text).map((address) => ({ path, address })), ...asPhones(phonesInText(text).map((written) => ({ path, written })))])

export class AddressesRead {
  /** What it has heard something about, by the tool: all that stood there, and what it may have meant in the place of it. */
  private readonly heard = new Map<string, Array<{ all: ReadonlySet<string>; people: number }>>()

  /** `phones`: null for an agent that has nothing to do with telephones. Nobody looks at its numbers then. */
  constructor(private readonly told: () => Told, private readonly phones: () => PhonesHere | null = () => null) {}

  /** Those of `value` that stand in nothing that the agent was told, each once. */
  unreadIn(value: Json | undefined, look = asValues): UnreadAddress[] {
    const phones = this.phones()
    const all = look(value).filter(({ isPhone }) => !isPhone || phones !== null)
    if (all.length === 0) return []
    const { instructions, texts, isWhole } = this.told()
    if (!isWhole) return []
    return [...unreadAddresses(all, new ReadAddresses(instructions, texts)), ...(phones === null ? [] : oddPhones(all, instructions, texts, phones))]
  }

  /** It has heard what is odd about these addresses. */
  hears(where: string, value: Json | undefined, look = asValues): void {
    const meant = this.unreadIn(value, look).flatMap(({ path, near }) => near.map((address) => ({ path, address })))
    const there = look(value)
    this.heard.set(where, [...(this.heard.get(where) ?? []), { all: new Set([...there, ...meant].map(placed)), people: peopleIn(there) }])
  }
  /**
   * Whether it has heard all that can be odd about these, also when it has put some of them right since. Where several people get it, another one of them means
   * that other people read the addresses of each other, so that has to be looked at again. One by itself only has to be read.
   */
  hasHeard(where: string, value: Json | undefined, look = asValues): boolean {
    const all = look(value).filter(({ isPhone }) => !isPhone || this.phones() !== null)
    const people = peopleIn(all)
    const unread = people === 1 ? new Set(this.unreadIn(value, look).map(placed)) : null
    const isRead = (one: Looked): boolean => unread !== null && !one.isPhone && !unread.has(placed(one))
    return (this.heard.get(where) ?? []).some((heard) => (people < 2 || people === heard.people) && all.every((one) => heard.all.has(placed(one)) || isRead(one)))
  }
}

function unreadAddresses(all: readonly Looked[], read: ReadAddresses): UnreadAddress[] {
  const unread = new Map<string, string>()
  for (const { path, address, isPhone } of all) if (!isPhone && !unread.has(address) && !read.has(address)) unread.set(address, path)
  return [...unread].flatMap(([address, path]) => {
    const near = read.near(address)
    // the company has said how its addresses are made, and one that is a slip of the pen of another one is no such address
    return near.length === 0 && read.isMadeByRule(address) ? [] : [{ path, address, near }]
  })
}

/** Each place by itself, because only some of them reach a telephone. */
function oddPhones(all: readonly Looked[], instructions: string, texts: readonly string[], { home }: PhonesHere): UnreadAddress[] {
  const phones = all.filter(({ isPhone }) => isPhone)
  if (phones.length === 0) return []
  const read = new ReadPhones(instructions, texts, home)
  const held = new Map([...new Set(phones.map(({ address }) => address))].map((address) => [address, read.holds(address)]))
  return phones.flatMap(({ path, address }): UnreadAddress[] => {
    const { is, near, read: there } = held.get(address)!
    if (is === 'read') return []
    const digits = wholePhone(address, null)
    return [{ path, address, near, phone: { is, country: digits === null ? null : (aboutPhone(digits)?.country ?? null), ...(there !== undefined && { read: there }) } }]
  })
}

const peopleIn = (all: readonly Looked[]): number => new Set(all.flatMap(({ address, isPhone }) => (isPhone ? [] : [address]))).size
/** In a list nothing depends on who comes first. */
const placed = ({ path, address }: Pick<Looked, 'path' | 'address'>): string => `${path.replace(/\/\d+(?=\/|$)/gu, '')} ${address}`

/** What the agent hears in place of the answer of a helper. */
export const unreadForHelper = (unread: readonly UnreadAddress[]): string =>
  `Refused (address_not_read): ${unread.slice(0, MOST_NAMED).map(toldOdd).join(' ')} The helper was not asked, because it would take that for a true ${unread.every(({ phone }) => phone) ? 'number' : 'address'}. ${howToGoOn(unread)} When it is right as it is, ask once more in the same way.`

/** What the agent hears about its answer, where no gateway stands between. */
export const unreadInAnswer = (unread: readonly UnreadAddress[]): string =>
  `${unread.slice(0, MOST_NAMED).map((one) => `${one.path.slice(1).replaceAll('/', '.')}: ${afterColon(toldOdd(one))}`).join(' ')} ${howToGoOn(unread)} When you cannot find it out, say so in the way that your answer allows. Then write the whole answer again. What is right as it is stays.`
const MOST_NAMED = 10
const afterColon = (sentence: string): string => sentence.slice(0, 1).toLowerCase() + sentence.slice(1)
