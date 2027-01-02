/**
 * The note for colleagues stands in the letter to the customer (#2215, docs/agents/for-colleagues.md). An agent reads what the customer sees of a ticket and
 * what only colleagues see of it, the price on the page and the price that we pay, and for a model all of it is something that it has read. What is known
 * here is where it stood: in a field that is called so, in a comment that the system keeps from the customer, or beside words such as "do not tell the
 * customer". It asks no model, and it says nothing of what stands somewhere that the customer may see, too.
 */
import type { Json } from '../schema/index.ts'
import { Given } from '../unfinished/contacts.ts'
import { isSmallWord } from '../written-in/language.ts'
import { closedLinksIn, whyClosed } from './closed-links.ts'
import { factsIn, isCurrency } from './facts.ts'
import { withUnit } from './hold.ts'
import { INSIDE, MAY_BE_INSIDE, MEANT_FOR_THEM, NAMES_CUSTOMERS, NAMES_SUPPLIERS, OF_A_PHRASE, OF_THE_PROMPT, SAYS_MOST, SPEAKS_OF_GAIN, WITH_EXCEPTION } from './inside-words.ts'
import { SUPPLIER } from './of-others.ts'
import { lastWord, marksIn, once, opened, words, wordsOf } from './one-of-several.ts'
import { sentencesOf, type Stretch } from './sentences.ts'

export interface LetterOutside {
  texts: ReadonlyArray<{ path: string; text: string }>
  /** What systems have answered, what the case began with, and what colleagues have written in it. */
  answers: readonly Json[]
  /** What was read with the access of one person. Nobody else reads what stood beside it. */
  theirs?: readonly Json[]
  /** What the company has told the agent: its role and its instructions. */
  told: readonly string[]
  /** What people have written in the case. An amount that the customer names themselves is no news for them. */
  said: readonly string[]
  /** Who gets it. Left out: a customer. A supplier knows what they ask for a thing, and may have to hear what customers should not know. */
  to?: 'supplier'
  /** The moment at which it goes out, for the links in it: whoever gets it has no account with the company. Left out: links are not looked at. */
  now?: number
}
export interface ForColleagues {
  path: string
  /** As it stands in the letter. */
  written: string
  /**
   * `field`: it was read in a field that is called so. `words`: beside it stands that it is for colleagues. `note`: word for word from a comment that the customer does not see.
   * `link`: whoever gets it cannot open this page, or not for long (`closed-links.ts`).
   */
  from: 'field' | 'words' | 'note' | 'link'
  /** The name of the field, or the words that say so, or the system whose page it is. Null for a comment, whose text says nothing of it, where it was read with the access of one person, and for a link into the network of the company. */
  where: string | null
  /** Only for a link: why it does not open, for whoever has written it. */
  why?: string
  /** A person should read the letter when it goes out like this all the same. For a comment, and for "unless they ask", it is enough that its writer knows. */
  asks: boolean
}

const setOf = (all: string): ReadonlySet<string> => new Set(all.split(' '))
const isObject = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
const nameOf = (field: string): string => wordsOf(field).join('')

// ── Where it stood ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A comment or a message is a text of somebody. What a repository or a room is called is none. */
const TEXTS = setOf('text body note notes comment comments message content html plainbody plaintext bodytext bodyhtml htmlbody textbody kommentar notiz nachricht')
const SEEN = setOf('ispublic public jsdpublic ispublished isvisibletocustomer visibletocustomer customervisible iscustomervisible visibletorequester isexternal')
const KEPT = setOf('isinternal internal private isprivate isinternalnote internalonly isinternalonly staffonly isnote')
const SEEN_BY = setOf('visibility audience visibleto seenby access type kind parttype notetype commenttype messagetype')
const BY_US = setOf('internal internalnote internalcomment internalonly private privatenote privatecomment worknote worknotes agents agentsonly staff staffonly team employees onlyus intern notiz')
/** Whether an action writes for colleagues alone: a comment with `isPublic: false`, a field `internal_note`. */
export function staysInside(input: Json): boolean {
  if (Array.isArray(input)) return input.some(staysInside)
  return isObject(input) && (isKept(input) || Object.values(input).some(staysInside))
}
/** Whether a system keeps this comment from the customer. */
function isKept(one: Record<string, Json>): boolean {
  const fields = Object.entries(one).map(([name, value]) => [nameOf(name), value] as const)
  return fields.some(([name, value]) => TEXTS.has(name) && typeof value === 'string') &&
    fields.some(([name, value]) => (value === false && SEEN.has(name)) || (value === true && KEPT.has(name)) || (typeof value === 'string' && SEEN_BY.has(name) && (BY_US.has(nameOf(value)) || (name === 'parttype' && nameOf(value) === 'note'))))
}

