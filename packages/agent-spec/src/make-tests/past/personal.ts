/**
 * Takes personal data out of past cases before anybody keeps them. Three things find it: a person names the columns that hold it, a finder
 * of the caller knows what has a shape (an email address, an account number), and what looks like a name in free text is shown to a person.
 * No pattern finds every name, so a person looks at a sample before the cases are saved.
 */
import type { Json } from '../../schema/values.ts'
import type { JsonFields } from '../types.ts'

/** What a column holds that is replaced as a whole. */
export const PERSONAL_COLUMNS = ['name', 'address', 'email', 'phone', 'number', 'other'] as const
export type PersonalColumn = (typeof PERSONAL_COLUMNS)[number]

/** One finding in a text. `kind` is the finder's own word. */
export interface PersonalHit {
  kind: string
  start: number
  end: number
}
export type PersonalFinder = (text: string) => readonly PersonalHit[]

const GIVEN = ['Ada', 'Ben', 'Cora', 'Dario', 'Edda', 'Falk', 'Gita', 'Hugo', 'Ines', 'Jonas', 'Kaya', 'Lino', 'Mara', 'Nils', 'Oda', 'Pavel', 'Runa', 'Samir', 'Tilda', 'Yara']
const FAMILY = ['Example', 'Sample', 'Beispiel', 'Muster', 'Ejemplo', 'Prova']

/** The check digits of an account number, as ISO 13616 counts them. */
const iban = (country: string, account: string): string => {
  const digits = [...`${account}${country}00`].map((letter) => (/\d/.test(letter) ? letter : String(letter.charCodeAt(0) - 55))).join('')
  return `${country}${String(98n - (BigInt(digits) % 97n)).padStart(2, '0')}${account}`.replace(/(.{4})(?=.)/g, '$1 ')
}

/** With the last digit that makes it a possible number of a card. */
const card = (digits: string): string => {
  const sum = [...digits].reverse().reduce((all, digit, index) => all + (index % 2 === 0 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][Number(digit)]! : Number(digit)), 0)
  return `${digits}${(10 - (sum % 10)) % 10}`.replace(/(.{4})(?=.)/g, '$1 ')
}

/** Values that nobody has: from the ranges that are kept free for examples, and otherwise from ranges that no bank and no maker gives out. */
const MADE_UP: Record<string, (count: number, real: string) => string> = {
  name: (n) => `${GIVEN[n % GIVEN.length]} ${FAMILY[Math.floor(n / GIVEN.length) % FAMILY.length]}${n < GIVEN.length * FAMILY.length ? '' : ` ${n + 1}`}`,
  address: (n) => `${n + 1} Example Street, 12345 Sampletown`,
  email: (n) => `person${n + 1}@example.test`,
  phone: (n) => `+1 ${201 + (Math.floor(n / 100) % 700)} 555 01${String(n % 100).padStart(2, '0')}`,
  number: (n, real) => numberLike(real, n + 1) ?? `X${String(n + 1).padStart(6, '0')}`,
  other: (n) => `(left out ${n + 1})`,
  card: (n) => (n === 0 ? '4242 4242 4242 4242' : card(`0${String(n).padStart(14, '0')}`)),
  iban: (n) => (n === 0 ? 'DE89 3704 0044 0532 0130 00' : iban('DE', String(n).padStart(18, '0'))),
  ip_address: (n) => (n < 254 ? `192.0.2.${n + 1}` : `2001:db8::${(n + 1).toString(16)}`),
}

/** `K-0001` for `K-4711`: as long as the real one, so that it fits the same field. Null when it would say too much or has no room. */
function numberLike(real: string, count: number): string | null {
  const digits = real.replace(/\D/g, '').length
  if ((real.match(/\p{L}/gu)?.length ?? 0) > 3 || real.length > 40) return null
  const all = digits === real.length
  const made = String(all ? 10 ** (digits - 1) + count : count).padStart(digits, '0')
  if (made.length > digits || (all && count >= 10 ** (digits - 1))) return all ? String(1_000_000 + count) : null
  let at = 0
  return real.replace(/\d/g, () => made[at++]!)
}

