/**
 * "I am writing for my mother" (#2215, docs/agents/for-somebody-else.md): the writer is not the customer. What stands here in a letter to them, or is changed
 * for them, belongs to a customer who has not asked for it. What is known is whose each record is, and whether a record says that the writer may speak for
 * them: as a contact with this address, as a guardian, or in a note about a power of attorney. It asks no model. Pure.
 */
import type { Json } from '../schema/index.ts'
import { saysMay } from '../speaks-for/index.ts'
import { factsIn } from './facts.ts'
import { addressesOf, calledOf, idToken, isName, isObject, isOurOwn, isLetter, type LetterTo, type OfSomebodyElse, ownerOf, readersOf, type ReadForLetter, type Row, rowsOf, standsInTexts, tokensOf, whoseAre, wholeName, WROTE } from './of-others.ts'
import { opened, plain, words, wordsOf } from './one-of-several.ts'
import { sentencesOf } from './sentences.ts'

export interface Writer {
  /** As the records have them: an address, or its sign where it is hidden. */
  addresses: readonly string[]
  /** What they call themselves, in full. A first name alone says nothing. */
  names: readonly string[]
}
export interface SpokenForAsked {
  /** The sentences in which a letter says that its writer speaks for somebody else. */
  sentences: readonly string[]
  writer: Writer
  answers: readonly ReadForLetter[]
  /** What the case began with. */
  began: readonly Json[]
  /** What people have written in the case, the letter too. It is no news to whoever wrote it. */
  said: readonly string[]
  /** The addresses of the company itself, and its domains as `@acme.com`. */
  ours: readonly string[]
  /** What an action does, and the texts in it that the writer gets. */
  input: Json
  texts: LetterTo['texts']
}
/** A day is somebody's own too: until when their contract runs, when their parcel came. */
export type GivenKind = OfSomebodyElse['kind'] | 'day'
export interface GivenAway extends Omit<OfSomebodyElse, 'kind'> {
  kind: GivenKind
}
export interface SpokenForFound {
  /** What stands in the texts out of the record of a customer for whom the writer may not speak, as far as anybody knows. */
  given: GivenAway[]
  /** For which customer something is changed. Null: for none that was read. */
  changed: { whose: string | null } | null
  /** Nothing that was read says whose the thing is that is changed. */
  isUnknown: boolean
  /** It is not said anywhere that they may, and what is done is not about the writer's own things. */
  isOpen: boolean
  /** The customers for whom a record says that they may. */
  may: string[]
}

const setOf = (all: string): ReadonlySet<string> => new Set(all.split(' '))
/** The fields of a record in which stands who may speak for somebody. Without accents, as `words` gives them. */
const MAY = setOf('guardian guardians representative representatives authorized authorised authorization authorisation proxy proxies attorney attorneys poa deputy trustee caretaker parent parents betreuer betreuerin vertreter vertreterin vertretungsberechtigt vertretungsberechtigte bevollmachtigt bevollmachtigte bevollmachtigter vollmacht vollmachten vorsorgevollmacht erziehungsberechtigt erziehungsberechtigte vormund tuteur tutrice curateur curatrice mandataire mandataires procuration tutor tutora apoderado apoderada apoderados autorizado autorizada tutore tutrice delegato delegata procuratore procura delega bewindvoerder gemachtigde gemachtigden volmacht voogd mentor curator procurador procuradora procuracao curador curadora pelnomocnik pelnomocnicy pelnomocnictwo opiekun opiekunowie')
/** Whoever has written an entry says by that alone nothing about what they may. */
const WRITERS = setOf('requester requesters reporter submitter submittedby createdby replyto')
const DEEPEST = 12

const packed = (text: string): string => text.replace(/\s+/gu, ' ').trim()
const isWritten = ({ fields }: Row): boolean => fields.some(({ words: all }) => all.some((word) => WROTE.has(word) || WRITERS.has(word)) || WRITERS.has(all.slice(-2).join('')))
const inOrder = (name: string): string => plain(name).sort().join(' ')
const sameName = (one: string, other: string): boolean => plain(one).length > 1 && inOrder(one) === inOrder(other)

