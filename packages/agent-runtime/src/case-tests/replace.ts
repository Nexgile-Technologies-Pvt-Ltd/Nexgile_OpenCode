/**
 * Puts made-up data in place of the data of real people (QUA-3): the same value gets the same made-up one everywhere, also in another spelling,
 * inside of files and in the answers of systems and people. What the content checks find is only the beginning: each value is then looked for in
 * every text again. Numbers of customers and orders go by the names of their fields, and all dates move together (`dates.ts`).
 */
import type { Reading } from '@nexgile/agent-spec/orders'
import { CONTENT_MEANINGS, isOpened, type Json } from '../contracts/index.ts'
import { datesIn, type Day, dayNumber, movedBy, type Order } from './dates.ts'
import type { Finder } from './finder.ts'
import { cardLike, ibanLike, ipLike, macLike, madeHouse, madeStreet, madePhone, madeTown, madeWord, numberLike, partsOfAddress, phoneAs, placeLike, ssnLike, uuidLike } from './made-up.ts'
import { mapTexts, type Piece, type Place, placesOf, plainText, type ReplacedKind, withPlaces } from './marks.ts'
import { casedAs, DESKS, MadeUpNames, nameInMailbox, wordsOfName } from './names.ts'
import { asRead } from './as-read.ts'
import { isNumberField, isPerhapsCount, isSecretField, isWordForThing, numbersIn, passwordsIn, phonesIn, wordsOfField } from './numbers.ts'
import { SharedValues } from './shared.ts'
import { type ValueAt, valuesIn } from './written.ts'
import { compactOf, domainPattern, emailPattern, fold, numberPattern, phoneOf, phonePattern, quoted, wordPattern } from './spelling.ts'

export interface Known {
  kind: ReplacedKind
  value: string
}

export interface ReplacerState {
  pieces: Piece[]
  /** Everything of which the case has its own made-up value: words of names, streets, towns, numbers, domains. */
  names: Array<[string, { made: string; as: 'given' | 'family' }]>
  counts: Record<string, Record<string, number>>
  phones: Array<[number, string]>
  /** By how many days all dates move. Null: they stay, because a date of the package leaves no room. */
  days: number | null
  order: Order
  near: Day
  /** The language in which the case is written. Not there in what was kept before this was known. */
  language?: string | null
}

export interface ReplacerOptions extends Omit<ReplacerState, 'pieces' | 'names' | 'counts' | 'phones'>, Partial<Pick<ReplacerState, 'pieces' | 'names' | 'counts' | 'phones'>> {
  find: Finder
  /** Whether a value stands in the package itself, such as the address of the company in what an agent is told. Then it is no secret of a case, and what the package compares with has to stay. */
  isInPackage(value: string): boolean
  /** Whether the package writes a word in small letters, as in `check the lamp`: then it is no name where a letter does so too. Without accents. */
  isWordOfPackage?(word: string): boolean
  /** What this case has together with the others of its set. Left out: it stands alone. */
  shared?: SharedValues
}

/** A value that the content checks have looked through, and what they found there. */
export interface Looked {
  known: readonly Known[]
  /** Whether a value stands in the made-up case already. Null: the text is one of the real case. */
  madeUp: ((text: string) => boolean) | null
  checked: Awaited<ReturnType<Finder>>
  texts: ReadonlyArray<{ real: string; isNumber: boolean; as: Reading; fields: readonly string[] }>
  /** For each text. `read`: without the signs of HTML, JSON and mails. */
  found: ReadonlyArray<ReadonlyArray<ValueAt & { read: string }>>
  names: ReadonlyArray<{ real: string; before: string }>
  /** Names that a mailbox or the end of a letter says, as a whole. */
  whole: readonly string[]
}

/** They name nobody, and many people have one there. */
const MAILBOXES_OF_ALL = /^(?:gmail|googlemail|gmx|web|outlook|hotmail|live|icloud|me|yahoo|aol|t-online|freenet|proton|protonmail|mail|posteo|arcor|orange|wanadoo|free|libero|virgilio|telefonica)\.[a-z.]{2,6}$/i
/** Names that are words too: they are looked for only with a capital letter. */
const ALSO_A_WORD = new Set(
  'alt arm art bach bad bank bath baum berg best bill bob bon brand braun breit brown burger busch chance chase christian dean dick drew ein eden engel essen faith feld fest frank frei freund fuchs gene gold grace grand grant green gross grube gut guy hahn halle hart herz hof hope hull hunt jack jahn joy jung kaiser kern king klar klein klug koch kraft kranz krug kurz lang lange le leblanc licht long luz mark may melle miles mobile nagel neu nice not ort pat paz petit price reading rich richter ritter rob rojo rose roth rey sand scholz schmal schnell schwarz short sommer stark stein sol stone sue ted tom vogel wagner wahl wald weber weg weil weiss white wild will winter wolf wood young'.split(' '),
)
const MONTHS_TOO = new Set('januar februar marz april mai may juni june juli july august jan jun jul'.split(' '))
/** `the lamp` is a lamp, also when somebody has the name Lamp. */
const BEFORE_A_WORD = /(?<!\p{L})(?:the|an?|this|that|these|my|your|our|no|der|die|das|den|dem|des|eine?[mnrs]?|kein|meine?|ihre?|la|le|les|une?|el|los|las|una?|il|lo)\s$/iu
/** The names of these are names of things. */
const THING = /^(?:article|artikel|product|produkt|material|model|modell|category|kategorie|tariff|tarif|plan|currency|country|status|brand|marke|department|abteilung|warehouse|lager|unit|color|colour|farbe)s?$/
/** What stands there alone is one: `Lamp`. In `Sofa for Petra Klein` somebody is named. */
const SAYS_WHAT_IT_IS = /^(?:description|beschreibung|bezeichnung|designation|descripcion|descrizione|omschrijving)$/
const isMeaning = (kind: ValueAt['kind']): boolean => (CONTENT_MEANINGS as readonly ValueAt['kind'][]).includes(kind)
const isThingAlone = (fields: readonly string[], text: string): boolean => /^\s*[\p{L}\p{M}-]+\s*$/u.test(text) && SAYS_WHAT_IT_IS.test(wordsOfField(fields.at(-1) ?? '').at(-1) ?? '')
const isNameOfThing = (fields: readonly string[]): boolean => fields.some((field) => wordsOfField(field).some((word) => THING.test(word)))
const isFamilyName = (fields: readonly string[]): boolean => /(?:last|family|sur|second|nach|familien|zu)[ _-]?name|^nom(?:_de_famille)?$|^apellidos?$|^cognome$|^achternaam$/i.test(fields.at(-1) ?? '')
const NO_LETTER_BEFORE = '(?<![\\p{L}\\p{M}])'
const NO_LETTER_BEHIND = '(?![\\p{L}\\p{M}])'
const WORDS_FOR_NUMBERS = 'no|nr|n[°º]|number|nummer|num|numéro|número|numero|id|customer|client|cliente|kunden?|order|pedido|commande|bestellung|auftrag|invoice|rechnung|facture|factura|ticket|case|fall|member|mitglied|patient|account|konto|letter|brief|request|claim|booking|buchung|contract|vertrag|policy|police|parcel|shipment|sendung'
const NOT_IN_A_NUMBER = ['(?<![\\p{L}\\p{N}]|\\p{N}[.,])', '(?![\\p{L}\\p{N}]|[.,]\\p{N})'] as const
const BETWEEN_NAMES = "[\\s_.,'’·-]{0,3}"
const BETWEEN_INITIAL = '[\\s_.-]{0,2}'

