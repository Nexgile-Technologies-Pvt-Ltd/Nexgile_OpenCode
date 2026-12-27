/**
 * The addresses somebody types or pastes into "Invite people": one or many, as a mail program copies them
 * (`Priya Shah <priya.shah@acme.com>; Fischer, Lena <lena@acme.com>`) or as a list. Without React.
 */
import { checkInviteEmail } from '../pages/members-model'

export interface InviteAddress {
  email: string
  /** The name that stood beside the address; never sent, only for the picture of their first page. */
  name: string | null
}

/** As many invitations as one person may send in an hour (docs/cloud/organisations-and-roles.md#rate-limits). */
export const INVITE_AT_ONCE = 20

const isAddress = (text: string) => checkInviteEmail(text) === undefined
const bare = (word: string) => word.replace(/^mailto:/i, '').replace(/^[<("'[]+|[>)"'\],.;:]+$/g, '')

/** One entry of a list: the addresses in it, and the words beside a single one as its name. Null when there is none. */
function entry(text: string): InviteAddress[] | null {
  const words = text.split(/\s+/).map(bare).filter(Boolean)
  const emails = words.filter(isAddress)
  if (emails.length === 0) return null
  const others = words.filter(word => !isAddress(word))
  // something that wants to be an address and is none stays with the person who typed it
  if (others.some(word => word.includes('@'))) return null
  return emails.map(email => ({ email, name: emails.length === 1 && others.length > 0 ? others.join(' ') : null }))
}

/** What the text holds: the addresses, and what is none of them, which stays in the field. */
export function readAddresses(text: string): { found: InviteAddress[]; rest: string } {
  const found: InviteAddress[] = []
  const rest: string[] = []
  for (const line of text.split(/[;\n\r\t]+/)) {
    // "Fischer, Lena <lena@acme.com>" is one person, "a@acme.com, b@acme.com" are two
    const isOne = (line.match(/@/g) ?? []).length === 1 && /<[^<>\s]+@[^<>\s]+>/.test(line)
    for (const part of isOne ? [line] : line.split(',')) {
      if (!part.trim()) continue
      const read = entry(isOne ? part.replace(/^\s*"?([^",<]+),\s*([^"<]+?)"?\s*</, '$2 $1 <') : part)
      if (read) found.push(...read)
      else rest.push(part.trim())
    }
  }
  return { found, rest: rest.join(', ') }
}

/** `added` after `held`: each address once, whatever its case, and not more than fit; `over` are the ones that did not. */
export function withAddresses(held: readonly InviteAddress[], added: readonly InviteAddress[]): { addresses: InviteAddress[]; over: InviteAddress[] } {
  const addresses = [...held]
  const over: InviteAddress[] = []
  for (const one of added) {
    if ([...addresses, ...over].some(({ email }) => email.toLowerCase() === one.email.toLowerCase())) continue
    ;(addresses.length < INVITE_AT_ONCE ? addresses : over).push(one)
  }
  return { addresses, over }
}

/**
 * What to call them on the picture of their first page: the first name beside the address, or the first part of an address
 * such as `priya.shah@`. Null when the address does not say it: a wrong name is worse than none.
 */
export function firstNameOf({ email, name }: InviteAddress): string | null {
  if (name) return name.split(/\s+/)[0]!
  const [local = ''] = email.split('@')
  const first = local.split(/[._-]/)[0]!
  if (first === local || !/^\p{L}{3,}$/u.test(first)) return null
  return first[0]!.toUpperCase() + first.slice(1).toLowerCase()
}

export const domainOf = (email: string): string => email.slice(email.lastIndexOf('@') + 1).toLowerCase()
