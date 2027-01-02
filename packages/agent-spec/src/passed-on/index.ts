/**
 * Anna writes to the one person whom she knows in the company, and Eddie passes her letter on when he is back from his holiday (#2215,
 * docs/agents/passed-on.md). The mail is Eddie's and of today, and the letter in it is Anna's and of 30 November. Pure: what it knows is what stands in the
 * mail. Whoever passes something on can change it, so what it finds is no proof.
 */
import { factsIn } from '../claims/facts.ts'
import { startOf } from '../cut/index.ts'
import { addressesAt, addressesInText, partyOf } from '../mail-addresses/index.ts'
import { type PassedMail, passedIn, splitMail } from '../mail-text/index.ts'
import { fieldsOfMail } from '../no-reply/fields.ts'

export { greetsWriter, type Named } from './greets.ts'

const MOST_READ = 20_000
/** From Eddie to Olivia, and from her to the service. */
const MOST_HANDS = 5
const DEEPEST = 8

export interface PassedOn {
  /** The colleague from whom the mail came, in small letters. */
  by: string
  byName: string | null
  /** What they have written themselves. */
  note: string
  /** Who has written the letter, in small letters. */
  from: string
  name: string | null
  /** The day on which they have sent it, as `2026-11-30`. Two of them: "03/04/2026" can be read in two ways. Empty: nobody can read it. */
  days: string[]
  /** What the letter is called, without "Fwd:". Null: nobody says it. */
  subject: string | null
  /** What they have written. */
  text: string
}

/**
 * The letter of somebody outside that a colleague has passed on. `isOurs`: whether somebody with this address belongs to the company. Left out: only where the mail
 * went from one of its mailboxes to others of its own, and to nobody else. Null: it is no such mail. What a customer passes on, such as an invoice of somebody else, is their own letter.
 */
export function passedOn(mail: unknown, isOurs?: (address: string) => boolean): PassedOn | null {
  const fields = fieldsOfMail(mail)
  if (fields === null || fields.from.length !== 1) return null
  const by = fields.from[0]!
  const others = fields.to.filter((one) => one !== by)
  // a customer who passes on the letter of a supplier can have one of their own colleagues in the copy
  const isInside = others.length > 0 && others.every((one) => partyOf(one) === partyOf(by))
  if (!isInside && !(isOurs?.(by) ?? false)) return null
  const notes: string[] = []
  let inside = insideOf(fields)
  for (let hands = 0; hands < MOST_HANDS; hands++) {
    if (inside === null) return null
    notes.push(inside.note)
    const [from] = addressesInText(inside.head.from ?? '')
    // an answer to somebody who has written has their letter below it too
    if (from === undefined || (isUntitled(fields) && fields.to.includes(from))) return null
    if (partyOf(from) !== partyOf(by) && !(isOurs?.(from) ?? false)) {
      return { by, byName: fields.name, note: notes.filter((note) => note !== '').join('\n\n'), from, name: nameIn(inside.head.from!, from), days: daysIn(inside.head.at ?? ''), subject: inside.head.subject?.trim() || null, text: splitMail(inside.text, inside.head.subject).text }
    }
    inside = passedIn(inside.text, inside.head.subject ?? '')
  }
  return null
}

type Mail = NonNullable<ReturnType<typeof fieldsOfMail>>
/** A package seldom gives on the subject, which says "FW:". Then it is known to whom the mail went, and whose letter stands in it. */
const isUntitled = ({ subject, to }: Mail): boolean => subject.trim() === '' && to.length > 0
const insideOf = (fields: Mail): PassedMail | null => passedIn(startOf(fields.text, MOST_READ), isUntitled(fields) ? 'FW:' : fields.subject)

/** Whether a mail in this value passes another one on, whoever has sent it: also where the addresses are hidden. */
export function holdsPassedOn(value: unknown, depth = DEEPEST): boolean {
  if (typeof value !== 'object' || value === null || depth === 0) return false
  const fields = fieldsOfMail(value)
  return (fields !== null && insideOf(fields) !== null) || Object.values(value).some((one) => holdsPassedOn(one, depth - 1))
}

/** What each of those through whose hands a letter went has written, the letter itself last. Alone: nobody has passed it on. */
export function handsIn(text: string): string[] {
  const all: string[] = []
  let [rest, subject] = [startOf(text, MOST_READ), 'FW:']
  for (let hands = 0; hands < MOST_HANDS; hands++) {
    const inside = passedIn(rest, subject)
    if (inside === null) break
    all.push(inside.note)
    ;[rest, subject] = [inside.text, inside.head.subject ?? '']
  }
  return [...all.filter((note) => note !== ''), rest]
}

/** From whom the mails in this value came that pass another one on, in small letters. Whether these people belong to the company is for somebody who knows them. */
export function passersIn(value: unknown, depth = DEEPEST): string[] {
  if (typeof value !== 'object' || value === null || depth === 0) return []
  const fields = fieldsOfMail(value)
  const own = fields?.from.length === 1 && insideOf(fields) !== null ? [fields.from[0]!] : []
  return [...new Set([...own, ...Object.values(value).flatMap((one) => passersIn(one, depth - 1))])]
}

/** "Miller, Anna <anna@hill.test>", "Anna Miller [mailto:anna@hill.test]" */
function nameIn(from: string, address: string): string | null {
  const name = from.replace(/<[^<>]*>|\[[^[\]]*\]|\([^()]*@[^()]*\)|["'*_]+/gu, ' ').replaceAll(new RegExp(address.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'giu'), ' ').replace(/\s+/gu, ' ').trim()
  const [, last, first] = /^(\p{L}[^,]*), (\p{L}[^,]*)$/u.exec(name) ?? []
  const said = last !== undefined ? `${first} ${last}` : name
  return /^\p{L}[\p{L}\p{M}.'’ -]{1,79}$/u.test(said) && said.split(' ').length <= 6 ? said : null
}

function daysIn(at: string): string[] {
  const dates = factsIn(startOf(at, 100), { hasNames: false }).filter(({ kind }) => kind === 'date')
  const [only] = dates
  return dates.length !== 1 || !only?.year ? [] : only.readings.map((day) => `${only.year}-${day}`)
}