/** The names in these texts of which somebody has made this address: both words with a capital, one behind the other. */
function namesLikeMailbox(email: string, texts: readonly string[]): string[] {
  const words = nameInMailbox(email.slice(0, email.lastIndexOf('@')))
  if (!words) return []
  const [a, b] = words.map((word) => wordPattern(fold(word))) as [string, string]
  const pair = new RegExp(`${NO_LETTER_BEFORE}(?:${a},? ${b}|${b},? ${a})${NO_LETTER_BEHIND}`, 'giu')
  return texts.flatMap((text) => [...text.matchAll(pair)].map(([name]) => name)).filter((name) => wordsOfName(name).length === 2 && wordsOfName(name).every((word) => /^\p{Lu}/u.test(word)))
}

/** As long as a number of a program can be without losing a digit. */
const WHOLE = /^\d{1,15}$/
/** The digits in the spelling of the real number: `47 11`. */
const digitsAs = (real: string, digits: string): string => {
  let at = 0
  return real.replace(/\d/g, () => digits[at++] ?? '')
}

interface Matcher {
  /** What has to stand in a text without its accents, blanks and signs, or it is not looked at. */
  needle: string
  pattern: RegExp
  /** The piece for what was found. Null: it is something else that only looks the same. */
  put(text: string, match: RegExpExecArray | RegExpMatchArray, isNameOfThing: boolean): number | null
  /** The piece for the part of it that nobody had found: `+49` or `P.` before a value that has one already. */
  rest(text: string): number
}

/** With `(at)` and `(dot)` in between, the rest of an address is not together. */
const longestWord = (text: string): string => text.split(/[^\p{L}\p{N}]+/u).map(squashed).toSorted((a, b) => b.length - a.length)[0] ?? ''
const squashed = (text: string): string => fold(text).replace(/[^\p{L}\p{N}]/gu, '')

export class CaseReplacer {
  readonly pieces: Piece[]
  private readonly places = new Map<string, number>()
  private readonly names: MadeUpNames
  /** The made-up number of each phone, without its country. */
  private readonly phones: Map<number, string>
  private readonly counts: Map<string, Map<string, number>>
  /** The words of the case, without accents: no made-up value is one of them. */
  private readonly own: Set<string>
  readonly shared: SharedValues
  private matchers: Matcher[] = []
  private readonly matched = new Set<string>()
  /** Made-up numbers in the order of the real ones: a workflow takes the letters after the last one. */
  private readonly inOrder = new Map<string, string>()
  /** Whose each made-up number is. */
  private readonly owners: Map<string, string>

  constructor(private readonly options: ReplacerOptions) {
    this.shared = options.shared ?? new SharedValues([{ names: options.names ?? [], counts: options.counts ?? {}, phones: options.phones ?? [] }])
    this.own = this.shared.own
    this.owners = this.shared.owners
    this.pieces = [...(options.pieces ?? [])]
    for (const [index, { kind, real, made }] of this.pieces.entries()) {
      this.places.set(`${kind}\n${real}`, index)
      this.owners.set(`${kind}\n${made}`, keyOf(kind, real))
      if (kind === 'id') this.shared.forms.learn(real)
      if (kind === 'id' && WHOLE.test(real)) {
        this.inOrder.set(real, made)
        this.shared.inOrder.set(real, made)
      }
    }
    this.names = new MadeUpNames(options.names, undefined, this.shared.names)
    this.phones = new Map(options.phones)
    this.counts = new Map(Object.entries(options.counts ?? {}).map(([kind, all]) => [kind, new Map(Object.entries(all))]))
    for (const { kind, real } of this.pieces) this.lookFor({ kind, value: real })
  }

  get state(): ReplacerState {
    const { days, order, near, language = null } = this.options
    return { pieces: this.pieces, names: [...this.names.words], phones: [...this.phones], counts: Object.fromEntries([...this.counts].map(([kind, all]) => [kind, Object.fromEntries(all)])), days, order, near, language }
  }

  /** The value with marks. `known`: values that belong to people of the case, wherever they stand. */
  async replace(value: Json, known: readonly Known[] = [], signal?: AbortSignal): Promise<Json> {
    return (await replaceTogether([{ replacer: this, looked: await this.look(value, known, null, signal) }]))[0]!
  }

  /**
   * What a person types who looks at the made-up case. They write the names, numbers and dates that they see there, and those stay; what they still
   * know of the real one is replaced.
   */
  async typed(value: Json, signal?: AbortSignal): Promise<Json> {
    const names = new Set(this.names.words.values().map(({ made }) => fold(made)))
    const values = new Set(this.pieces.map(({ made }) => fold(made)))
    const looked = await this.look(value, [], (text) => {
      const words = wordsOfName(text)
      return values.has(fold(text)) || (words.length > 0 && words.every((word) => names.has(fold(word))))
    }, signal)
    return (await replaceTogether([{ replacer: this, looked }]))[0]!
  }