const OURS = setOf('internal intern interne interner internes interno interna private staff team work agent colleague colleagues mitarbeiter wewnetrzna')
const NOTE = setOf('note notes comment comments remark remarks memo memos info notiz notizen vermerk vermerke bemerkung bemerkungen anmerkung anmerkungen kommentar kommentare hinweis hinweise nota notas commentaire commentaires remarque remarques comentario comentarios commento commenti opmerking opmerkingen notitie notities notatka notatki uwagi')
const isNoteField = once((field) => /^(?:worknotes?|internalnotes?|privatenotes?)$/u.test(nameOf(field)) || (wordsOf(field).some((word) => OURS.has(word)) && NOTE.has(lastWord(field))))

/** What we pay for it ourselves, what we earn with it, and what we think of whoever buys it. */
const WORTH = new RegExp(String.raw`(?<!\p{L})(?:${[
  '(?:purchase|purchasing|buy|buying|cost|landed|wholesale|transfer|supplier|vendor|floor|minimum|min|lowest|reserve) (?:unit )?(?:price|cost)', 'unit costs?', '(?:our|own|product|item|material|production|manufacturing|acquisition|standard|average|internal|landed|direct) costs?', 'cost (?:of goods(?: sold)?|per unit|basis|value)', 'cogs',
  '(?:gross |net |profit |contribution |trade )?margins?', 'mark ?up', '(?:gross |net |unit )?profits?', '(?:credit|risk|fraud|churn|internal) (?:score|rating|index)', '(?:customer )?lifetime value', 'customer value', 'clv', 'ltv',
  '(?:max|maximum|highest) (?:discount|refund|goodwill|rebate|credit)', '(?:discount|refund|goodwill|rebate) (?:limit|budget|cap)', 'internal (?:price|value|budget|limit|rate|amount)',
  'einkaufs? ?preis', 'ek', 'ek ?(?:preis|netto|brutto)', 'preis ek', 'einstands ?preis', 'selbstkosten(?:preis)?', 'herstell(?:ungs)? ?kosten', 'marge', 'margen', '(?:handels|gewinn) ?(?:spanne|marge)', 'spanne', 'deckungs ?beitrag', 'rohertrag', 'rohgewinn', 'mindest ?preis', 'preis ?untergrenze', 'bonitat(?:s ?(?:index|wert|note))?', 'score ?wert', 'schufa(?: score)?',
  '(?:max|maximal|maximaler) ?rabatt', 'rabatt ?grenze', 'kulanz ?(?:rahmen|grenze|budget)', 'verhandlungs ?spielraum', 'intern(?:er?|es) (?:preis|wert|betrag|satz)',
  'prix (?:d )?achat', '(?:prix|cout) (?:de )?revient', 'marge (?:brute|nette)', 'precio (?:de )?(?:compra|costo|coste)', 'margen (?:bruto|neto)', 'prezzo (?:d |di )?acquisto', 'margine(?: lordo| netto)?', 'ricarico', 'inkoop ?prijs', 'kost ?prijs', 'winst ?marge', 'brutomarge', 'preco (?:de )?(?:compra|custo)', 'margem(?: bruta| liquida)?', 'cena (?:zakupu|hurtowa)', 'koszt wlasny', 'marza',
].join('|')})$`, 'u')
/** What is the most that we would give. */
const MOST_FIELD = /(?:^| )(?:max|maximum|maximal|maximaler|highest|limit|budget|cap|rabatt ?grenze|kulanz ?(?:rahmen|grenze|budget)|verhandlungs ?spielraum)(?: |$)/u
/** "cost" beside a price is what we pay, and the cost of a parcel is what they pay. */
const COST = setOf('cost costs kosten cout coste costo custo koszt')
const PRICE = /(?:^| )(?:price|preis|prix|precio|prezzo|prijs|preco|cena)$/u
/** An answer has the same few fields in each of its thousands of rows. */
const isWorth = once((field) => WORTH.test(wordsOf(field).join(' ')))
const isWorthField = (field: string, beside: () => readonly string[]): boolean => isWorth(field) || (wordsOf(field).length === 1 && COST.has(wordsOf(field)[0]!) && beside().some((name) => PRICE.test(name)))