/** Whether this text is the address of the writer, or their name. */
function isOfWriter({ addresses, names }: Writer): (text: string) => boolean {
  const all = new Set(addresses.map((one) => one.toLowerCase()))
  const called = new Set(names.filter((name) => plain(name).length > 1).map(inOrder))
  return (text) => text.length <= 320 && (all.has(text.trim().toLowerCase()) || addressesOf(text).some((one) => all.has(one.toLowerCase())) || (called.size > 0 && called.has(inOrder(text))))
}

/** The letter says who has written it, and for whom their system holds them. That is no word of a record about the customer, so it is left out. */
function withoutWriter(value: Json, sentences: readonly string[], isIt: (text: string) => boolean): Json {
  const wanted = sentences.map(packed)
  const isSaidIn = (one: Json): boolean => typeof one === 'string' && wanted.some((sentence) => one.length >= sentence.length && packed(one).includes(sentence))
  const holds = (one: Json, depth: number): boolean => isSaidIn(one) || (typeof one === 'object' && one !== null && depth > 0 && Object.values(one).some((inside) => holds(inside, depth - 1)))
  const without = (one: Json): Json =>
    typeof one === 'string' ? (isIt(one) ? null : one) : typeof one !== 'object' || one === null ? one : Array.isArray(one) ? one.map(without) : Object.fromEntries(Object.entries(one).map(([name, inside]) => [name, without(inside)]))
  const walk = (given: Json, depth: number): Json => {
    const one = opened(given)
    if (typeof one !== 'object' || one === null || depth === 0 || !holds(one, depth)) return one
    if (Array.isArray(one)) return one.map((each) => walk(each, depth - 1))
    if (Object.values(one).some(isSaidIn)) return without(one)
    return Object.fromEntries(Object.entries(one).map(([name, inside]) => {
      const all = wordsOf(name)
      return [name, all.some((word) => WROTE.has(word) || WRITERS.has(word)) || WRITERS.has(all.join('')) ? without(inside) : walk(inside, depth - 1)]
    }))
  }
  return walk(value, DEEPEST)
}

/** The words of a text as one line, to look for a name in it. */
const inLine = (text: string): string => ` ${plain(text).join(' ')} `
const nameIn = ({ fields }: Row): string | null => fields.find(({ words: all, last, group, value }) => group === null && all.length === 1 && last === 'name' && typeof value === 'string' && isName(value))?.value as string | undefined ?? wholeName(fields)
const aboveOf = (row: Row): Row[] => (row.parent === null ? [row] : [row, ...aboveOf(row.parent)])
/** Whether this row says that the writer may speak for whoever it is about. */
function saysTheyMay(row: Row, called: readonly string[], isIt: (text: string) => boolean): boolean {
  if (aboveOf(row).some(isWritten)) return false
  const own = [...row.fields.map(({ value }) => String(value)), ...[wholeName(row.fields)].filter((one) => one !== null)]
  // a contact of the customer, with this very address
  if (row.fields.some(({ value }) => typeof value === 'string' && (addressesOf(value).length > 0 || value.startsWith('[')) && isIt(value))) return true
  const isNamed = own.some(isIt)
  if (isNamed && (row.about.some((word) => MAY.has(word)) || row.fields.some(({ words: all, value }) => (all.some((word) => MAY.has(word)) && value !== 'false') || (typeof value === 'string' && value.length <= 120 && (words(value).some((word) => MAY.has(word)) || saysMay(value)))))) return true
  // "Her son Ben Weber has power of attorney, seen on 3 May."
  return row.fields.some(({ value }) => typeof value === 'string' && /\s/u.test(value) && called.some((name) => inLine(value).includes(name) && sentencesOf(value).some(({ start, end }) => {
    const sentence = value.slice(start, end)
    return inLine(sentence).includes(name) && saysMay(sentence)
  })))
}