  /** The first of four steps, which `replaceTogether` goes on with: what the content checks find in a value. */
  async look(value: Json, known: readonly Known[] = [], madeUp: Looked['madeUp'] = null, signal?: AbortSignal): Promise<Looked> {
    const isMadeUp = madeUp ?? (() => false)
    const plain = mapTexts(value, (text) => plainText(text))
    const texts: Array<{ real: string; isNumber: boolean; as: Reading; fields: readonly string[] }> = []
    const asItReads = mapTexts(plain, (text, fields) => {
      const as = asRead(text)
      texts.push({ real: text, isNumber: false, as, fields })
      for (const word of as.read.match(/[\p{L}\p{N}]{3,}/gu) ?? []) this.own.add(fold(word))
      if (text.length < 60 && /\d/.test(text)) this.own.add(fold(text))
      return as.read
    }, (n, fields) => (texts.push({ real: String(n), isNumber: true, as: asRead(String(n)), fields }), n))
    const checked = await this.options.find(asItReads, signal)
    /** `read`: without the signs of HTML, JSON and mails. */
    const found: Array<Looked['found'][number]> = []
    mapTexts(checked.value, (text) => {
      const { as, fields, real } = texts[found.length]!
      const all = valuesIn(as.read, text, checked.values).filter(({ kind }) => !(isMeaning(kind) && (isNameOfThing(fields) || isThingAlone(fields, real))))
      found.push(all.map((one) => ({ ...one, read: as.read.slice(one.start, one.end), start: as.startOf(one.start), end: as.endOf(one.end) })))
      return text
    }, (n) => (found.push([]), n))

    // the longest names first: `Petra Klein` says which word of `Klein` is which
    const names: Array<{ real: string; before: string }> = known.filter(({ kind }) => kind === 'name').map(({ value: real }) => ({ real, before: '' }))
    for (const [index, all] of found.entries()) {
      const { real, fields } = texts[index]!
      for (const { kind, sign, start, read } of all) if (kind === 'name' && checked.values.has(sign) && !isMadeUp(read)) names.push({ real: read, before: isFamilyName(fields) ? 'Family' : real.slice(Math.max(0, start - 20), start) })
    }
    // `Petra Geld` reads like money, and `petra.geld@…` says that it is somebody
    const whole = found.flatMap((all, index) => all.flatMap(({ kind, read, end }) => {
      if (isMadeUp(read)) return []
      if (kind === 'email') return namesLikeMailbox(read, texts.map(({ as }) => as.read))
      // `Kind regards, Petra Geld` at the end of a line
      const [behind] = kind === 'name' && wordsOfName(read).length === 1 ? (/^ \p{Lu}[\p{L}\p{M}'’-]+(?=\s*(?:$|[\n,;<(]))/u.exec(texts[index]!.real.slice(end)) ?? []) : []
      return behind && !isMadeUp(behind.trim()) && wordsOfName(`${read}${behind}`).length === 2 ? [`${read}${behind}`] : []
    }))
    names.push(...whole.map((real) => ({ real, before: '' })))
    return { known, madeUp, checked, texts, found, names: names.filter(({ real }) => !this.options.isInPackage(real)), whole }
  }

  /** The second step: whose name each word is, and which country a phone is of. */
  learn({ names, found, madeUp }: Looked): void {
    for (const { real, before } of longestFirst(names)) this.names.learn(real, before)
    for (const read of phonesWithCountry(found)) if (!madeUp?.(read)) this.phoneFor(read)
  }

  /** The third: marks in the place of what was found. The whole numbers of fields that are left are given back, because those of all cases are numbered together. */
  mark({ checked, texts, found, madeUp }: Looked): { marked: Json; numbers: string[] } {
    const isMadeUp = madeUp ?? (() => false)
    let at = 0
    const withFound = (): Json => {
      const { real, isNumber } = texts[at]!
      const places: Place[] = []
      for (const { kind, sign, start, end, read } of found[at++]!) {
        // the sign of a value that the case hid: nobody here knows what it was, and nobody has to
        if (isOpened(kind)) continue
        if (checked.values.has(sign) && kind !== 'secret' && (this.options.isInPackage(read) || isMadeUp(read))) continue
        places.push({ start, end, piece: this.asWritten(this.piece(kind, read, isNumber && start === 0 && end === real.length), real.slice(start, end)) })
      }
      return places.length === 0 && isNumber ? Number(real) : withPlaces(real, places)
    }
    const marked = mapTexts(checked.value, withFound, withFound)
    const isOpen = this.isOpen(madeUp)
    this.learnForms(marked, isOpen)
    return { marked, numbers: this.wholeNumbers(marked, isOpen) }
  }

  /** Whether a text that looks like a number can be one of a case. */
  private isOpen(madeUp: Looked['madeUp']): (text: string) => boolean {
    return (text) => !this.options.isInPackage(text) && !madeUp?.(text) && datesIn(text, this.options).length === 0
  }

  /** The last one: numbers, dates, and every value that is known now in all other texts. */
  finish({ known, madeUp, texts, whole }: Looked, began: { marked: Json; numbers: readonly string[] }): Json {
    const isOpen = this.isOpen(madeUp)
    for (const real of began.numbers) {
      const made = this.shared.inOrder.get(real)
      if (made !== undefined) this.inOrder.set(real, made)
    }
    let marked = this.numbersOfFields(began.marked, isOpen)
    const phones = texts.flatMap(({ as }) => phonesIn(as.read).filter(isOpen)).map((value) => ({ kind: 'phone' as const, value }))
    for (const one of [...known, ...whole.map((value) => ({ kind: 'name' as const, value })), ...phones, ...this.pieces.map(({ kind, real }) => ({ kind, value: real }))]) this.lookFor(one)
    marked = this.lookThrough(marked)
    return this.moveDates(marked, madeUp)
  }

  /** A value with marks once more, for what this case has learned since. */
  lookAgain(value: Json): Json {
    return this.lookThrough(value)
  }

  /** Something that a person marked, replaced in every place. False: it does not stand there any more. */
  byHand(value: Json, text: string): { value: Json; isThere: boolean } {
    const real = plainText(text).trim()
    if (real === '') return { value, isThere: false }
    const kind: ReplacedKind = real.includes('@') ? 'email' : 'by_hand'
    const before = JSON.stringify(value)
    this.lookFor({ kind, value: real })
    const put = (one: string) => this.piece(kind, one)
    // and exactly what was marked, also when it is short
    const exact: Matcher = { needle: '', pattern: new RegExp(real.split(/\s+/).map(quoted).join('\\s+'), 'gu'), put, rest: put }
    const out = mapTexts(this.lookThrough(value), (one) => this.through(one, [exact]))
    return { value: out, isThere: JSON.stringify(out) !== before }
  }

  // ── pieces ────────────────────────────────────────────────────────────────

  /** The number of the piece for a value. `key`: by which the same value counts, whatever its spelling. */
  private piece(kind: ReplacedKind, real: string, isNumber = false, key?: string): number {
    const id = `${kind}\n${real}`
    const known = this.places.get(id)
    if (known !== undefined && Boolean(this.pieces[known]!.isNumber) === isNumber) return known
    const made = this.madeFor(kind, real, key)
    this.places.set(id, this.pieces.length)
    return this.pieces.push({ kind, real, made, ...(isNumber && { isNumber: true }) }) - 1
  }

  /** The number of a value among those of its kind, always the same one. */
  private count(kind: string, key: string): number {
    return this.counting(kind, key, this.shared.count(kind, key))
  }
  private counting(kind: string, key: string, n: number): number {
    let all = this.counts.get(kind)
    if (!all) this.counts.set(kind, (all = new Map()))
    all.set(key, n)
    return n
  }
  /** Another value can have this made-up one already, or the case names it: then the next number counts. */
  private counted(kind: ReplacedKind, real: string, key: string, make: Maker): string {
    for (let round = 0, n = this.count(kind, key); ; round++) {
      const made = make(real, n)
      const id = `${kind}\n${made}`
      const owner = this.owners.get(id) ?? key
      if (round > 200 || (made !== real && owner === key && !this.own.has(fold(made)))) {
        this.owners.set(id, key)
        return made
      }
      n = this.counting(kind, key, this.shared.next(kind, key))
    }
  }

  private madeFor(kind: ReplacedKind, real: string, key?: string): string {
    switch (kind) {
      case 'name': return this.names.write(real)
      case 'email': return this.emailFor(real)
      case 'address': return this.addressFor(real)
      case 'town': return this.townFor(real)
      case 'user_name': return this.names.mailbox(real) ?? `${real.startsWith('@') ? '@' : ''}user${this.count('user_name', real.toLowerCase())}`
      case 'birth_date': case 'date': return this.dayFor(real)
      // nobody is known by these alone, and a test has to say the same as the case
      case 'time': case 'age': return real
      case 'secret': return `(key left out ${this.count('secret', real)})`
      case 'own': return `(left out ${this.count('own', real.toLowerCase())})`
      case 'by_hand': return this.byHandFor(real)
      case 'phone': return this.phoneFor(real, key)
      case 'id': return this.shared.inOrder.has(key ?? keyOf(kind, real)) ? digitsAs(real, this.shared.inOrder.get(key ?? keyOf(kind, real))!) : this.counted(kind, real, key ?? keyOf(kind, real), (text, n) => uuidLike(text, n) ?? numberLike(text, n, this.keptOf(text)))
      default: return this.counted(kind, real, key ?? keyOf(kind, real), MAKERS[kind])
    }
  }

  /** So many places at the beginning of a number keep their letters: all, or those in front of a number that has letters in itself too, as in `INV-68fdf922`. */
  private keptOf(text: string): number {
    const first = /^\p{L}+/u.exec(text)?.[0] ?? ''
    return [text, first].find((one) => one !== '' && this.saysWhatItIs(one))?.length ?? 0
  }

  /** Whether the letters of a number say what it is, as in `INV-2071` and `letter-88231`, and not whose. */
  private saysWhatItIs(text: string): boolean {
    const words = text.match(/\p{L}+/gu) ?? []
    if (words.some((word) => this.names.words.has(fold(word)))) return false
    return words.join('').length <= 5 || words.every((word) => isWordForThing(word) || this.options.isWordOfPackage?.(fold(word)) === true)
  }

  /** The same number with and without its country is one number. */
  private phoneFor(real: string, key?: string): string {
    const { national, country } = phoneOf(real)
    const n = this.count('phone', key ?? national)
    const made = this.shared.phones.get(n) ?? madePhone(country, real, n)
    this.shared.phones.set(n, made)
    this.phones.set(n, made)
    return phoneAs(real, made)
  }

  private emailFor(real: string): string {
    const plain = real.replace(/\s?(?:\(at\)|\[at\]|\{at\}|%40|\sat\s)\s?/i, '@').replace(/\s?(?:\(dot\)|\[dot\]|\(punkt\)|\sdot\s|\spunkt\s)\s?/gi, '.').toLowerCase()
    const at = plain.lastIndexOf('@')
    const [box, domain] = at < 0 ? [plain, null] : [plain.slice(0, at), plain.slice(at + 1)]
    const mailbox = DESKS.test(box) ? box : (this.names.mailbox(box) ?? `person${this.count('mailbox', box)}`)
    return domain === null ? mailbox : `${mailbox}@${this.domainFor(domain)}`
  }

  private domainFor(domain: string): string {
    if (this.options.isInPackage(domain)) return domain
    const n = this.count('domain', domain)
    return n === 1 ? 'example.test' : `example-${n}.test`
  }

  private addressFor(real: string): string {
    return partsOfAddress(real).map(({ text, is }) => {
      if (is === 'street') return madeStreet(text, this.count('street', streetKey(text)) - 1)
      if (is === 'town') return this.townFor(text)
      if (is === 'number') return madeHouse(text, this.count('house', compactOf(text)))
      if (is === 'postcode') return numberLike(text, this.count('postcode', compactOf(text)), 0)
      return text
    }).join('')
  }
  private townFor(text: string): string {
    const word = this.names.words.get(fold(text))
    return word ? casedAs(text, word.made) : madeTown(text, this.count('town', fold(text)) - 1)
  }

  private dayFor(real: string): string {
    // a birthday has to go also when the other dates have no room to move
    const move = this.options.days ?? -364
    let out = ''
    let at = 0
    for (const { start, end, day, write } of datesIn(real, this.options)) {
      out += real.slice(at, start) + write(movedBy(day, move))
      at = end
    }
    return at === 0 ? numberLike(real, this.count('birth_date', real), 0) : out + real.slice(at)
  }

  private byHandFor(real: string): string {
    if (/\d/.test(real)) return numberLike(real, this.count('by_hand', compactOf(real)), 0)
    // one to four words with a capital are a name, and everything else is left out
    if (/^\p{Lu}[\p{L}'’.-]*(?:\s+[\p{L}'’.-]+){0,3}$/u.test(real)) {
      this.names.learn(real)
      return this.names.write(real)
    }
    return `(left out ${this.count('own', real.toLowerCase())})`
  }

  // ── the numbers of customers, orders and letters ──────────────────────────

  /** What a field or a word in front says about one number, it says about all that look the same, in every case of the set. */
  private learnForms(value: Json, isOpen: (text: string) => boolean): void {
    const learn = (number: string): void => void (isOpen(number) && this.shared.forms.learn(number))
    mapTexts(value, (text, fields, isKey) => {
      if (!isKey && isNumberField(fields, text)) learn(text)
      // with a blank in it, as in `order LX 2000`, the letters can be a word of its own
      else for (const number of numbersIn(text).map(({ start, end }) => text.slice(start, end))) if (!/\s/.test(number)) learn(number)
      return text
    })
  }

  private wholeNumbers(value: Json, isOpen: (text: string) => boolean): string[] {
    const found = new Set<string>()
    const look = (text: string, fields: readonly string[]): string => {
      if (WHOLE.test(text) && !this.inOrder.has(text) && isNumberField(fields, text) && isOpen(text)) found.add(text)
      return text
    }
    mapTexts(value, (text, fields, isKey) => (isKey ? text : look(text, fields)), (n, fields) => (n >= 10 && !isPerhapsCount(fields, n) && look(String(n), fields), n))
    return [...found]
  }

  private numbersOfFields(value: Json, isOpen: (text: string) => boolean): Json {
    return mapTexts(value, (text, fields, isKey) => {
      if (!isKey && text !== '' && isSecretField(fields)) return withPlaces(text, [{ start: 0, end: text.length, piece: this.piece('secret', placesOf(text, this.pieces).real) }])
      if (!isKey && isNumberField(fields, text)) return isOpen(text) ? withPlaces(text, [{ start: 0, end: text.length, piece: this.piece('id', text) }]) : text
      const { real, places } = placesOf(text, this.pieces)
      const isFree = (start: number, end: number): boolean => !places.some((place) => place.start < end && start < place.end)
      const before = places.length
      for (const { start, end } of passwordsIn(real)) if (isFree(start, end)) places.push({ start, end, piece: this.piece('secret', real.slice(start, end)) })
      for (const { start, end } of [...numbersIn(real), ...this.shared.forms.in(real)]) if (isFree(start, end) && isOpen(real.slice(start, end))) places.push({ start, end, piece: this.piece('id', real.slice(start, end)) })
      if (places.length === before) return text
      return withPlaces(real, places.toSorted((a, b) => a.start - b.start))
    }, (n, fields) => {
      const text = String(n)
      if (isSecretField(fields)) return withPlaces(text, [{ start: 0, end: text.length, piece: this.piece('secret', text) }])
      return Number.isSafeInteger(n) && n >= 10 && (!isPerhapsCount(fields, n) || this.inOrder.has(text)) && isNumberField(fields, text) && isOpen(text) ? withPlaces(text, [{ start: 0, end: text.length, piece: this.piece('id', text, true) }]) : n
    })
  }

  // ── the same value in every other text ────────────────────────────────────

  private lookThrough(value: Json): Json {
    return mapTexts(value, (text, fields, isKey) => (isKey && this.options.isInPackage(text) ? text : this.through(text, this.matchers, !isKey && isNameOfThing(fields))))
  }

  /**
   * What the matchers find in a text, and nobody had found before. Each one looks at the text as it was: so it finds a street also when the checks
   * found half of it.
   */
  private through(text: string, matchers: readonly Matcher[], isThing = false): string {
    if (text === '') return text
    const { real, places } = placesOf(text, this.pieces)
    const as = asRead(real)
    const plain = squashed(as.read)
    let isChanged = false
    for (const { needle, pattern, put, rest } of matchers) {
      if (!plain.includes(needle)) continue
      for (const match of as.read.matchAll(pattern)) {
        if (match[0] === '') continue
        const [start, end] = [as.startOf(match.index), as.endOf(match.index + match[0].length)]
        const over = places.filter((place) => place.start < end && start < place.end)
        if (over.some((place) => place.start <= start && end <= place.end)) continue
        const piece = put(match[0], match, isThing)
        if (piece === null) continue
        if (over.length === 0) places.push({ start, end, piece: this.asWritten(piece, real.slice(start, end)) })
        // the parts of it that stand before, between and behind the ones of others
        for (const [index, place] of over.length === 0 ? [] : [...over, null].entries()) {
          const from = index === 0 ? start : over[index - 1]!.end
          const [part] = real.slice(from, Math.max(from, place?.start ?? end)).match(/[\p{L}\p{N}](?:.*[\p{L}\p{N}])?/su) ?? []
          if (part === undefined) continue
          const at = real.indexOf(part, from)
          places.push({ start: at, end: at + part.length, piece: rest(part) })
        }
        isChanged = true
        places.sort((a, b) => a.start - b.start)
      }
    }
    return isChanged ? withPlaces(real, places) : text
  }

  private add(kind: ReplacedKind, needle: string, pattern: string, put: Matcher['put'], { flags = 'giu', rest = (text) => this.piece(kind, text) }: { flags?: string; rest?: Matcher['rest'] } = {}): void {
    if (needle === '' || this.matched.has(pattern)) return
    this.matched.add(pattern)
    this.matchers.push({ needle, pattern: new RegExp(pattern, flags), put, rest })
    // the longest first, or a part of a value would be replaced inside of it
    this.matchers.sort((a, b) => b.needle.length - a.needle.length || b.pattern.source.length - a.pattern.source.length)
  }

  private lookFor({ kind, value }: Known): void {
    if (value.trim() === '' || (kind !== 'secret' && this.options.isInPackage(value))) return
    switch (kind) {
      case 'name': return this.lookForName(value)
      case 'address': return this.lookForAddress(value)
      case 'email': return this.lookForEmail(value)
      // days move with all others, and the rest stays as it is
      case 'birth_date': case 'date': case 'time': case 'age': return
      case 'phone': {
        const phone = phoneOf(value)
        if (phone.national.length < 5) return
        const n = this.count('phone', phone.national)
        // the number of a country is no secret
        return this.add('phone', phone.national, `${NOT_IN_A_NUMBER[0]}${phonePattern(phone)}${NOT_IN_A_NUMBER[1]}`, (text) => this.piece('phone', text, false, phone.national), { rest: (text) => this.pieceOf('phone', text, () => (text.length < 4 ? text : numberLike(text, n, 0))) })
      }
      case 'user_name': case 'secret': case 'own': case 'by_hand': case 'location': case 'ip_address': case 'link': {
        const text = value.trim()
        if (kind === 'by_hand' && !/\d/.test(text) && wordsOfName(text).length > 0) return this.lookForName(text, 'by_hand')
        if (text.length < 4) return
        const isWord = [/^[\p{L}\p{N}]/u.test(text) ? NO_LETTER_BEFORE : '', /[\p{L}\p{N}]$/u.test(text) ? NO_LETTER_BEHIND : '']
        return this.add(kind, squashed(text), `${isWord[0]}${text.split(/\s+/).map(quoted).join('\\s+')}${isWord[1]}`, (one) => this.piece(kind, one))
      }
      case 'town': case 'country': case 'region': case 'organisation': case 'job': {
        // `essen` is a meal, and `Essen` a town: only the same letters are the same word
        const words = value.trim().split(/\s+/).map(quoted).join('\\s+')
        return this.add(kind, squashed(value), `${NO_LETTER_BEFORE}${words}${NO_LETTER_BEHIND}`, (one) => this.piece(kind, one), { flags: 'gu' })
      }
      default: return this.lookForNumber(kind, value)
    }
  }

  private lookForNumber(kind: Exclude<ReplacedKind, 'by_hand'>, value: string): void {
    const compact = compactOf(value)
    const digits = compact.replace(/\D/g, '').length
    if (digits === 0) return
    const key = keyOf(kind, value)
    // `47` in a text is a number of things, and `customer 47` is somebody
    if (digits === compact.length && digits < 5) return this.add(kind, compact, `(?<=(?<![\\p{L}\\p{N}])(?:${WORDS_FOR_NUMBERS})[\\s:#.=-]{0,3})${compact}(?![\\p{L}\\p{N}]|[.,]\\p{N})`, (text) => this.piece(kind, text, false, key))
    // the number of an order is written in its groups, and a long one in any
    const pattern = kind === 'id' ? (compact.match(/\p{L}+|\p{N}+/gu) ?? []).map(quoted).join('[\\s._/#:-]{0,3}') : numberPattern(compact)
    const rest = (text: string) => this.pieceOf(kind, text, () => numberLike(text, this.count(kind, key), 0))
    this.add(kind, squashed(value), `${NOT_IN_A_NUMBER[0]}${pattern}${NOT_IN_A_NUMBER[1]}`, (text) => this.piece(kind, text, false, key), { rest })
  }

  private lookForEmail(value: string): void {
    const plain = value.toLowerCase()
    const at = plain.lastIndexOf('@')
    if (at < 1) return
    const [box, domain] = [plain.slice(0, at), plain.slice(at + 1)]
    const put = (text: string) => this.piece('email', text)
    this.add('email', longestWord(plain), `(?<![\\p{L}\\p{N}._%+-])${emailPattern(plain)}${NO_LETTER_BEHIND}`, put)
    if (box.length > 5 && /[\d._-]/.test(box) && !DESKS.test(box)) this.add('email', squashed(box), `(?<![\\p{L}\\p{N}._%+-])${quoted(box)}(?![\\p{L}\\p{N}_%+-])`, put)
    if (MAILBOXES_OF_ALL.test(domain) || this.options.isInPackage(domain)) return
    // the page of a company names it as well as its mailboxes do
    const page = (text: string) => this.pieceOf('email', text, () => this.domainFor(domain))
    this.add('email', longestWord(domain), `(?<![\\p{L}\\p{N}-])${domainPattern(domain)}(?![\\p{L}\\p{N}-])`, page, { rest: page })
  }

  private lookForName(value: string, kind: 'name' | 'by_hand' = 'name'): void {
    this.names.learn(value)
    const words = wordsOfName(value).map((word) => ({ word, folded: fold(word) }))
    const all = words.map(({ folded }) => folded)
    const rest = (text: string) => this.glued(kind, text, all)
    for (const { word, folded } of words) {
      if (MONTHS_TOO.has(folded)) continue
      const needsCapital = folded.length < 4 || ALSO_A_WORD.has(folded)
      const hasNoCapitals = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]+$/u.test(word)
      const isShort = [...word].length < 3 && !hasNoCapitals
      // two letters are a word of too many languages
      if (isShort && !/^\p{Lu}/u.test(word)) continue
      const one = isShort ? quoted(word) : wordPattern(folded)
      const isCommon = needsCapital || this.options.isWordOfPackage?.(folded) === true
      const alone: Matcher['put'] = (text, { index = 0, input = '' }, isThing) => {
        if (isThing && isCommon) return null
        if (/^\p{Ll}/u.test(text) && (isCommon || BEFORE_A_WORD.test(input.slice(Math.max(0, index - 12), index)))) return null
        return this.glued(kind, text, [folded])
      }
      const needle = squashed(word)
      this.add(kind, needle, hasNoCapitals ? quoted(word) : `${NO_LETTER_BEFORE}${one}${NO_LETTER_BEHIND}`, alone, { flags: isShort ? 'gu' : 'giu', rest })
      if (isShort || hasNoCapitals) continue
      // the second case of German and English
      this.add(kind, needle, `${NO_LETTER_BEFORE}${one}(?=['’]?s${NO_LETTER_BEHIND})`, alone, { rest })
      if (folded.length < 4) continue
      // `RechnungKlein.pdf`
      const inside: Matcher['put'] = (text, { index = 0, input = '' }) => (/^\p{Lu}/u.test(text) && !/^\p{Ll}/u.test(input.slice(index + text.length)) ? this.glued(kind, text, [folded]) : null)
      this.add(kind, needle, `(?<=\\p{L})${one}`, inside, { rest })
    }
    if (words.length < 2) return
    const put = (text: string) => this.glued(kind, text, all)
    const [first, last] = [words[0]!, words.at(-1)!]
    const [a, b] = [wordPattern(first.folded), wordPattern(last.folded)]
    this.add(kind, squashed(last.word), `${NO_LETTER_BEFORE}(?:${a}${BETWEEN_NAMES}${b}|${b}${BETWEEN_NAMES}${a})${NO_LETTER_BEHIND}`, put, { rest })
    // with the first letter alone: `P. Klein`, `pklein`, `Klein, P.`
    for (const [whole, other] of [[last, first], [first, last]] as const) {
      if (whole.folded.length < 3) continue
      const initial = quoted(other.folded[0]!)
      this.add(kind, squashed(whole.word), `${NO_LETTER_BEFORE}(?:${initial}${BETWEEN_INITIAL}${wordPattern(whole.folded)}|${wordPattern(whole.folded)}[\\s_.,-]{1,3}${initial}\\.)${NO_LETTER_BEHIND}`, put, { rest })
    }
  }

