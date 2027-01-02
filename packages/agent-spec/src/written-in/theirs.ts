/**
 * What somebody has written themselves, in the answers of systems and in the input of a run, and the language that a system names for them. Two things must
 * not count: what we have written to them, and what a colleague has noted about them. So a text counts only where the record says who wrote it.
 */
import { withoutInvitation } from '../invitations/index.ts'
import { addressesAt, addressIn } from '../mail-addresses/index.ts'
import { splitMail } from '../mail-text/index.ts'
import { writtenIn } from './language.ts'

/** These fields name the writer: everything beside them was written by that one. */
const WRITER = new Set(['from', 'sender', 'author', 'writtenby', 'requester', 'reporter', 'submitter', 'submittedby', 'absender', 'verfasser', 'expediteur', 'remitente', 'mittente', 'afzender', 'remetente', 'nadawca'])
/** These say about whom it is. Only a text that somebody sends in such a record is theirs, and "task" or "note" is not. */
const ABOUT = new Set(['email', 'mail', 'emailaddress', 'mailaddress', 'address', 'replyto', 'phone', 'telephone', 'mobile', 'customer', 'contact', 'person', 'guest', 'client', 'applicant', 'visitor', 'kunde', 'kundin', 'telefon', 'client', 'cliente', 'klant', 'klient'])
const SENT = new Set([
  'text', 'message', 'body', 'content', 'letter', 'question', 'request', 'inquiry', 'enquiry', 'complaint', 'feedback', 'description', 'subject', 'wish', 'details', 'answer', 'reply', 'review', 'claim', 'comment', 'mailtext', 'messagetext', 'nachricht', 'anfrage', 'frage', 'schreiben', 'brief', 'beschreibung', 'anliegen', 'beschwerde', 'betreff', 'antwort',
  'demande', 'lettre', 'sujet', 'mensaje', 'consulta', 'asunto', 'pregunta', 'messaggio', 'richiesta', 'domanda', 'bericht', 'vraag', 'mensagem', 'pergunta', 'wiadomosc', 'pytanie', 'tresc',
])
/** Written by us, whoever the record is about. */
const OF_OURS = new Set(['note', 'notes', 'internalnote', 'internal', 'remark', 'remarks', 'notiz', 'notizen', 'bemerkung', 'bemerkungen', 'hinweis', 'task', 'instruction', 'instructions', 'prompt', 'summary', 'zusammenfassung', 'older', 'head', 'quoted', 'reason', 'template', 'draft', 'entwurf', 'aufgabe', 'auftrag', 'mailwarning'])
const LANGUAGE = new Set(['language', 'lang', 'locale', 'languagecode', 'preferredlanguage', 'correspondencelanguage', 'sprache', 'sprachcode', 'korrespondenzsprache', 'langue', 'idioma', 'lingua', 'taal', 'jezyk'])

const nameOf = (field: string): string => field.normalize('NFD').replace(/[^\p{L}]/gu, '').toLowerCase()
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

/**
 * One sign for a way to somebody: an address in small letters, or the last digits of a telephone number, which one system writes with +48 and the next one
 * with 0. `isBare`: a number alone counts too. Otherwise it can be the number of a person in a system.
 */
export function wayTo(value: unknown, isBare = true): string | null {
  if (typeof value !== 'string') return null
  const address = addressIn(value)
  if (address !== null) return address
  if (!/^\+?[\d\s()/.-]{7,25}$/u.test(value.trim()) || (!isBare && /^[1-9]\d*$/u.test(value.trim()))) return null
  const digits = value.replace(/\D/gu, '')
  return digits.length >= 8 ? `+${digits.slice(-8)}` : null
}
const waysIn = (value: unknown, isBare: boolean): string[] => {
  const [alone, nested] = [wayTo(value, isBare), typeof value === 'object' ? addressesAt(value).map(({ address }) => address) : []]
  return alone === null ? nested : [alone]
}

export interface Around {
  /** To whom the letter goes, as `wayTo` writes them. Null: the action answers something that was read, so everybody counts who is not one of ours. */
  who: ReadonlySet<string> | null
  /** Of the numbers in the action, those that say what it answers: a mail, a ticket, a conversation. */
  numbers?: readonly string[]
  /** What systems call the customer of a ticket or a conversation: a message has only the number of its writer (`customersIn`). */
  customers?: ReadonlySet<string>
  isOurs(way: string): boolean
}
export interface Theirs {
  /** What they have written, without the older mail below it. */
  texts: string[]
  /** What a system says about them: `pl` for "pl-PL". */
  named: string[]
}

