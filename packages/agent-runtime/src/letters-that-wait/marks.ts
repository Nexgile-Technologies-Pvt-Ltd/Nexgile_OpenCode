/**
 * By what a letter that still waits for its answer is found again, when another agent is about to write to the same person (docs/agents/letters-that-wait.md): the address or the telephone of
 * whoever has written it, and the numbers of an order, an invoice or a customer that stand in it. And the same of what an action is about to do. Pure.
 */
import { asWritten } from '@nexgile/agent-spec/no-reply'
import { beginsWithThanks, isLetterOfThanks } from '../came-again/only-thanks.ts'
import type { Json, JsonObject } from '../contracts/index.ts'
import { knownBy } from '../how-to-reach/letters.ts'
import { type ActionNames, reachedBy } from '../night-rest/reaches.ts'
import { isOurs, wholeLettersOfInput } from '../person-requests/letters.ts'
import { formsIn, formsOf, getsIt, wordsOf, writersIn } from '../said-no/marks.ts'

/** A letter that names more than this is a list. */
const MOST_NUMBERS = 20
const MOST_WRITERS = 10
/** So many people one action writes to, as far as somebody looks for their letters. */
const MOST_REACHED = 2_000

/** A number that means one thing alone. A day, a time and the five digits of a town are in many letters. */
const MEANS_ONE = /^number:(?!(?:19|20)\d{2}(?:0[1-9]|1[0-2])\d{2}$|\d{1,5}$)/u
/** "My customer number is 47110." */
const FIVE = /(?<![\p{L}\p{N}.,])\d{5}(?![\p{L}\p{N}]|[.,]\d)/gu
const NEAR = 30
/** The field says that its number is one of a customer, or of what they have with us. */
const IS_THEIRS: ReadonlySet<string> = new Set([
  'customer', 'customers', 'client', 'clients', 'account', 'member', 'subscriber', 'tenant', 'patient', 'student', 'guest', 'invoice', 'invoices', 'bill', 'order', 'orders', 'contract', 'subscription', 'booking', 'reservation', 'policy', 'claim', 'debt',
  'kunde', 'kunden', 'kundennummer', 'kundennr', 'konto', 'mitglied', 'mieter', 'patienten', 'gast', 'rechnung', 'rechnungen', 'rechnungsnummer', 'rechnungsnr', 'bestellung', 'bestellnummer', 'auftrag', 'auftragsnummer', 'vertrag', 'vertragsnummer', 'abo', 'buchung', 'buchungsnummer', 'reservierung', 'police', 'forderung',
])
/** From whom it goes out, and where an answer to it goes. */
const NOT_THERE = new Set(['from', 'sender', 'author', 'reply', 'source', 'origin', 'mailbox', 'absender', 'von', 'antwort', 'quelle', 'herkunft', 'postfach'])
/** `email: anna@…`, in an action that writes to a customer. */
const REACHES = new Set(['email', 'emails', 'mail', 'mails', 'emailaddress', 'address', 'requester', 'customer', 'contact', 'client', 'guest', 'applicant', 'visitor', 'kunde', 'kundin', 'kontakt', 'ansprechpartner', 'gast', 'phone', 'mobile', 'telephone', 'telefon', 'mobil', 'handy'])

export interface MarksOfLetter {
  /** Each spelling of the address or the telephone of whoever has written it. */
  who: string[]
  numbers: string[]
}
/**
 * Null: it is no letter that waits for an answer. `input`: with what the run begins. `entry`: what its system has said of it, when it came over a ready connection. `from`: what the
 * package says who has written it.
 */