  /** A name that was found by its words, whatever stands between them: `PetraKlein`, `klein_petra`, `P. Klein`. */
  private glued(kind: 'name' | 'by_hand', real: string, words: readonly string[]): number {
    return this.pieceOf(kind, real, () => {
      const known = words.filter((word) => this.names.words.has(word)).toSorted((a, b) => b.length - a.length)
      const whole = known.map((word) => wordPattern(word))
      const out = real.replace(new RegExp(`${whole.map((one) => `(${one})`).join('|')}${whole.length > 0 ? '|' : ''}(?<!\\p{L})(\\p{L})(?!\\p{L})`, 'giu'), (text: string, ...groups: Array<string | undefined>) => {
        const index = groups.slice(0, known.length).findIndex((group) => group !== undefined)
        if (index >= 0) return casedAs(text, this.names.words.get(known[index]!)!.made)
        const other = known.find((word) => word.startsWith(fold(text)))
        const letter = other ? this.names.words.get(other)!.made[0]! : 'X'
        return text === text.toLowerCase() ? letter.toLowerCase() : letter
      })
      // the first letter glued to a name, as in `pklein`
      return out === real ? (this.names.mailbox(real) ?? casedAs(real, 'Sample')) : out
    })
  }

  private lookForAddress(value: string): void {
    const parts = partsOfAddress(value)
    const put = (text: string) => this.piece('address', text)
    for (const [at, { text, is }] of parts.entries()) {
      const compact = compactOf(text)
      if (is === 'postcode' && compact.length >= 5) {
        const postcode = (one: string) => this.pieceOf('address', one, () => numberLike(one, this.count('postcode', compact), 0))
        this.add('address', compact, `${NOT_IN_A_NUMBER[0]}${/\p{L}/u.test(text) ? numberPattern(compact, '\\s{0,2}') : compact}${NOT_IN_A_NUMBER[1]}`, postcode, { rest: postcode })
      }
      if ((is !== 'street' && is !== 'town') || compact.length < 4) continue
      if (is === 'town') {
        const words = text.split(/([\s-]+)/).map((word) => (/^[\s-]+$/.test(word) ? '[\\s-]{1,3}' : wordPattern(fold(word))))
        const needsCapital = ALSO_A_WORD.has(fold(text))
        const town = (one: string) => this.pieceOf('address', one, () => casedAs(one, this.townFor(text)))
        this.add('address', squashed(text), `${NO_LETTER_BEFORE}${words.join('')}${NO_LETTER_BEHIND}`, (one) => (needsCapital && /^\p{Ll}/u.test(one) ? null : town(one)), { rest: town })
        continue
      }
      const street = streetPattern(text)
      const needle = streetKey(text)
      // `Lindenstraße 4` and `4 Harbour Lane`, and systems write either in the other way
      const number = (parts.slice(at + 1, at + 4).find((part) => part.is === 'number') ?? parts.slice(Math.max(0, at - 3), at).findLast((part) => part.is === 'number'))?.text
      if (number) {
        this.add('address', needle, `${NO_LETTER_BEFORE}${street}(?:\\s{1,3}(?:${STREET_WORDS})\\.?)?\\s{0,3}${quoted(number)}(?!\\p{N})`, put)
        this.add('address', needle, `(?<![\\p{L}\\p{N}])${quoted(number)},?\\s{1,3}${street}${NO_LETTER_BEHIND}`, put)
      }
      if (hasStreetEnd(text)) this.add('address', needle, `${NO_LETTER_BEFORE}${street}${NO_LETTER_BEHIND}`, put)
      // `Harbour` alone is a harbour, and `Harbour Lane` is where somebody lives
      else this.add('address', needle, `${NO_LETTER_BEFORE}(?:(?:${STREET_WORDS})\\.?\\s{1,3}(?:\\p{Ll}{1,3}\\s)?${street}|${street}\\s{1,3}(?:${STREET_WORDS}))${NO_LETTER_BEHIND}`, put)
    }
  }