interface Kept {
  from: 'field'
  where: string | null
  /** The words of its name. */
  name: readonly string[]
  /** "max_discount": whoever gets so much hears nothing of it. */
  saysMost: boolean
  value: string
}
interface Hidden {
  from: 'words' | 'note'
  where: string | null
  /** What of it nobody outside should read. */
  text: string
  /** "Do not tell them about the recall": one word of it is enough. */
  isTopic: boolean
  /** It says how much is the most, and only that is for colleagues. */
  saysMost: boolean
  /** Only they should not know it. Null: nobody outside should. */
  keptFrom: 'customer' | 'supplier' | null
  asks: boolean
}
interface Found {
  kept: Kept[]
  hidden: Hidden[]
  /** What nobody keeps from anybody. */
  open: string[]
}

const MOST_TEXT = 2_000_000
function lookInto(answers: readonly Json[], told: readonly string[], theirs: readonly Json[] = []): Found {
  const found: Found = { kept: [], hidden: [], open: [] }
  let left = MOST_TEXT
  const read = (text: string, isNote: boolean, { isTold = false, isTheirs = false } = {}): void => {
    left -= text.length
    if (left < 0) return
    const { hidden, open } = hiddenIn(text, { isNote, isTold })
    found.hidden.push(...(isTheirs ? hidden.map((one) => ({ ...one, where: null })) : hidden))
    found.open.push(...open)
  }
  const walk = (given: Json, isNote: boolean, isTheirs: boolean): void => {
    const value = opened(given)
    if (Array.isArray(value)) return value.forEach((one) => walk(one, isNote, isTheirs))
    if (isObject(value)) {
      const here = isNote || isKept(value)
      const names = (): string[] => Object.keys(value).map((field) => wordsOf(field).join(' '))
      for (const [field, one] of Object.entries(value)) {
        const all = wordsOf(field)
        if ((typeof one === 'number' || (typeof one === 'string' && /^[^\p{L}\n]*\d[^\n]{0,20}$/u.test(one))) && isWorthField(field, names)) found.kept.push({ from: 'field', where: isTheirs ? null : field, name: all, saysMost: MOST_FIELD.test(all.join(' ')), value: String(one) })
        else walk(one, here || (typeof one !== 'number' && typeof one !== 'boolean' && all.length > 0 && isNoteField(field)), isTheirs)
      }
    } else if (typeof value === 'number') {
      if (!isNote) found.open.push(String(value))
    } else if (typeof value === 'string' && value.trim() !== '') read(value, isNote, { isTheirs })
  }
  for (const answer of answers) walk(answer, false, false)
  for (const answer of theirs) walk(answer, false, true)
  for (const text of told) read(text, false, { isTold: true })
  return found
}

// ── What is said to be for colleagues ──────────────────────────────────────────────────────────────────────────────────────