/** The shortest part of a name that is looked for alone: "Li" is a word of too many languages. */
const SHORTEST_PART = 3
/** These are looked for only with a capital letter: "Will" is a person, and "will" is none. */
const ALSO_A_WORD = new Set(
  'art bill bob chance chase christian dean dick drew faith frank gene grace grant guy hope jack joy june mark may miles pat rich rob rose sue ted tom will young long short white black brown green best king price rich stone wood bach baum berg braun engel fuchs gross groß gut hahn hart herz jung kaiser kern klein koch kraft kurz lang neu ritter roth sommer stark vogel weiß wolf winter bon grand petit leblanc rey rojo sol luz paz'.split(' '),
)
/** Scripts that write no capitals, and mostly no blanks around a word. */
const NO_CAPITALS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}]/u

/** The same value in two ways of writing is one value. */
function keyOf(kind: string, value: string): string {
  const text = value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
  if (['phone', 'iban', 'card', 'national_id'].includes(kind)) return text.replace(/[\s()/.-]/g, '')
  const [, family, given] = (kind === 'name' && /^([^,]+), ?([^,]+)$/.exec(text)) || []
  return given === undefined ? text : `${given} ${family}`
}

interface Part {
  kind: PersonalColumn
  /** Its first word in small letters: a text without it is not searched. */
  first: string
  /** Its length: the longest is looked for first, or a part of a name would be replaced inside of it. */
  length: number
  search: RegExp
  made: string
}

/** One for a file: the same person has the same made-up name in every row. */
export class Replacer {
  private readonly known = new Map<string, string>()
  private readonly counts = new Map<string, number>()
  private readonly everywhere: { parts: Part[]; whole: Map<string, { kind: PersonalColumn; made: string }> }

  private readonly find: PersonalFinder

  /** `names`: they are looked for in every row. */
  constructor(find: PersonalFinder, names: readonly string[] = []) {
    this.find = find
    this.everywhere = this.partsOf(names.map((value) => ({ kind: 'name', value })))
  }

  /** The made-up value for a real one. Two columns with the same value get the same, also when a person called them differently. */
  madeUp(kind: string, value: string): string {
    const key = keyOf(kind, value)
    const known = this.known.get(key)
    if (known !== undefined) return known
    const count = this.counts.get(kind) ?? 0
    this.counts.set(kind, count + 1)
    const made = MADE_UP[kind]?.(count, value) ?? `(${kind.replaceAll('_', ' ')} left out ${count + 1})`
    this.known.set(key, made)
    return made
  }

  /** `row`: what the columns that a person named hold in this row. It is looked for in every text of the row too. */
  forRow(row: ReadonlyArray<{ kind: PersonalColumn; value: string }>): RowReplacer {
    const { parts, whole } = this.partsOf(row)
    const { parts: always, whole: known } = this.everywhere
    return new RowReplacer(this, this.find, [...parts, ...always].sort((a, b) => b.length - a.length), new Map([...known, ...whole]))
  }

  private partsOf(values: ReadonlyArray<{ kind: PersonalColumn; value: string }>): { parts: Part[]; whole: Map<string, { kind: PersonalColumn; made: string }> } {
    const parts: Part[] = []
    const whole = new Map<string, { kind: PersonalColumn; made: string }>()
    const add = (kind: PersonalColumn, text: string, made: string, isExact = false) => {
      if (text !== '') parts.push({ kind, first: text.toLowerCase().split(' ', 1)[0]!, length: text.length, search: wholeWord(text, isExact), made })
    }
    for (const { kind, value } of values) {
      const text = value.normalize('NFC').replace(/\s+/g, ' ').trim()
      if (text === '') continue
      const made = this.madeUp(kind, text)
      if (!whole.has(text.toLowerCase())) whole.set(text.toLowerCase(), { kind, made })
      const isShort = text.length < SHORTEST_PART && !NO_CAPITALS.test(text)
      if (!isShort || (kind === 'name' && /^\p{Lu}\p{L}$/u.test(text))) add(kind, text, made, isShort)
      if (kind !== 'name' || isShort) continue
      // "Miller, Jane" stands in the table and "Jane Miller" in the letter
      const words = text.split(/[\s,]+/).filter((word) => word.length >= SHORTEST_PART && /^\p{L}/u.test(word))
      const [given, family] = made.split(' ') as [string, string]
      const hasComma = text.includes(',')
      if (hasComma) add(kind, [...words.slice(1), words[0]].join(' '), made)
      words.forEach((word, index) => add(kind, word, (hasComma ? index > 0 : index < words.length - 1) || words.length === 1 ? given : family, ALSO_A_WORD.has(word.toLowerCase())))
    }
    return { parts, whole }
  }
}