  /** `M&uuml;ller` has the made-up value of `Müller`. */
  private asWritten(piece: number, real: string): number {
    const { kind, real: read, made, isNumber } = this.pieces[piece]!
    return read === real ? piece : this.pieceOf(kind, real, () => made, isNumber)
  }

  /** The piece for a text whose made-up value somebody else knows. */
  private pieceOf(kind: ReplacedKind, real: string, make: () => string, isNumber?: true): number {
    const id = `${kind}\n${real}`
    const known = this.places.get(id)
    if (known !== undefined) return known
    const made = make()
    this.places.set(id, this.pieces.length)
    return this.pieces.push({ kind, real, made, ...(isNumber && { isNumber }) }) - 1
  }

  // ── dates ─────────────────────────────────────────────────────────────────

  private moveDates(value: Json, madeUp: ((text: string) => boolean) | null): Json {
    const { days, near } = this.options
    if (days === null) return value
    // whoever types a date has seen it in the made-up case, unless it lies nearer to the real one
    const isReal = (text: string, day: Day): boolean => madeUp === null || (!madeUp(text) && Math.abs(dayNumber(day) - dayNumber(near)) <= Math.abs(dayNumber(day) - dayNumber(near) - days))
    return mapTexts(value, (text, _, isKey) => {
      if (isKey && this.options.isInPackage(text)) return text
      const { real, places } = placesOf(text, this.pieces)
      // a year that the package names is one of its own
      const found = datesIn(real, this.options).filter(({ start, end, day, isYear }) => !(isYear && this.options.isInPackage(String(day.y))) && !places.some((place) => place.start < end && start < place.end) && isReal(real.slice(start, end), day))
      if (found.length === 0) return text
      for (const { start, end, day, write } of found) places.push({ start, end, piece: this.pieceOf('date', real.slice(start, end), () => write(movedBy(day, days))) })
      return withPlaces(real, places.toSorted((a, b) => a.start - b.start))
    })
  }
}