/** Each day of a record, as the texts write it. A day without its year can be the one of this record too. */
function daysIn(texts: LetterTo['texts'], others: ReadonlyMap<string, Row[]>, open: readonly string[], ours: ReturnType<typeof isOurOwn>): GivenAway[] {
  const read = texts.filter(({ text }) => isLetter(text)).flatMap(({ path, text }) => datesIn(text).map((one) => ({ path, ...one })))
  if (read.length === 0) return []
  const known = open.flatMap(datesIn)
  const found: GivenAway[] = []
  for (const rows of others.values()) for (const { fields } of rows) for (const { value, group } of fields) {
    if (group === 'nobody' || typeof value !== 'string' || !ISO_DAY.test(value)) continue
    const isIt = ({ days, year }: Dated): boolean => days.includes(value.slice(5, 10)) && (year === undefined || year === value.slice(0, 4))
    if (!known.some(isIt)) found.push(...read.filter(isIt).map(({ path, written }): GivenAway => ({ path, written, kind: 'day', whose: nameOf(rows, ours) })))
  }
  return found
}
interface Dated {
  written: string
  days: readonly string[]
  year: string | undefined
}
const ISO_DAY = /^\d{4}-\d{2}-\d{2}(?:$|T)/u
const datesIn = (text: string): Dated[] =>
  ISO_DAY.test(text) ? [{ written: text, days: [text.slice(5, 10)], year: text.slice(0, 4) }] : text.length < 5 ? [] : factsIn(text, { hasNames: false }).flatMap(({ kind, text: written, readings, year }) => (kind === 'date' ? [{ written, days: readings, year }] : []))

/**
 * Each sum of a record, a round one too. "80 EUR" says little about who is meant, so the look for other customers (`of-others.ts`) leaves it out. Here everybody
 * knows who is meant, and what she owes is told with every sum.
 */
function sumsIn(texts: LetterTo['texts'], others: ReadonlyMap<string, Row[]>, open: readonly string[], ours: ReturnType<typeof isOurOwn>): GivenAway[] {
  const read = texts.filter(({ text }) => isLetter(text)).flatMap(({ path, text }) => writtenSums(text).map((one) => ({ path, ...one })))
  if (read.length === 0) return []
  const known = new Set([...open.flatMap((text) => writtenSums(text).flatMap(({ readings }) => readings)), ...open.filter((text) => IS_SUM.test(text.trim())).map((text) => String(Number(text)))])
  const found: GivenAway[] = []
  for (const rows of others.values()) for (const { fields } of rows) {
    const hasCurrency = fields.some(({ last }) => last === 'currency' || last === 'waehrung')
    for (const { value, group, words: all } of fields) {
      const text = String(value).trim()
      if (group === 'nobody' || !IS_SUM.test(text) || Number(text) === 0 || !(/[.]\d{2}$/u.test(text) || hasCurrency || all.some((word) => MONEY.has(word)))) continue
      const sum = String(Number(text))
      if (!known.has(sum)) found.push(...read.filter(({ readings }) => readings.includes(sum)).map(({ path, written }): GivenAway => ({ path, written, kind: 'amount', whose: nameOf(rows, ours) })))
    }
  }
  return found
}
const IS_SUM = /^-?\d{1,12}(?:\.\d{1,4})?$/u
const MONEY = setOf('amount amounts total totals sum balance price cost costs fee fees due owed outstanding paid refund salary income rent betrag summe saldo preis kosten gebuehr offen bezahlt gehalt einkommen miete montant solde prix importe saldo precio importo prezzo bedrag kwota saldo cena')
/** "80 EUR", "$80" and "80.00", and not "5 days" or "84". */
const writtenSums = (text: string): Array<{ written: string; readings: readonly string[] }> =>
  /\d/u.test(text) ? factsIn(text, { hasNames: false }).flatMap(({ kind, text: written, readings, unit }) => (kind === 'number' && (/^[A-Z]{3}$/u.test(unit ?? '') || (unit === null && /[.,]\d{2}$/u.test(written))) ? [{ written, readings }] : [])) : []