export class RowReplacer {
  /** How much was replaced, by kind. */
  readonly replaced = new Map<string, number>()

  private readonly all: Replacer
  private readonly find: PersonalFinder
  private readonly parts: readonly Part[]
  /** What a value is as a whole, however short. */
  private readonly whole: ReadonlyMap<string, { kind: PersonalColumn; made: string }>

  constructor(all: Replacer, find: PersonalFinder, parts: readonly Part[], whole: ReadonlyMap<string, { kind: PersonalColumn; made: string }>) {
    this.all = all
    this.find = find
    this.parts = parts
    this.whole = whole
  }

  /** A value of any shape, without the personal data in its texts. */
  value(value: Json): Json {
    if (typeof value === 'string') return this.text(value)
    if (typeof value === 'number') return this.number(value)
    if (Array.isArray(value)) return value.map((one) => this.value(one))
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, this.value(one)])) as JsonFields
    return value
  }

  private number(value: number): number {
    const found = this.whole.get(String(value))
    if (!found) return value
    this.count(found.kind)
    return Number(found.made.replace(/\D/g, ''))
  }

  text(from: string): string {
    // half a character (a file that was cut) is no text that a file of a package can hold, and \u0000 marks a place below
    const text = from.normalize('NFC').replace(/\p{Cs}/gu, '\uFFFD').replaceAll('\u0000', '')
    const known = this.whole.get(text.replace(/\s+/g, ' ').trim().toLowerCase())
    if (known) {
      this.count(known.kind)
      return known.made
    }
    // what has a shape first: an address such as jane.miller@… is one thing, and not a name with something behind it
    const kept: string[] = []
    let result = ''
    let at = 0
    for (const { kind, start, end } of [...this.find(text)].sort((a, b) => a.start - b.start)) {
      if (start < at) continue
      result += `${text.slice(at, start)}\u0000${kept.push(this.all.madeUp(kind, text.slice(start, end))) - 1}\u0000`
      this.count(kind)
      at = end
    }
    result += text.slice(at)
    const small = text.toLowerCase()
    for (const { kind, first, search, made } of this.parts) {
      if (!small.includes(first)) continue
      result = result.replace(search, () => {
        this.count(kind)
        return `\u0000${kept.push(made) - 1}\u0000`
      })
    }
    return result.replace(/\u0000(\d+)\u0000/g, (_, index: string) => kept[Number(index)]!)
  }

  private count(kind: string): void {
    this.replaced.set(kind, (this.replaced.get(kind) ?? 0) + 1)
  }
}

function wholeWord(text: string, isExact: boolean): RegExp {
  const written = text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replaceAll(' ', '\\s+')
  if (NO_CAPITALS.test(text)) return new RegExp(written, 'gu')
  return new RegExp(`(?<![\\p{L}\\p{N}\\u0000])${written}(?:['’]?s)?(?![\\p{L}\\p{N}\\u0000])`, isExact ? 'gu' : 'giu')
}

// ── What may still be a name ────────────────────────────────────────────────