/**
 * Puts made-up values into one or more cases that were looked through. Several have the same made-up ones when they share them: then each step is done in all of them before the next one, because a
 * name in one case says who is meant in another. `pause` is asked between two cases.
 */
export async function replaceTogether(cases: ReadonlyArray<{ replacer: CaseReplacer; looked: Looked }>, shared: SharedValues = cases[0]!.replacer.shared, pause?: () => Promise<void>): Promise<Json[]> {
  for (const { real, before } of longestFirst(cases.flatMap(({ looked }) => looked.names))) shared.names.learn(real, before)
  for (const { replacer, looked } of cases) replacer.learn(looked)
  const marked: Array<ReturnType<CaseReplacer['mark']>> = []
  for (const { replacer, looked } of cases) {
    marked.push(replacer.mark(looked))
    await pause?.()
  }
  shared.putInOrder(marked.flatMap(({ numbers }) => numbers))
  const out: Json[] = []
  for (const [index, { replacer, looked }] of cases.entries()) {
    out.push(replacer.finish(looked, marked[index]!))
    await pause?.()
  }
  return out
}

/** `Petra Klein` says which word of `Klein` is which. */
const longestFirst = <Name extends { real: string }>(names: readonly Name[]): Name[] =>
  names.map((name) => ({ name, words: wordsOfName(name.real).length })).sort((a, b) => b.words - a.words || a.name.real.length - b.name.real.length).map(({ name }) => name)