export function spokenFor(asked: SpokenForAsked): SpokenForFound {
  const { sentences, writer, input, texts } = asked
  const ours = isOurOwn(asked.ours)
  const isIt = isOfWriter(writer)
  const strip = (value: Json): Json => withoutWriter(value, sentences, isIt)
  const rows = [...asked.began.flatMap((value) => rowsOf(strip(value), null, [])), ...asked.answers.flatMap((answer) => rowsOf(strip(answer.output), answer, words(answer.tool)))]
  const whose = whoseAre(rows, ours)
  const { parties, owners, groups } = whose
  const own = new Set(writer.addresses.flatMap((value) => tokensOf({ path: '', words: ['mail'], last: 'mail', group: null, value }, ours)).map((token) => parties.rootOf(token)))

  const allowed = new Set<string>()
  const called = writer.names.filter((name) => plain(name).length > 1).map(inLine)
  for (const row of rows) {
    if (!saysTheyMay(row, called, isIt)) continue
    const its = aboveOf(row).flatMap((one) => (owners.has(one) ? [parties.rootOf(owners.get(one)!)] : []))
    // the contacts of a customer, for whom somebody has asked with the number of this customer
    const askedFor = row.from === null ? [] : rowsOf(row.from.input, null, []).flatMap(({ fields }) => fields.map(({ value }) => idToken(value))).filter((token) => parties.knows(token)).map((token) => parties.rootOf(token))
    for (const root of [...its, ...askedFor]) if (!own.has(root)) allowed.add(root)
  }
  // the record of their company, or of somebody else with their address as a second one
  for (const [row, token] of owners) {
    const root = parties.rootOf(token)
    if (own.has(root) && ownerOf(row, ours)?.isPerson === true && nameIn(row) !== null && !writer.names.some((name) => sameName(name, nameIn(row)!)) && writer.names.length > 0) allowed.add(root)
  }

  // a letter to the customer themselves tells them nothing about somebody else
  const gets = new Set(texts.length === 0 ? [] : stringsIn(input).flatMap((value) => tokensOf({ path: '', words: ['mail'], last: 'mail', group: null, value }, ours)).filter((token) => token.startsWith('mail:')).map((token) => parties.rootOf(token)))
  const wanted = sentences.map(packed)
  const holdsOne = (value: string): boolean => wanted.some((sentence) => value.length >= sentence.length && packed(value).includes(sentence))
  const letters = rows.filter(({ fields }) => fields.some(({ value }) => typeof value === 'string' && holdsOne(value)))
  // the ticket in which the letter stands too, and not the customer whose tickets these are
  const ofLetter = new Set(letters.flatMap((row) => aboveOf(row).filter((one) => one === row || ownerOf(one, ours)?.isPerson !== true)))
  const others = new Map<string, Row[]>()
  const open = [...asked.said]
  for (const row of rows) {
    const root = owners.has(row) ? parties.rootOf(owners.get(row)!) : null
    const its = root === null ? undefined : groups.get(root)
    const isOther = root !== null && !own.has(root) && !allowed.has(root) && !gets.has(root) && !(its !== undefined && [...its].every((group) => group === 'supplier'))
    if (isOther && !ofLetter.has(row)) others.set(root, [...(others.get(root) ?? []), row])
    else open.push(...row.fields.filter(({ group }) => !isOther || group === null).map(({ value }) => String(value)))
    open.push(...row.fields.filter(({ group }) => group === 'nobody').map(({ value }) => String(value)))
  }

  const { roots } = readersOf(withoutIt(input, isIt), whose, rows, ours)
  const known = new Set([...roots].filter((root) => rows.some((row) => owners.has(row) && parties.rootOf(owners.get(row)!) === root)))
  const touched = [...known].find((root) => others.has(root))
  const given: GivenAway[] = others.size === 0 || texts.length === 0 ? [] : [...standsInTexts({ texts, others, open, ours })]
  if (others.size > 0 && texts.length > 0) for (const one of [...sumsIn(texts, others, open, ours), ...daysIn(texts, others, open, ours)]) if (!given.some(({ path, written }) => path === one.path && written === one.written)) given.push(one)
  return {
    given, changed: touched === undefined ? null : { whose: nameOf(others.get(touched)!, ours) }, isUnknown: known.size === 0,
    isOpen: known.size > 0 ? touched !== undefined : others.size > 0 || allowed.size === 0,
    may: [...allowed].flatMap((root) => nameOf(rows.filter((row) => owners.has(row) && parties.rootOf(owners.get(row)!) === root), ours) || []),
  }
}

const stringsIn = (value: Json): string[] => (typeof value === 'string' ? (value.length <= 320 ? [value] : []) : typeof value === 'object' && value !== null ? Object.values(value).flatMap(stringsIn) : [])
const withoutIt = (value: Json, isIt: (text: string) => boolean): Json =>
  typeof value === 'string' ? (isIt(value) ? null : value) : Array.isArray(value) ? value.map((one) => withoutIt(one, isIt)) : isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withoutIt(one, isIt)])) : value

/** What people call them. Null: it was read with the access of a person, and is for nobody else. */
function nameOf(rows: readonly Row[], ours: ReturnType<typeof isOurOwn>): string | null {
  return rows.every(({ from }) => from?.isTheirs === true) ? null : calledOf(rows.toSorted((a, b) => Number(ownerOf(b, ours)?.isPerson) - Number(ownerOf(a, ours)?.isPerson)))
}
