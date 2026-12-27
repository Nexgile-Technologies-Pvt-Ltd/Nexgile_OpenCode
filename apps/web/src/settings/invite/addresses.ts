/**
 * The addresses somebody types or pastes into "Invite people": one or many, as a mail program copies them
 * (`Priya Shah <priya.shah@acme.com>; Fischer, Lena <lena@acme.com>`), as a list, or as rows of a sheet with other columns
 * beside the address. Without React.
 */
import { checkInviteEmail } from '../pages/members-model'

export interface InviteAddress {
  email: string
  /** The name that stood beside the address; never sent, only for the picture of their first page. */
  name: string | null
}

/** As many as one press sends: a department. How many an organisation may send is the server's to say (docs/cloud/organisations-and-roles.md#rate-limits). */
export const INVITE_AT_ONCE = 500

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

const atSigns = (line: string) => (line.match(/@/g) ?? []).length

/** One row of a sheet or a CSV file: the one address in it. The cells beside it (a name, a department) are nobody's address. */
function rowOf(line: string): InviteAddress | null {
  const cells = line.split(/[\t;,]/).map(cell => cell.trim().replace(/^"|"$/g, '').trim()).filter(Boolean)
  const emails = cells.map(bare).filter(isAddress)
  if (emails.length !== 1 || atSigns(line) !== 1) return null
  const names = cells.filter(cell => bare(cell) !== emails[0])
  return { email: emails[0]!, name: names.length === 1 ? names[0]! : null }
}

/**
 * The rows of a sheet that was pasted: every line has cells, and most of them one address. A first line without any is the
 * heading. Null for every other text.
 */
function rowsOf(text: string): { found: InviteAddress[]; rest: string } | null {
  const lines = text.split(/\r?\n|\r/).filter(line => line.trim())
  const isSheet = lines.length === 1 ? /\S\t+\S/.test(lines[0]!) : lines.length > 1 && lines.every(line => /[\t;,]/.test(line))
  if (!isSheet || lines.some(line => atSigns(line) > 1)) return null
  const found: InviteAddress[] = []
  const rest: string[] = []
  for (const [index, line] of lines.entries()) {
    const read = rowOf(line)
    if (read) found.push(read)
    else if (index > 0 || atSigns(line) > 0) rest.push(line.trim())
  }
  return found.length * 2 >= lines.length ? { found, rest: rest.join(', ') } : null
}

/** What the text holds: the addresses, and what is none of them, which stays in the field. */
export function readAddresses(text: string): { found: InviteAddress[]; rest: string } {
  const rows = rowsOf(text)
  if (rows) return rows
  const found: InviteAddress[] = []
  const rest: string[] = []
  for (const line of text.split(/[;\n\r\t]+/)) {
    // "Fischer, Lena <lena@acme.com>" is one person, "a@acme.com, b@acme.com" are two
    const isOne = atSigns(line) === 1 && /<[^<>\s]+@[^<>\s]+>/.test(line)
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
  const known = new Set(held.map(({ email }) => email.toLowerCase()))
  for (const one of added) {
    const key = one.email.toLowerCase()
    if (known.has(key)) continue
    known.add(key)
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