interface Writer {
  is: 'them' | 'us' | 'unknown'
  /** The record names them as its writer, and not only as the one it is about. */
  isWriter: boolean
}
/** The fields of a ticket or a conversation that hold the number of its customer. */
const CUSTOMER = new Set(['customer', 'requester', 'person'])
const isNumber = (value: unknown): value is string | number => typeof value === 'number' || (typeof value === 'string' && value !== '' && !/\s/u.test(value))
export function customersIn(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([field, one]) => (CUSTOMER.has(nameOf(field)) && isNumber(one) ? [String(one)] : customersIn(one)))
}

const UNKNOWN: Writer = { is: 'unknown', isWriter: false }

export function theirsIn(value: unknown, { who, numbers = [], customers = new Set(), isOurs }: Around): Theirs {
  const found: Theirs = { texts: [], named: [] }
  const isThem = (ways: readonly string[]): Writer['is'] => (ways.length === 0 ? 'unknown' : who === null ? (ways.some(isOurs) ? 'us' : 'them') : ways.some((way) => who.has(way)) ? 'them' : 'us')
  const writerOf = (fields: ReadonlyArray<readonly [string, unknown]>, before: Writer): Writer => {
    const flag = (names: readonly string[], wanted: boolean): boolean => fields.some(([name, one]) => names.includes(nameOf(name)) && one === wanted)
    // what the public does not see is a note of ours, and so is what a system calls ours
    if (flag(['isfromcustomer', 'ispublic', 'incoming', 'isincoming', 'inbound', 'isinbound'], false) || flag(['isours', 'isinternal', 'internal', 'private', 'isprivate', 'outbound', 'isoutbound', 'outgoing', 'isoutgoing'], true)) return { is: 'us', isWriter: true }
    const ways = (names: ReadonlySet<string>): string[] => fields.filter(([name]) => names.has(nameOf(name))).flatMap(([, one]) => waysIn(one, who !== null))
    const [named, about] = [ways(WRITER), ways(ABOUT)]
    if (named.length > 0) return { is: isThem(named), isWriter: true }
    if (flag(['isfromcustomer'], true) || flag(['isours'], false)) return about.length > 0 ? { is: isThem(about), isWriter: true } : before.is === 'them' || who === null ? { is: 'them', isWriter: true } : before
    const number = customers.size === 0 || who !== null ? undefined : fields.find(([name, one]) => WRITER.has(nameOf(name)) && isNumber(one))?.[1]
    if (number !== undefined) return { is: customers.has(String(number)) ? 'them' : 'us', isWriter: true }
    if (about.length === 0 && who === null && fields.some(([name, one]) => CUSTOMER.has(nameOf(name)) && isNumber(one))) return { is: 'them', isWriter: false }
    return about.length > 0 ? { is: isThem(about), isWriter: false } : before
  }
  const look = (one: unknown, before: Writer): void => {
    if (Array.isArray(one)) return one.forEach((each) => look(each, before))
    if (typeof one !== 'object' || one === null) return
    const fields = Object.entries(one)
    const writer = writerOf(fields, before)
    for (const [field, each] of fields) {
      const name = nameOf(field)
      // who it is, is no text of theirs
      if (OF_OURS.has(name) || (isText(each) && wayTo(each) !== null)) continue
      if (writer.is !== 'them' || !isText(each)) {
        look(each, writer)
        continue
      }
      if (LANGUAGE.has(name)) {
        const code = /^\s*([a-z]{2,3})(?:[-_][a-z\d]{2,8})*\s*$/iu.exec(each)?.[1]?.toLowerCase()
        if (code !== undefined) found.named.push(code === 'nb' || code === 'nn' ? 'no' : code)
      } else if (/\s/u.test(each.trim()) || /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}]{4}/u.test(each)) {
        // the line about an invitation is ours, and English
        if (writer.isWriter || SENT.has(name)) found.texts.push(splitMail(withoutInvitation(each)).text)
      }
    }
  }
  const answered = who === null ? holding(value, new Set(numbers)) : []
  // the one mail that is answered says more than the whole conversation, in which two customers can have written
  for (const one of answered) look(one, UNKNOWN)
  if (found.texts.length === 0 && (who !== null || answered.length > 0)) look(value, UNKNOWN)
  return found
}

/** The records in which one of these numbers stands as a field of its own. */
function holding(value: unknown, numbers: ReadonlySet<string>): object[] {
  if (typeof value !== 'object' || value === null) return []
  const inside = Object.values(value).flatMap((one) => holding(one, numbers))
  return !Array.isArray(value) && Object.values(value).some((one) => (typeof one === 'string' || typeof one === 'number') && numbers.has(String(one))) ? [value, ...inside] : inside
}

/** In which languages they write, those that a system names with them. Empty: nobody can tell. */
export function languagesOf({ texts, named }: Theirs): string[] {
  const whole = texts.map(writtenIn).filter((one) => one !== null)
  // each of them too short to tell, and all of them together are not
  const together = whole.length > 0 || texts.length < 2 ? [] : [writtenIn(texts.join('\n'))].filter((one) => one !== null)
  return [...new Set([...whole, ...together, ...named])]
}