export function marksOfLetter({ input, entry, from }: { input: JsonObject; entry?: JsonObject | undefined; from: string | null }): MarksOfLetter | null {
  const given = (entry ? [input, entry] : [input]).map((one) => asWritten(one))
  if (given.some(isOurs)) return null
  const letters = given.flatMap((one) => wholeLettersOfInput(one))
  if (letters.length === 0 || (entry ? isLetterOfThanks(entry) : beginsWithThanks(input))) return null
  const who = new Set<string>()
  for (const one of given) for (const form of writersIn(one)) who.add(form)
  for (const text of [...letters.flatMap(({ sender }) => sender ?? []), ...(from === null ? [] : [from])]) for (const form of knownBy(text)) if (!form.startsWith('number:')) who.add(form)
  const numbers = new Set<string>()
  const add = (value: Json): void => {
    for (const form of formsIn(value).keys()) if (MEANS_ONE.test(form)) numbers.add(form)
  }
  for (const { rawText } of letters) {
    add(rawText)
    for (const { 0: digits, index } of rawText.matchAll(FIVE)) if (wordsOf(rawText.slice(Math.max(0, index - NEAR), index)).some((word) => IS_THEIRS.has(word))) numbers.add(`number:${digits.replace(/^0+/u, '')}`)
  }
  for (const one of given) for (const { path, value } of leaves(one)) if (isTheirs(path)) for (const form of ofNumber(String(value))) numbers.add(form)
  return who.size + numbers.size === 0 ? null : { who: [...who].slice(0, MOST_WRITERS), numbers: [...numbers].slice(0, MOST_NUMBERS) }
}

export interface MarksOfAction {
  /** Everybody who gets what it sends, each with all spellings. */
  who: string[][]
  /** The numbers of a customer, an order or an invoice in its fields. */
  numbers: string[]
}
/** `input`: with the true values. `isNamed`: the company has written this address into its package. */
export function marksOfAction(names: ActionNames, input: JsonObject, isNamed: (address: string) => boolean = () => false): MarksOfAction {
  const who = new Map<string, string[]>()
  const numbers = new Set<string>()
  const add = (value: string): void => {
    const forms = [...knownBy(value)].filter((form) => !form.startsWith('number:'))
    if (forms.length > 0 && !isNamed(value.toLowerCase())) who.set(forms[0]!, forms)
  }
  const { emails, at } = reachedBy(names, input)
  for (const one of [...emails, ...at.map(({ written }) => written)]) add(one)
  for (const { path, value } of leaves(input)) {
    const words = path.flatMap(wordsOf)
    if (words.some((word) => NOT_THERE.has(word))) continue
    const text = String(value).trim()
    // whoever stands alone in a field is who it is about, and an address in a sentence is not
    if (typeof value === 'string' && !/\s\S+\s/u.test(text) && (getsIt({ path, inList: false }) || words.some((word) => REACHES.has(word)))) for (const kind of ['email', 'phone'] as const) if (typeof formsOf({ kind, is: text }) !== 'string') add(text)
    if (isTheirs(path)) for (const form of ofNumber(text)) numbers.add(form)
  }
  return { who: [...who.values()].slice(0, MOST_REACHED), numbers: [...numbers].slice(0, MOST_NUMBERS) }
}

/** A value that is such a number, and nothing else. */
function ofNumber(text: string): string[] {
  const forms = text.length <= 64 ? formsOf({ kind: 'number', is: text }) : []
  return typeof forms === 'string' ? [] : forms
}
const isTheirs = (path: readonly string[]): boolean => path.flatMap(wordsOf).some((word) => IS_THEIRS.has(word))
/** Every text and every number in a value, with the names of the fields down to it. What stood in the mails before is left out. */
function* leaves(value: Json, path: readonly string[] = []): Generator<{ path: readonly string[]; value: string | number }> {
  if (typeof value === 'string' || typeof value === 'number') yield { path, value }
  else if (Array.isArray(value)) for (const one of value) yield* leaves(one, path)
  else if (value !== null && typeof value === 'object') for (const [name, one] of Object.entries(value)) if (!OLDER.test(name)) yield* leaves(one, [...path, name])
}
const OLDER = /^(?:older|head|history|quoted|previous|thread)$/iu

/** Whether what the work of a letter has sent is an answer to whoever has written it. `who`: the spelling by which they were found. Null: only a number has led there, and then any letter is one. */
export function answersThem(sent: { goesOut: boolean; input: Json }, who: readonly string[] | null): boolean {
  const there = formsIn(sent.input)
  if (who !== null && who.some((form) => there.has(form))) return true
  return sent.goesOut && (who === null || ![...there.keys()].some((form) => form.startsWith('email:')))
}