const WORD = "\\p{Lu}[\\p{L}'’-]{1,30}"
const NAME = `${WORD}(?:[ \\t]+(?:(?:van|von|de|der|den|del|della|da|di|dos|du|la|le|bin|al|el)[ \\t]+){0,2}${WORD}){0,2}`
/** A word that says that a name follows. */
const TITLE = '(?:Mrs?|Ms|Miss|Dr|Prof|Sir|Madam|Herrn?|Frau|Fr|Hr|Familie|Monsieur|Madame|Mme|Mlle|Señora?|Sra?|Signora?|Sig|Dhr|Mevr)\\.?'
const GREETING = '(?:Dear|Hello|Hi|Hey|Hallo|Liebe[rs]?|Lieber|Moin|Servus|Bonjour|Cher|Chère|Hola|Estimad[oa]|Querid[oa]|Ciao|Gentile|Caro|Cara|Beste|Geachte)'
const FAREWELL = '(?:regards|sincerely|faithfully|thanks|thank you|cheers|best|yours|gr(?:ü|ue)(?:ß|ss)en?|danke|vielen dank|cordialement|merci|saludos|gracias|atentamente|saluti|grazie|groeten|bedankt)'
const LOOKS_LIKE = [
  new RegExp(`(?<![\\p{L}])(?:${TITLE}[ \\t]+){1,3}(${NAME})`, 'gu'),
  new RegExp(`(?<![\\p{L}])${GREETING}[ \\t]+(?:${TITLE}[ \\t]+){0,3}(${NAME})`, 'gu'),
  new RegExp(`(?<![\\p{L}])(?:my name is|i am|this is|mein name ist|ich bin|ich heiße|je m'appelle|me llamo|mi chiamo|mijn naam is)[ \\t]+(${NAME})`, 'giu'),
  new RegExp(`${FAREWELL}[^\\n]{0,30}[,!.]?[ \\t]*\\r?\\n(?:[ \\t]*\\r?\\n)?[ \\t]*(${NAME})[ \\t]*(?=\\r?\\n|$)`, 'giu'),
]
/** Two or three words with capitals in the middle of a sentence. In German every noun has one, so only words that follow each other count. */
const TWO_WORDS = new RegExp(`(?<=[\\p{Ll},;:(][ \\t])(${WORD}(?:[ \\t]+${WORD}){1,2})(?![\\p{L}])`, 'gu')
/** The same at the beginning of a sentence, where the first word has a capital anyway: not after a word with which many sentences begin. */
const FIRST_WORDS = '(?:An?|Any|At|Best|Every|For|From|Good|Happy|He|I|If|In|It|Kind|New|No|On|Our|Please|Re|She|Thank|That|These|They|Those|To|We|With|Il|Le|La|Les|Une?|Mon|Ma|Mes|Votre|Bonne|El|Los|Las|Mi|Su|Lo|Gli|De|Het|Een|Goede|Buenos|Buenas|Buon|Buona)'
const BEGINS = new RegExp(`(?:^|[.!?\\n][ \\t]*)(?!(?:${FIRST_WORDS}|${GREETING}|${TITLE})(?!\\p{L}))(${WORD}(?:[ \\t]+${WORD}){1,2})(?![\\p{L}])`, 'gu')
/** In German "Neue Rechnung" begins a sentence as often as a name does. */
const IS_GERMAN = /(?<!\p{L})(?:und|der|das|ist|nicht|ich|wir|eine?|bitte|für)(?!\p{L})/iu
/** What follows a greeting and is nobody's name. */
const NOBODY = /^(?:Sir|Madam|Sirs|Team|All|Everyone|Support|Customer|Service|Damen|Herren|Herr|Frau|Zusammen|Ihr|Sie|Mr|Mrs|Ms|Dr|There|Again|You|The|Your|My|This)(?!\p{L})/u
const MOST_NAMES = 10

export interface PerhapsNames {
  names: string[]
  /** The text is in a script in which names cannot be looked for. */
  isBlind: boolean
}

/** What a person should look at. Text that the replacer made is not named again. */
export function perhapsNames(text: string): PerhapsNames {
  const names = new Set<string>()
  for (const pattern of [...LOOKS_LIKE, TWO_WORDS, ...(IS_GERMAN.test(text) ? [] : [BEGINS])]) {
    for (const match of text.matchAll(pattern)) {
      for (const name of notMadeUp(match[1]!.replace(/\s+/g, ' '))) {
        // with the flag `i`, a word in small letters fits too
        if (/^\p{Lu}/u.test(name) && !NOBODY.test(name)) names.add(name)
      }
      if (names.size >= MOST_NAMES) break
    }
  }
  return { names: [...names], isBlind: NO_CAPITALS.test(text) }
}

/** What stands around the names that the replacer made: of "Maria Ada Example" it is "Maria", and only that is in the file. */
function notMadeUp(name: string): string[] {
  if (name.startsWith('Example Street')) return []
  const parts: string[][] = [[]]
  for (const word of name.split(' ')) {
    if (GIVEN.includes(word) || FAMILY.includes(word)) parts.push([])
    else parts.at(-1)!.push(word)
  }
  return parts.filter((words) => words.length > 0).map((words) => words.join(' '))
}