const phonesWithCountry = (found: Looked['found']): string[] => found.flat().flatMap(({ kind, read }) => (kind === 'phone' && phoneOf(read).country !== null ? [read] : []))

const STREET_WORDS = 'street|st|road|rd|avenue|ave|av|lane|ln|drive|dr|boulevard|blvd|bd|court|ct|way|square|sq|place|pl|terrace|ter|close|crescent|cres|gardens|gdns|highway|hwy|rue|calle|via|plaza|piazza|chemin|impasse|quai|allée|paseo|camino'
const STREET = /(?:straße|strasse|str\.?)$/i
const hasStreetEnd = (text: string): boolean => /(?:straße|strasse|str\.?|weg|platz|allee|gasse|ring|damm|ufer|street|road|avenue|lane)$/i.test(text)
/** `Hauptstr.` and `Hauptstraße` are one street. */
const streetKey = (text: string): string => fold(text.replace(STREET, '')).replace(/[^\p{L}\p{N}]/gu, '')
const streetPattern = (text: string): string => {
  const isStreet = STREET.test(text)
  const words = text.replace(STREET, '').split(/([\s-]+)/).filter((word) => word !== '')
  const begin = words.map((word) => (/^[\s-]+$/.test(word) ? '[\\s-]{0,3}' : wordPattern(fold(word)))).join('')
  return isStreet ? `${begin}(?:stra(?:ß|ss)e|str\\.?)` : begin
}