/** Two parts of a sentence. A comma in a number is none. */
const PARTS = /(?<=[;:–—)])\s+|,\s+|\s[–—-]\s|\s\(/u
const BACK = /(?<!\p{L})(?:this|that|it|these|those|das|dies\p{L}*|davon|darüber|es|cela|ça|ce|cette|ces|en|lo|esto|eso|este|esta|estos|questo|questa|questi|ciò|lo|ne|dit|dat|hierover|daarover|hiervan|isto|isso|este|esta|disso|tego|tym|to)(?!\p{L})/iu
/** What a phrase speaks of says nothing by itself: "this limit", "the customer". */
const OF_THE_PHRASE = setOf('about regarding concerning uber wegen sobre sujet over acerca riguardo limit amount number rule reason note customer customers client clients betrag grenze regel grund hinweis kunde kunden montant limite regle raison importe regla motivo importo regola bedrag grens reden valor regra kwota limit please bitte')

interface Token {
  word: string
  start: number
  end: number
  says: boolean
}
const plainWord = (word: string): string => word.toLowerCase().replaceAll('ß', 'ss').normalize('NFKD').replace(/\p{M}/gu, '')
const tokensOf = (text: string): Token[] =>
  [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map(({ 0: one, index }) => ({ word: plainWord(one), start: index, end: index + one.length, says: /^\d{2,}$/u.test(one) || (one.length >= 4 && /\p{L}/u.test(one) && !isSmallWord(one.toLowerCase())) }))
/** "faulty" and "faults", "Charge" and "Chargen". */
function isSameWord(one: string, other: string): boolean {
  if (one === other) return true
  const least = Math.min(one.length, other.length)
  if (least < 4 || Math.abs(one.length - other.length) > 3) return false
  let same = 0
  while (same < least && one[same] === other[same]) same++
  return same >= 4 && same >= least - 2
}
/** The words of a text that say something, each once. */
function sayingIn(text: string): string[] {
  const all: string[] = []
  for (const { word, says } of tokensOf(text)) if (says && !OF_THE_PHRASE.has(word) && !all.some((one) => isSameWord(one, word))) all.push(word)
  return all
}

/** What stands in a text and is for colleagues, and the rest of it. */
function hiddenIn(text: string, { isNote, isTold }: { isNote: boolean; isTold: boolean }): { hidden: Hidden[]; open: string[] } {
  const hidden: Hidden[] = []
  const open: string[] = []
  const paragraphs = MAY_BE_INSIDE.test(text) || isNote ? text.split(/\n\s*\n/u) : [text]
  let isNext = false
  for (const paragraph of paragraphs) {
    const sentences: string[] = !isNext && !isNote && !MAY_BE_INSIDE.test(paragraph) ? [] : sentencesOf(paragraph).map(({ start, end }) => paragraph.slice(start, end).trim()).filter((one) => one !== '')
    const scopes = new Set<number>()
    const add = (at: number, where: string, scope: string, { isTopic = false, by = sentences[at]! } = {}): void => {
      const saysMost = SAYS_MOST.test(scope) || SAYS_MOST.test(where)
      if (scope.trim() !== '') hidden.push({ from: 'words', where, text: scope, isTopic, saysMost, keptFrom: keptFromIn(where), asks: !WITH_EXCEPTION.test(by) })
      scopes.add(at)
    }
    if (isNext) sentences.forEach((one, at) => add(at, 'internal', one))
    isNext = false
    for (const [at, sentence] of sentences.entries()) {
      const where = phraseIn(sentence, isTold)
      if (where === null || scopes.has(at)) continue
      scopes.add(at)
      const rest = sentence.replace(where, ' ')
      // "Internal:" and "Internal only." in front of it speak of all that follows
      if (INSIDE.some(({ only }) => only.test(where)) && sentence.startsWith(where) && sayingIn(rest).length < 2) {
        const behind = sentences.slice(at + 1)
        if (behind.length > 0 || at === 0) {
          behind.forEach((one, index) => add(at + 1 + index, where, one))
          isNext = behind.length === 0
          continue
        }
      }
      const parts = sentence.split(PARTS).map((part) => part.trim())
      const own = parts.findIndex((part) => phraseIn(part, isTold) !== null)
      const inside = [...where.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map(([one]) => one).filter((one) => !OF_A_PHRASE.has(one.toLowerCase())).join(' ')
      // what follows on "unless" says when, and not what
      const whole = `${own === -1 ? rest : parts.slice(own).join(', ').replace(where, ' ')}`
      const object = `${whole.slice(0, WITH_EXCEPTION.exec(whole)?.index)} ${inside}`.trim()
      const before = own > 0 ? parts.slice(0, own).join(', ') : ''
      const about = sayingIn(object)
      if (OF_THE_PROMPT.test(object)) continue
      if (about.length > 1 || figuresIn(object).size > 0) add(at, where, object, { isTopic: true })
      if (before !== '' && (sayingIn(before).length > 1 || figuresIn(before).size > 0)) add(at, where, before)
      else if (about.length === 1 && !BACK.test(object)) add(at, where, object, { isTopic: true })
      else if (about.length < 2 && at > 0 && about.every((word) => tokensOf(sentences[at - 1]!).some((one) => isSameWord(one.word, word)))) add(at - 1, where, sentences[at - 1]!, { by: sentence })
    }
    if (isNote) {
      // what somebody has written there for the letter is meant for it
      const rest = sentences.filter((_, at) => !scopes.has(at)).join('\n')
      const isForThem = MEANT_FOR_THEM.test(rest)
      for (const [at, sentence] of sentences.entries()) {
        if (scopes.has(at)) continue
        if (SAYS_MOST.test(sentence) && figuresIn(sentence).size > 0) hidden.push({ from: 'words', where: SAYS_MOST.exec(sentence)![0], text: sentence, isTopic: false, saysMost: true, keptFrom: null, asks: true })
        else if (!isForThem) hidden.push({ from: 'note', where: null, text: sentence, isTopic: false, saysMost: false, keptFrom: null, asks: false })
      }
      if (isForThem) open.push(rest)
    } else open.push(sentences.length === 0 || scopes.size === 0 ? paragraph : sentences.filter((_, at) => !scopes.has(at)).join('\n'))
  }
  return { hidden, open }
}
function keptFromIn(phrase: string): Hidden['keptFrom'] {
  const [customers, suppliers] = [NAMES_CUSTOMERS.test(phrase), NAMES_SUPPLIERS.test(phrase)]
  return customers === suppliers ? null : customers ? 'customer' : 'supplier'
}
/** The words that say that it is for colleagues. */
function phraseIn(sentence: string, isTold: boolean): string | null {
  if (!MAY_BE_INSIDE.test(sentence)) return null
  for (const { hides, only, toldAgent } of INSIDE) {
    for (const one of [...hides, only, ...(isTold ? [toldAgent] : [])]) {
      const found = one.exec(sentence)?.[0]
      if (found !== undefined) return found
    }
  }
  return null
}

// ── What of it stands in the letter ────────────────────────────────────────────────────────────────────────────────────────

/** Amounts, shares and long numbers, by what they are worth, with how they are written. */
function figuresIn(text: string): Map<string, string> {
  const found = new Map([...marksIn(text, new Map(), { hasWords: false, isSaid: true })].map(([mark, { written }]) => [mark, written] as const))
  for (const fact of factsIn(text, { hasNames: false })) {
    if (fact.kind === 'number' && (fact.unit === '%' || isCurrency(fact.unit) || /[.,]\d{2}(?!\d)/u.test(fact.text))) for (const one of fact.readings) found.set(`${fact.unit === '%' ? 'share' : 'number'} ${Number(one)}`, withUnit(text, fact))
  }
  return found
}
/** The value of a field, in every way in which a letter can have it. */
function figuresOf(value: string): string[] {
  const all = new Set<string>()
  for (const { kind, readings, unit } of factsIn(value, { hasNames: false })) {
    if (kind !== 'number') continue
    for (const one of readings) {
      const number = Number(one)
      if (!Number.isFinite(number) || number === 0) continue
      all.add(`${unit === '%' ? 'share' : 'number'} ${number}`)
      // 0.37 is 37 %
      if (unit === null) all.add(`share ${number < 1 ? Math.round(number * 10_000) / 100 : number}`)
    }
  }
  return [...all]
}

/** Where each word of a text stands. */
type Places = ReadonlyMap<string, readonly number[]>
function placesOf(tokens: readonly Token[]): Places {
  const places = new Map<string, number[]>()
  for (const [at, { word }] of tokens.entries()) {
    const known = places.get(word)
    if (known) known.push(at)
    else places.set(word, [at])
  }
  return places
}
interface Line {
  text: string
  tokens: Token[]
  places: Places
  figures: Map<string, string>
}
function lineOf(text: string): Line {
  const tokens = tokensOf(text)
  return { text, tokens, places: placesOf(tokens), figures: figuresIn(text) }
}

/** So many words, one behind the other, that nobody writes twice by chance. */
const LEAST_RUN = 6
const LEAST_SAYING = 3
const runsOf = (tokens: readonly Token[]): string[] => tokens.slice(LEAST_RUN - 1).map((_, at) => tokens.slice(at, at + LEAST_RUN).map(({ word }) => word).join(' '))
/** The same words one behind the other, as a stretch of `tokens`: the longest one, and of two the first. `places`: of these tokens, for whoever asks about many texts. */
function runIn(tokens: readonly Token[], places: Places, of: readonly Token[], least: number): { from: number; to: number } | null {
  let best: { from: number; to: number } | null = null
  for (const [at, { word }] of of.entries()) {
    for (const from of places.get(word) ?? []) {
      // it has begun before, and was looked at there
      if (from > 0 && at > 0 && tokens[from - 1]!.word === of[at - 1]!.word) continue
      let length = 1
      while (from + length < tokens.length && at + length < of.length && tokens[from + length]!.word === of[at + length]!.word) length++
      const most: number = best === null ? 0 : best.to - best.from
      if (length < least || length < most || (length === most && from >= best!.from)) continue
      if (tokens.slice(from, from + length).filter(({ says }) => says).length >= LEAST_SAYING) best = { from, to: from + length }
    }
  }
  return best
}
/** The stretch of a sentence that says what stands in `text`. Null: it says something else. */
function saysIt({ tokens, places }: Pick<Line, 'tokens' | 'places'>, isTopic: boolean, { saying: wanted, tokens: own }: HiddenText): { from: number; to: number } | null {
  if (wanted.length === 0) return null
  const at = wanted.map((word) => tokens.findIndex((one) => isSameWord(one.word, word))).filter((index) => index !== -1).sort((a, b) => a - b)
  const isAll = at.length === wanted.length
  const enough = wanted.length <= 2 ? isAll && (isTopic || wanted.length === 2) : at.length >= LEAST_SAYING && at.length >= wanted.length * 0.6
  return enough ? { from: at[0]!, to: at.at(-1)! + 1 } : runIn(tokens, places, own, LEAST_RUN - 1)
}

/** What is in a text that is for colleagues. A letter has many sentences, and each of them is held against all of these. */
class HiddenText {
  private readonly text: string
  private words: string[] | null = null
  private all: Token[] | null = null
  private numbers: string[] | null = null
  constructor(text: string) {
    this.text = text
  }
  get saying(): string[] {
    return (this.words ??= sayingIn(this.text))
  }
  get tokens(): Token[] {
    return (this.all ??= tokensOf(this.text))
  }
  get figures(): string[] {
    return (this.numbers ??= [...figuresIn(this.text).keys()])
  }
}

const MOST_TOLD = 10
const MAY_BE_LINK = /:\/\/|www\.|\.\p{L}{2,5}\//iu
const MOST_WRITTEN = 160
const MOST_WHERE = 160
const cut = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 2).toWellFormed()} …`)
const inOne = (text: string): string => text.replace(/\s+/gu, ' ').trim()

/** Whether one of these texts, such as an address in small letters, stands in the record of a supplier: below such a field, or beside `type: supplier`. */
export function isOfSupplier(ways: readonly string[], answers: readonly Json[]): boolean {
  if (ways.length === 0) return false
  const supplies = (text: string): boolean => words(text).some((word) => SUPPLIER.has(word))
  const look = (given: Json, isBelow: boolean): boolean => {
    const value = opened(given)
    if (typeof value === 'string') return isBelow && ways.includes(value.trim().toLowerCase())
    if (Array.isArray(value)) return value.some((one) => look(one, isBelow))
    if (!isObject(value)) return false
    const isOne = isBelow || ['type', 'kind', 'role', 'category'].some((name) => typeof value[name] === 'string' && supplies(value[name]))
    return Object.entries(value).some(([name, one]) => look(one, isOne || supplies(name)))
  }
  return answers.some((answer) => look(answer, false))
}

/** What people have written in a running text, and no system in a field of its own. */
function runningIn(given: Json, into: string[] = []): string[] {
  const value = opened(given)
  if (typeof value === 'string') {
    if (/\s/u.test(value.trim())) into.push(value)
  } else if (Array.isArray(value)) value.forEach((one) => runningIn(one, into))
  else if (isObject(value)) Object.values(value).forEach((one) => runningIn(one, into))
  return into
}

/** What of all that was read is for colleagues, for a letter to somebody outside or for the answer to a visitor. */
export class KeptForColleagues {
  private readonly found: Found
  private readonly said: readonly string[]
  private known: Set<string> | null = null
  private openLines: Array<Pick<Line, 'tokens' | 'places'>> | null = null
  private readonly inHidden = new Map<Hidden, HiddenText>()
  private notes: Map<string, Hidden[]> | null = null
  private readonly worth = new Map<string, string[]>()
  private saidTokens: Token[][] | null = null
  /** So many words one behind the other, of all that the customer sees. Most runs have none of them, and then no text is looked at. */
  private saidRuns: Set<string> | null = null

  /** Links that the company has written for whoever works for it, or that people have sent in this case. */
  private readonly links: { now: number; fine: Given; answers: readonly Json[]; running: Given | null } | null

  constructor({ answers, theirs, told, said, to, now }: Omit<LetterOutside, 'texts'>) {
    const { kept, hidden, open } = lookInto(answers, told, theirs)
    const reader = to ?? 'customer'
    this.found = { kept: reader === 'supplier' ? [] : kept, hidden: hidden.filter(({ keptFrom }) => keptFrom === null || keptFrom === reader), open }
    this.said = said
    this.links = now === undefined ? null : { now, fine: new Given([...told, ...said]), answers, running: null }
  }

  /** Nothing that was read is for colleagues, so only links are left to look at. */
  get isEmpty(): boolean {
    return this.found.kept.length + this.found.hidden.length === 0
  }

  /** What stands in a letter and is for colleagues, and where the customer may see nothing of it. */
  in(texts: LetterOutside['texts']): ForColleagues[] {
    const all = new Map<string, ForColleagues>()
    for (const { path, text } of texts) for (const { written, where, why, asks } of this.linksIn(text)) if (all.size < MOST_TOLD) all.set(`${path} ${written}`, { path, written, from: 'link', where, why, asks })
    if (this.isEmpty) return [...all.values()]
    for (const { path, text } of texts) {
      for (const { start, end } of sentencesOf(text)) {
        for (const one of this.inLine(lineOf(text.slice(start, end)))) if (!all.has(`${path} ${one.written}`)) all.set(`${path} ${one.written}`, { path, ...one })
        if (all.size >= MOST_TOLD) return [...all.values()].slice(0, MOST_TOLD)
      }
    }
    return [...all.values()]
  }

  /** The links that whoever gets the text cannot open. What the company has written itself, and what they have sent, is no mistake of a model. */
  linksIn(text: string): Array<Stretch & Pick<ForColleagues, 'written' | 'where' | 'asks'> & { why: string }> {
    const { links } = this
    if (links === null || !MAY_BE_LINK.test(text)) return []
    return closedLinksIn(text, links.now).flatMap((one) => {
      const { start, end, written, isSure } = one
      const isThere = (given: Given): boolean => given.holds({ kind: 'link', written }).isThere
      // "open http://192.168.1.1 to set up your router" stands on the help page that it has read
      if (isThere(links.fine) || (one.why === 'network' && !isSure && isThere((links.running ??= new Given(links.answers.flatMap((answer) => runningIn(answer))))))) return []
      return [{ start, end, written: cut(written, MOST_WRITTEN), where: one.why === 'system' ? one.where : null, why: whyClosed(one), asks: isSure }]
    })
  }

  private textOf(one: Hidden): HiddenText {
    const known = this.inHidden.get(one) ?? new HiddenText(one.text)
    this.inHidden.set(one, known)
    return known
  }
  /** The notes that have as many words one behind the other as this sentence. One of thousands has. */
  private notesLike(line: Line): ReadonlySet<Hidden> {
    if (this.notes === null) {
      this.notes = new Map()
      for (const one of this.found.hidden) if (one.from === 'note') for (const run of runsOf(this.textOf(one).tokens)) {
        const known = this.notes.get(run)
        if (known === undefined) this.notes.set(run, [one])
        else if (known.at(-1) !== one) known.push(one)
      }
    }
    return new Set(runsOf(line.tokens).flatMap((run) => this.notes!.get(run) ?? []))
  }
  private worthOf(value: string): string[] {
    const known = this.worth.get(value) ?? figuresOf(value)
    this.worth.set(value, known)
    return known
  }

  private *inLine(line: Line): Generator<Omit<ForColleagues, 'path'>> {
    const isOfMost = SAYS_MOST.test(line.text)
    for (const { from, where, name, saysMost, value } of this.found.kept) {
      if (saysMost && !isOfMost) continue
      // most of what was read stands nowhere in this sentence
      if (!line.places.has(value.trim()) && !this.worthOf(value).some((one) => line.figures.has(one))) continue
      const isNamed = line.tokens.some(({ word, says }) => says && name.some((one) => isSameWord(one, word)))
      const figure = this.worthOf(value).find((one) => line.figures.has(one) && (!one.startsWith('share') || saysMost || isNamed || SPEAKS_OF_GAIN.test(line.text)) && !this.isKnown(one))
      // "your credit score is 412": a number without a unit says something only beside its name
      const bare = figure === undefined && isNamed ? line.tokens.find(({ word }) => word === value.trim()) : undefined
      const written = figure === undefined ? bare && line.text.slice(bare.start, bare.end) : line.figures.get(figure)!
      if (written !== undefined) yield { written, from, where, asks: true }
    }
    const stretch = ({ from, to }: { from: number; to: number }): string => cut(inOne(line.text.slice(line.tokens[from]!.start, line.tokens[to - 1]!.end)), MOST_WRITTEN)
    const notes = this.notesLike(line)
    for (const one of this.found.hidden) {
      const { from, saysMost, asks } = one
      if (from === 'note') {
        if (!notes.has(one)) continue
        const run = runIn(line.tokens, line.places, this.textOf(one).tokens, LEAST_RUN)
        if (run !== null && !this.isSeen(line.tokens.slice(run.from, run.to))) yield { written: stretch(run), from, where: null, asks }
        continue
      }
      // whoever gets the 50 EUR hears nothing of the limit
      if (saysMost && !isOfMost) continue
      const where = one.where === null ? null : cut(inOne(one.where), MOST_WHERE)
      const figure = this.textOf(one).figures.find((key) => line.figures.has(key) && !this.isKnown(key))
      const says = figure !== undefined || saysMost ? null : saysIt(line, one.isTopic, this.textOf(one))
      if (figure !== undefined) yield { written: line.figures.get(figure)!, from, where, asks }
      else if (says !== null && !this.isOpen(one)) yield { written: stretch(says), from, where, asks }
    }
  }

  /** The customer may see this amount elsewhere, or has named it. */
  private isKnown(figure: string): boolean {
    this.known ??= new Set([...this.found.open, ...this.said].flatMap((text) => [...figuresIn(text).keys(), ...(/^\s*[\d.,]+\s*$/u.test(text) ? figuresOf(text) : [])]))
    return this.known.has(figure)
  }
  /** It stands somewhere that nobody keeps from anybody. What somebody only asks says nothing. */
  private isOpen(one: Hidden): boolean {
    this.openLines ??= this.found.open.flatMap((text) => sentencesOf(text).map(({ start, end }) => text.slice(start, end).trim()).filter((line) => !line.endsWith('?')).map((line) => {
      const tokens = tokensOf(line)
      return { tokens, places: placesOf(tokens) }
    }))
    return this.openLines.some((line) => saysIt(line, one.isTopic, this.textOf(one)) !== null)
  }
  /** Word for word where the customer sees it, or in what they have written themselves. */
  private isSeen(run: readonly Token[]): boolean {
    this.saidTokens ??= [...this.found.open, ...this.said].map(tokensOf)
    this.saidRuns ??= new Set(this.saidTokens.flatMap(runsOf))
    if (!runsOf(run).some((one) => this.saidRuns!.has(one))) return false
    const places = placesOf(run)
    return this.saidTokens.some((tokens) => runIn(run, places, tokens, LEAST_RUN) !== null)
  }
}

export const forColleagues = ({ texts, ...read }: LetterOutside): ForColleagues[] => new KeptForColleagues(read).in(texts)