/** The same value, whatever its spelling. */
function keyOf(kind: ReplacedKind, value: string): string {
  if (kind === 'phone') return phoneOf(value).national
  if (kind === 'location') return value.replace(/\s+/g, '')
  return compactOf(value)
}

type Maker = (real: string, count: number) => string
const byForm: Maker = (real, count) => numberLike(real, count, 0)
const MAKERS: Readonly<Record<Exclude<ReplacedKind, 'name' | 'email' | 'phone' | 'address' | 'town' | 'user_name' | 'birth_date' | 'date' | 'time' | 'age' | 'secret' | 'own' | 'by_hand' | 'id'>, Maker>> = {
  card: cardLike, iban: ibanLike, us_ssn: ssnLike,
  tax_id: byForm, national_id: byForm, health_id: byForm, passport: byForm, driving_licence: byForm, number_plate: byForm, bank_code: byForm,
  ip_address: ipLike, mac_address: macLike, location: placeLike, device_number: byForm,
  country: (_, count) => madeWord('country', count), region: (_, count) => madeWord('region', count), organisation: (_, count) => madeWord('organisation', count), job: (_, count) => madeWord('job', count),
  // the part of a link that names a person keeps its form, and a whole one leads nowhere
  link: (real, count) => (/^\w+:|[/.]/.test(real) ? `https://example.test/${count}` : numberLike(real, count, 0)),
}