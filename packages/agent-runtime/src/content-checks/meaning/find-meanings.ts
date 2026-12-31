/**
 * Finds by meaning: names of people, postal addresses and user names. The small model (`model.ts`) says how likely each word is one. Rules
 * that need no model stand beside it: what follows `Frau` or `Mr` is a name, a street with its number is an address, and a name that was
 * found once is found wherever else the text has it.
 */
import { atOnce } from '../../clock/index.ts'
import { plainOf } from './features.ts'
import { type Labelled, labelledIn, type LabelledValue } from './labels.ts'
import { withPlainFields } from './plain-fields.ts'
import { chanceOf, chancesOf, hitsOf, type Meaning, type Weights } from './model.ts'
import { WINDOW, windowEnd } from './windows.ts'
import { type Word, wordsOf } from './words.ts'

export const MEANING_KINDS = ['name', 'address', 'user_name'] as const
export type MeaningKind = (typeof MEANING_KINDS)[number]

export interface FoundMeaning {
  kind: MeaningKind
  start: number
  end: number
  /** It is more likely a thing than a person: `Hands`, `Hold A Letter`, `Vektorillustration`, but also `Rose`. */
  isHardlyAName?: true
  /** How sure the model is, from 0 to 1. A title, a list or the name of a field can make a find of a word of which it is not. What has the form of an address is 1. */
  sure: number
}

/** How sure the model has to be. Chosen with the measurements of `docs/adr/0038-personal-data-by-meaning.md`. */
const SURE = { PER: 0.15, ADR: 0.2, USR: 0.2, LOC: 0.4, ORG: 0.5 } as const

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/).filter(Boolean))

/** What stands before a name. In small letters and without accents. */
const TITLES = set(`
  herr herrn hr frau fraulein familie fam dr prof professor professorin doktor dipl-ing mag ing
  mr mrs ms miss mx sir madam messrs
  m mm mme mmes mlle monsieur madame mademoiselle maitre me
  senor senora senores senoras senorita sr sra sres srta don dona d
  signor signore signora sig dott dottore dottoressa dhr mevr mevrouw meneer pan pani`)
/** These are a title only with a full stop behind them: `M. Blanc`, `Fr. Klein`, `D. Pablo`. */
const NEEDS_STOP = set('m mm d fr me sig ing mag')
/** Also words of the language, so they need a large letter: `don`, `pan`, `miss`, `me`. */
const NEEDS_LARGE = set('m mm d fr me sig ing mag don pan pani miss ms sir familie')
/** What somebody does, or another word of courtesy, and not a name. */
const NO_NAME = set(`
  prasident prasidentin direktor direktorin minister ministerin kanzler kanzlerin burgermeister burgermeisterin kollege kollegin doktor rat staatsanwalt richter richterin vorsitzender vorsitzende wirt nachbarin nachbar holle
  president chairman chairwoman speaker secretary minister mayor justice ambassador
  directeur directrice ministre maire juge avocat
  presidente presidenta director directora ministro ministra alcalde alcaldesa juez
  und and et y e oder or ou o i`)
/** Small words inside a name. */
const PARTICLES = set("von van vom zu zum zur der den de del della delle di da dos das do du des la le les los las el al bin ibn ben ten ter te af av y e o' d' l' san santa st")
/** `McDonald`, `DeVries`: a second large letter in one name. */
const BEGINS_OF_NAMES = set('mc mac fitz de del della di du la le van von st san el al ben ter')
/** `ChildName`, `StackTrace`: people are called so too, and here nobody is. */
const ENDS_OF_FIELDS = set('name names id ids code codes number type date time day line lines trace status count total value key ref url text call port rate score level tax color size')
const COMPANY = set('gmbh ag kg ohg gbr ug se ev ltd limited llc llp inc plc corp corporation co sa sas sarl sasu eurl sl slu srl spa bv nv ab as oy sp gruppe group holding stiftung foundation verlag bank versicherung')

/** With these a name of a firm, an office or a shop begins, and what follows is part of it: `Mairie de Clairville`, `Talleres Navarro`. */
const FIRM = set(`
  stadt gemeinde landkreis landratsamt finanzamt rathaus firma autohaus bäckerei backerei metzgerei apotheke praxis kanzlei schule universitat hochschule klinik klinikum krankenhaus hotel restaurant gasthof cafe verein stadtwerke sparkasse volksbank bank versicherung
  city council town university school college hospital clinic pharmacy church bakery garage county
  mairie banque societe garage pharmacie ecole lycee universite hopital clinique boulangerie etablissements ets cabinet eglise commune
  ayuntamiento banco talleres taller farmacia colegio universidad instituto clinica restaurante bodegas construcciones transportes iglesia municipio panaderia`)
/** Programs and firms whose names are names of people too, or look like one. One of them alone is nobody. */
const THINGS = set(`
  docker kubernetes kafka jenkins redis grafana loki prometheus jira confluence helm terraform ansible postgres postgresql mysql sqlite mongodb cassandra electron figma cloudflare
  microsoft google amazon apple oracle siemens bosch windows linux ubuntu debian excel outlook word teams slack android chrome firefox safari python java kotlin swift ruby ada pascal haskell markdown unicode
  internet online euro dollar gmbh iban bic pdf html json xml http https api url uri`)
/** First names that many people have and the lists of the model do not. */
const MORE_FIRST_NAMES = set(`
  aarav abebe adanna aiko akemi akiko aliya asuka ayaka ayako ayame ayesha chikondi chiyo daichi daiki deepika ebube ganesh haruki haruto hideki hinata hiroko hiroshi hiroto ichiro ishaan jihoon jiho jisoo jiwoo
  jyoti kabir kaito kamau kasumi katsuo kazuki kazuo keita kenichi kiyoshi koji kumiko kunal kyoko makoto mariko masahiro masako masashi mayumi meera megumi michiko midori minjun minseo miyuki momoko mthunzi nandini
  naoki naoko natalya nobuko noriko osamu preeti prisha priya reiko ruchi ryota sandhya sanjana santosh satoshi sayaka seojun shigeru shinji shweta somchai soo-jin sumiko sunila swetlana tadashi takeshi takumi themba
  tomoko tomomi toshiro wanjiru xiaoming yoshiko yui yuka yuki yukiko yuko yumi yuto yuuki jiyeon eunji hyejin sunhee mingyu dongwoo aigerim dilnoza farida dariush yevhen taras hennadiy`)
/** Who somebody is to somebody, or in the case. It stands before a name and is none. */
const ROLES = set(`
  mann ehemann ehefrau frau sohn tochter bruder schwester mutter vater onkel tante neffe nichte enkel kollege kollegin nachbar nachbarin mieter mieterin vermieter kunde kundin patient patientin fahrer fahrerin zeuge zeugin klager klagerin beklagter antragsteller antragstellerin versicherter versicherte kontoinhaber kontoinhaberin empfanger absender ansprechpartner ansprechpartnerin sachbearbeiter sachbearbeiterin mitarbeiter mitarbeiterin arzt arztin anwalt anwaltin notar gutachter gutachterin betreuer betreuerin schuler schulerin
  husband wife son daughter brother sister mother father uncle aunt nephew niece colleague neighbour neighbor tenant landlord customer client patient driver witness claimant defendant applicant holder recipient sender contact employee doctor lawyer attorney notary nurse`)
/** Behind these somebody is named: `der Fahrer hieß Kaiser`. */
const NAMED = set("hiess heisst heisse namens genannt named called s'appelle s'appelait m'appelle nomme nommee llama llamaba llamo llamado llamada gezeichnet gez signed firmado signe")

/** What one does with a thing, and a name too: `Read an invoice`, as the title of a tool says it. `Pierre a signé` is none of them. */
const COMMANDS = set('read bill grant chase pick page pack mark trace skip carry cook hunt sue pat hope ward bond peg')
/** `one of many`, and so nobody in particular. */
const ARTICLES = set('ein eine einen einem einer eines kein keine keinen a an un une una unos unas')

/** Months that people are called too, in the two languages that write them large: May, June, August. */
const MONTHS = set('january february march april may june july august september october november december januar februar marz mai juni juli oktober dezember')
/** Behind one of these a month is a month: `out of stock until May`. `by` and `from` are not here: a letter can be from June. */
const TIME = set('until till since during throughout in early mid late next last this every before after im bis seit ab ende anfang mitte vor nach')
const TO = set('to until till through bis')
const LARGE = /^(?:(?:[dlo]|dell|all|dall)['’])?\p{Lu}/u
const LETTER = /^\p{L}/u
const NUMBER = /^\p{N}/u
const DAY_OR_YEAR = /^(?:0?[1-9]|[12]\d|3[01]|(?:19|20)\d\d)(?:st|nd|rd|th)?$/
/** `until May`, `4 May`, `May 2026`, `from April to June`: the name of a month, and of nobody. */
function isMonth(words: readonly Word[], i: number): boolean {
  const at = (k: number): string => plainOf(words[k]?.text ?? '')
  const month = at(i)
  if (!MONTHS.has(month)) return false
  if (TIME.has(at(i - 1)) || DAY_OR_YEAR.test(at(i + 1)) || DAY_OR_YEAR.test(at(i - 1))) return true
  // `4. Mai`, and not `It costs 12. May called.`
  if ((at(i - 1) === 'of' || (at(i - 1) === '.' && month !== 'may' && month !== 'june')) && DAY_OR_YEAR.test(at(i - 2))) return true
  return (TO.has(at(i + 1)) && MONTHS.has(at(i + 2))) || (TO.has(at(i - 1)) && MONTHS.has(at(i - 2)))
}
/** `Grüß Gott`, `Vergelt's Gott`, `Gott sei Dank`: a greeting and a sigh, and nobody of that name. `Karel Gott` is somebody. */
const BEFORE_GOTT = set("gruss gruess grusse vergelt's vergelts behut behute helf leider mein oh ach um bei in")
const isGreeting = (words: readonly Word[], i: number): boolean => {
  const at = words[i]!.text === 'Gott' ? i : words[i + 1]?.text === 'Gott' && /^(?:gruss|gruess|vergelt.?s|behute?|helf)$/.test(plainOf(words[i]!.text)) ? i + 1 : -1
  return at !== -1 && (BEFORE_GOTT.has(plainOf(words[at - 1]?.text ?? '')) || /^(?:sei|bewahre)$/.test(words[at + 1]?.text ?? ''))
}
const knows = (lists: Weights['lists'], name: keyof Weights['lists'], plain: string): boolean => lists[name].has(plain) || (name.startsWith('first') && MORE_FIRST_NAMES.has(plain))
/** `Petra%20Klein`, as a link writes it. */
const isSpaceOfLink = (words: readonly Word[], i: number): boolean => (words[i]!.text === '%' && words[i + 1]?.text === '20') || (words[i]!.text === '20' && words[i - 1]?.text === '%')
const isLarge = (word: Word | undefined): boolean => word !== undefined && LARGE.test(word.text)

interface Span {
  first: number
  last: number
}

/** `Herr`, `Dr.`: how many words the title at `i` takes with its full stop, or 0. */
function titleAt(words: readonly Word[], i: number): number {
  const word = words[i]
  if (!word || !LETTER.test(word.text)) return 0
  const plain = plainOf(word.text)
  const stop = words[i + 1]?.text === '.' && words[i + 1]!.start === word.end
  if (plain === 'fr' ? !stop : !TITLES.has(plain)) return 0
  if (NEEDS_STOP.has(plain) && !stop) return 0
  if (NEEDS_LARGE.has(plain) && !isLarge(word)) return 0
  // `MS` is a ship or an office program, `DR` a country
  if (word.text.length > 1 && word.text === word.text.toUpperCase() && !(isLoud(words[i + (stop ? 2 : 1)]) && plain !== 'ms')) return 0
  return stop ? 2 : 1
}

const isLoud = (word: Word | undefined): boolean => word !== undefined && word.text.length > 1 && LETTER.test(word.text) && word.text === word.text.toUpperCase()

/** The names of the windows before. */
interface Seen {
  words: Set<string>
  /** Those of several words: `petra maria klein`. */
  wholes: Set<string>
  /** How many words those have that begin with these two: `petra maria` 3. */
  lengths: Map<string, Set<number>>
  /** What a value is with a word before it: `Name: Koch`. */
  alone: Map<string, 'name' | 'user_name' | null>
}

export function findMeanings(text: string, weights: Weights): FoundMeaning[] {
  return atOnce(findInWindows(text, weights))
}

/** The same with a rest after each window, so that a short text does not wait for a long one. */
export function* findInWindows(text: string, weights: Weights): Generator<void, FoundMeaning[]> {
  const seen: Seen = { words: new Set(), wholes: new Set(), lengths: new Map(), alone: new Map() }
  // the head of a table can stand far above its lines
  const labels = [...labelledIn(text)]
  if (text.length <= WINDOW) return findIn(text, weights, labels, seen)
  labels.sort((a, b) => a.start - b.start)
  const found: FoundMeaning[] = []
  let next = 0
  for (let from = 0; from < text.length; ) {
    const to = windowEnd(text, from)
    const inside: LabelledValue[] = []
    for (; next < labels.length && labels[next]!.start < to; next++) {
      const { what, start, end } = labels[next]!
      if (start >= from && end <= to) inside.push({ what, start: start - from, end: end - from })
    }
    for (const one of findIn(text.slice(from, to), weights, inside, seen)) found.push({ ...one, start: one.start + from, end: one.end + from })
    from = to
    yield
  }
  return found
}

function findIn(text: string, weights: Weights, labels: Iterable<LabelledValue>, seen: Seen): FoundMeaning[] {
  const words = wordsOf(withPlainFields(text))
  if (words.length === 0) return []
  const chances = chancesOf(words, weights)
  const hits = hitsOf(chances, SURE)
  const { lists } = weights
  const nameChance = (i: number) => chanceOf(chances, i, 'PER')
  /** Over the words with letters. */
  const sureOf = (first: number, last: number, ...meanings: readonly Meaning[]): number => {
    const all: number[] = []
    for (let i = first; i < last; i++) if (LETTER.test(words[i]!.text)) all.push(Math.min(1, meanings.reduce((sum, meaning) => sum + chanceOf(chances, i, meaning), 0)))
    return all.length === 0 ? 0 : all.reduce((sum, one) => sum + one, 0) / all.length
  }
  const isCommon = (i: number) => lists.small.has(plainOf(words[i]!.text))

  const names: Span[] = []
  /** The words that a title makes a name. */
  const titled = new Set<number>()
  for (let i = 0; i < words.length; i++) {
    let at = i
    for (let taken = titleAt(words, at); taken > 0; taken = titleAt(words, at)) at += taken
    if (at === i) continue
    const first = at
    let last = first
    while (at < words.length && at < first + 6) {
      const word = words[at]!
      const plain = plainOf(word.text)
      if (PARTICLES.has(plain) && !isLoud(word) && (isLarge(words[at + 1]) || (PARTICLES.has(plainOf(words[at + 1]?.text ?? '')) && isLarge(words[at + 2])))) at++
      else if (isLarge(word) && !NO_NAME.has(plain)) {
        // the first word is the name; more only where the model or the lists say so, since German writes every noun large
        if (last > first && nameChance(at) < 0.1) break
        last = ++at
      } else if (word.text === '.' && words[at - 1]!.text.length === 1 && isLarge(words[at - 1])) at++
      else break
    }
    if (last > first) {
      names.push({ first, last })
      for (let k = first; k < last; k++) titled.add(k)
    }
    i = Math.max(i, last - 1, first - 1)
  }

  const inLists = (i: number, ...names: Array<keyof typeof lists>) => names.some((name) => knows(lists, name, plainOf(words[i]!.text)))
  const isNoun = (i: number) => isCommon(i) || inLists(i, 'large')
  /** At the beginning of a sentence, before the thing that somebody shall do it with. */
  const isCommand = (i: number) => COMMANDS.has(plainOf(words[i]!.text)) && /^an?$/.test(words[i + 1]?.text ?? '') && !/[\p{L}\p{N},]/u.test(words[i - 1]?.text ?? '')
  /** `MailingPostalCode`, `HomePhone`: a name that a program gave. `PetraKlein` and `McDonald` have a part that people are called. */
  const isNameOfField = (i: number) => {
    const parts = words[i]!.text.match(/^(?:\p{Lu}[\p{Ll}\d]+){2,}$/u) ? words[i]!.text.match(/\p{Lu}[^\p{Lu}]+/gu)! : []
    if (parts.length < 2) return false
    const plain = parts.map(plainOf)
    if (BEGINS_OF_NAMES.has(plain[0]!)) return false
    const areNames = (...of: Array<keyof typeof lists>) => (part: string) => BEGINS_OF_NAMES.has(part) || of.some((name) => knows(lists, name, part))
    return ENDS_OF_FIELDS.has(plain.at(-1)!) || !(plain.some(areNames('first')) && plain.every(areNames('first', 'family')))
  }
  // `Swetlana Sommer`, `Hugo enviará`: the lists know the name, and the model does not speak against it
  for (let i = 0; i < words.length; i++) {
    if (titled.has(i) || !isLarge(words[i]) || isGreeting(words, i) || ROLES.has(plainOf(words[i]!.text))) continue
    const next = words[i + 1]
    const isPair = isLarge(next) && next!.start === words[i]!.end + 1 && text[words[i]!.end] === ' ' && !COMPANY.has(plainOf(words[i + 2]?.text ?? ''))
    const isNamed = i > 0 && NAMED.has(plainOf(words[i - 1]!.text))
    if (isPair && inLists(i, 'firstOften', 'first') && (inLists(i + 1, 'family') || !isNoun(i + 1)) && nameChance(i) + nameChance(i + 1) >= (isNoun(i) && isNoun(i + 1) ? 0.4 : inLists(i, 'firstOften') && !isNoun(i) ? (isCommon(i + 1) && next!.text.length < 4 ? 0.1 : 0) : 0.1)) {
      names.push({ first: i, last: i + 2 })
      i++
    } else if (isNamed ? inLists(i, 'first', 'family') : !isCommand(i) && inLists(i, 'firstOften') && nameChance(i) >= (isNoun(i) ? 0.2 : 0.05)) names.push({ first: i, last: i + 1 })
  }

  // `Petra` at the end of a line and `Ziegenhals` at the beginning of the next
  for (let i = 0; i + 2 < words.length; i++) {
    if (words[i + 1]!.text !== '\n' || !isLarge(words[i]) || !isLarge(words[i + 2]) || ROLES.has(plainOf(words[i]!.text))) continue
    // a line with one word is one of a list
    if (i === 0 || words[i - 1]!.text === '\n' || words[i + 3] === undefined || words[i + 3]!.text === '\n') continue
    if (inLists(i, 'firstOften') && inLists(i + 2, 'family') && !(isNoun(i) && isNoun(i + 2) && nameChance(i) + nameChance(i + 2) < 0.4)) names.push({ first: i, last: i + 3 })
  }

  // `Klein, Katharina` alone in a line or a cell
  for (let i = 0; i + 2 < words.length; i++) {
    if (words[i + 1]!.text !== ',' || !isLarge(words[i]) || !isLarge(words[i + 2]) || !inLists(i + 2, 'first') || !(inLists(i, 'family') || !isNoun(i))) continue
    const [before, after] = [text.slice(0, words[i]!.start).trimEnd().at(-1) ?? '\n', text.slice(words[i + 2]!.end).match(/^[^\S\n]*(?:[\p{Lu}][\p{L}.-]*[^\S\n]*)?([\s\S]?)/u)![1]!]
    const isAlone = (/[:|;"\t]/.test(before) || /\n[^\S\n]*$|^[^\S\n]*$/.test(text.slice(0, words[i]!.start).slice(-20))) && (after === '' || /[\n|;"\t]/.test(after))
    if (isAlone && nameChance(i) + nameChance(i + 2) >= 0.4) names.push({ first: i, last: i + 3 })
  }

  for (const { meaning, first, last } of hits) {
    if (meaning !== 'PER') continue
    let [from, to] = [first, last]
    while (from < to && isGreeting(words, from)) from++
    if (from === to) continue
    if (FIRM.has(plainOf(words[from]!.text)) || (from > 0 && FIRM.has(plainOf(words[from - 1]!.text)) && nameChance(from) < 0.6)) continue
    // `ihr Mann Lars Öztürk`, `Según Marta Guerrero`: the name begins later
    const isBefore = (i: number) => ROLES.has(plainOf(words[i]!.text)) || (!isLarge(words[i]) && !PARTICLES.has(plainOf(words[i]!.text))) || (isNoun(i) && !inLists(i, 'firstOften', 'familyOften') && inLists(i + 1, 'first'))
    while (from + 1 < to && words.slice(from + 1, to).some(isLarge) && isBefore(from)) from++
    // `Bahn 844`: a name ends before a number
    for (let i = from; i < to; i++) if (NUMBER.test(words[i]!.text)) to = i
    for (let taken = titleAt(words, from); taken > 0 && from < to; taken = titleAt(words, from)) from += taken
    // a name neither begins nor ends with a number, a sign or a small word
    const isEdge = (i: number, atEnd: boolean) => !LETTER.test(words[i]!.text) || (atEnd && !isLarge(words[i]) && isLargeIn(from, to))
    const isLargeIn = (a: number, b: number) => words.slice(a, b).some(isLarge)
    while (from < to && isEdge(from, false)) from++
    while (to > from && isEdge(to - 1, true)) to--
    if (from >= to) continue
    if (!isLargeIn(from, to) && !words.slice(from, to).every((_, k) => inLists(from + k, 'first', 'family'))) continue
    if (to - from === 1 && !titled.has(from) && isNoun(from) && nameChance(from) < 0.4) continue
    if (COMPANY.has(plainOf(words[to]?.text ?? ''))) continue
    if (to - from === 1 && !titled.has(from)) {
      if (isCommand(from)) continue
      if (THINGS.has(plainOf(words[from]!.text))) continue
      if (isNameOfField(from)) continue
      // `RDS`, `OIDC`: letters that stand for something else, unless a list knows the name
      if (isLoud(words[from]) && !inLists(from, 'firstOften', 'familyOften')) continue
    }
    names.push({ first: from, last: to })
  }

  /** What a value is when `Name:` or `Created by:` stands before it on a line of its own. */
  const behind = (label: string, value: string): 'name' | 'user_name' | null => {
    const line = `${label}: ${value}`
    let is = seen.alone.get(line)
    if (is === undefined) {
      const [first] = findIn(line, weights, [], { words: new Set(), wholes: new Set(), lengths: new Map(), alone: seen.alone }).filter(({ kind, start, end }) => kind !== 'address' && start === label.length + 2 && end === line.length)
      seen.alone.set(line, (is = (first?.kind as 'name' | 'user_name' | undefined) ?? null))
    }
    return is
  }
  const labelled: Record<Exclude<Labelled, 'maybe_name' | 'maybe_user'>, Array<{ start: number; end: number }>> = { name: [], address: [], user_name: [], nobody: [] }
  for (const { what, start, end } of labels) {
    const value = text.slice(start, end)
    if (what === 'nobody') {
      // a sentence behind `Type:` can hold anything
      if (value.length <= 40 && value.split(/\s+/).length <= 3) labelled.nobody.push({ start, end })
    } else if (what === 'address') {
      // a line of an address without a number is one only where the label is sure
      if (/\p{L}{2}/u.test(value) && value.length <= 160 && !/[[\]{}<>]/.test(value)) labelled.address.push({ start, end })
    } else if (what === 'user_name') {
      if (/^[\p{L}\p{N}][\p{L}\p{N}._@+-]{1,63}$/u.test(value) && /\p{L}/u.test(value) && !value.includes('@')) labelled.user_name.push({ start, end })
    } else if (what === 'maybe_user' && /^[\p{L}\p{N}][\p{L}\p{N}._-]{1,63}$/u.test(value) && behind('Created by', value) === 'user_name') {
      labelled.user_name.push({ start, end })
    } else {
      const inside = wordsAt(words, start, end)
      const isName = inside.last > inside.first && inside.last - inside.first <= 8 && words.slice(inside.first, inside.last).every((word, k) => LETTER.test(word.text) || /^[.,+]$/.test(word.text) || isSpaceOfLink(words, inside.first + k)) && isLarge(words[inside.first]) && !FIRM.has(plainOf(words[inside.first]!.text)) && !COMPANY.has(plainOf(words[inside.last - 1]!.text))
      const knows = (i: number) => inLists(i, 'first', 'family') || !isNoun(i)
      // `Name: Drucker` says little: every word has to be one that people are called
      const isSure = isName && (what === 'name' || (inside.last - inside.first >= 2 && inside.last - inside.first <= 5 && words.slice(inside.first, inside.last).every((word, k) => !LETTER.test(word.text) || PARTICLES.has(plainOf(word.text)) || knows(inside.first + k)) && [...Array(inside.last - inside.first).keys()].some((k) => inLists(inside.first + k, 'first'))))
      // under the head of a column nothing stands beside the word: then it is read as a line of its own
      if (isSure || (isName && behind(what === 'maybe_user' ? 'Created by' : 'Name', value) === 'name')) names.push(inside)
    }
  }

  // `until May` is no name, and `Clara Falke, May 2026` ends before the month
  for (let k = names.length - 1; k >= 0; k--) {
    const one = names[k]!
    if (titled.has(one.last - 1) || !isMonth(words, one.last - 1)) continue
    if (one.last - one.first === 1) names.splice(k, 1)
    else if (!LETTER.test(words[one.last - 2]!.text)) names[k] = { first: one.first, last: one.last - 2 }
  }

  // a name that was found is one everywhere in the text
  const { words: known, wholes, lengths } = seen
  for (const { first, last } of names) {
    const parts = words.slice(first, last).map(({ text }) => text)
    if (parts.length > 1) {
      wholes.add(plainOf(parts.join(' ')))
      const begin = plainOf(`${parts[0]!} ${parts[1]!}`)
      const same = lengths.get(begin)
      if (same) same.add(parts.length)
      else lengths.set(begin, new Set([parts.length]))
    }
    for (let i = first; i < last; i++) if (isLarge(words[i]) && words[i]!.text.length > 2) known.add(plainOf(words[i]!.text))
  }
  // a value alone, such as `Winter`: a noun that people are called too is nobody without a word beside it
  if (names.length === 1 && words.length === 1 && isNoun(0)) names.length = 0
  const taken = new Uint8Array(words.length)
  for (const { first, last } of names) taken.fill(1, first, last)
  for (let i = 0; i < words.length; i++) {
    const plain = plainOf(words[i]!.text)
    for (const length of lengths.get(`${plain} ${plainOf(words[i + 1]?.text ?? '')}`) ?? []) {
      const last = i + length
      if (last > words.length || taken.subarray(i, last).every((one) => one === 1)) continue
      if (!wholes.has(plainOf(words.slice(i, last).map(({ text }) => text).join(' ')))) continue
      names.push({ first: i, last })
      taken.fill(1, i, last)
    }
    // `Herr Rose mag eine Rose`
    if (taken[i] || !known.has(plain) || !isLarge(words[i]) || (i > 0 && ARTICLES.has(plainOf(words[i - 1]!.text))) || isMonth(words, i)) continue
    if (nameChance(i) >= (isCommon(i) ? 0.08 : 0.02)) {
      names.push({ first: i, last: i + 1 })
      taken[i] = 1
    }
  }

  // `Herr Müller`, `Cook Lucía Morales`: the name can begin at a later word
  const areHardly = (first: number, last: number): boolean =>
    !words.slice(first, last).some((_, k) => titled.has(first + k)) &&
    isHardlyAName(words.slice(first, last).map(({ text }, k) => ({ text, chance: nameChance(first + k) })), lists) &&
    (last - first < 3 || areHardly(first + 1, last))
  const found: FoundMeaning[] = []
  const addresses = addressesIn(text, hits.filter(({ meaning }) => meaning === 'ADR' || meaning === 'LOC').map(({ meaning, first, last }) => ({ isStreet: meaning === 'ADR', start: words[first]!.start, end: words[last - 1]!.end })))
  for (const { start, end } of labelled.address) {
    const same = addresses.find((one) => one.start < end && start < one.end)
    if (same) [same.start, same.end] = [Math.min(same.start, start), Math.max(same.end, end)]
    else addresses.push({ start, end })
  }
  for (const { start, end } of addresses) {
    const { first, last } = wordsAt(words, start, end)
    found.push({ kind: 'address', start, end, sure: FORM.test(text.slice(start, end)) ? 1 : sureOf(first, last, 'ADR', 'LOC') })
  }
  for (const { first, last } of joined(names, words, text)) {
    const start = words[first]!.start
    // `Garcia's`: the end is no part of the name
    const end = words[last - 1]!.end - (/(?<=\p{L}{2})['’][sS]$/u.exec(words[last - 1]!.text)?.[0].length ?? 0)
    // `Karl-Marx-Allee 12` is a place, `Lindenstraße` too
    if (addresses.some((one) => one.start < end && start < one.end)) continue
    if (!titled.has(first) && labelled.nobody.some((one) => one.start <= start && end <= one.end)) continue
    found.push({ kind: 'name', start, end, sure: sureOf(first, last, 'PER'), ...(areHardly(first, last) && { isHardlyAName: true }) })
  }
  const userNames: Array<Place & { sure: number }> = [...labelled.user_name, ...userNamesIn(text, (word) => lists.small.has(plainOf(word)))].map((place) => ({ ...place, sure: 1 }))
  for (const { meaning, first, last } of hits) if (meaning === 'USR' && !(last - first === 1 && isCommon(first))) userNames.push({ start: words[first]!.start, end: words[last - 1]!.end, sure: sureOf(first, last, 'USR') })
  for (const one of userNames) {
    let { start, end } = one
    while (start > 0 && USER_SIGN.test(text[start - 1]!)) start--
    while (end < text.length && USER_SIGN.test(text[end]!)) end++
    while (end > start && /[.\-]/.test(text[end - 1]!)) end--
    if (labelled.nobody.some((other) => other.start <= start && end <= other.end)) continue
    if (/\s/.test(text.slice(start, end)) || end - start < 3 || /^\p{N}+$/u.test(text.slice(start, end))) continue
    if (!found.some((other) => other.start < end && start < other.end)) found.push({ kind: 'user_name', start, end, sure: one.sure })
  }
  return found.sort((a, b) => a.start - b.start)
}

/** `Sachlicher`, `Trocknung`, `Illustriere`: no name ends like this. */
const ENDS_OF_WORDS = /(?:ung|ungen|heit|keit|schaft|tion|tionen|lich|isch|los|tauglich)(?:e[rnsm]?)?$|ieren?$|iert$|less$|meter$/

/** Colours and what a text about a picture speaks of: `Ocker`, `Pastelltöne`, `Isometrie-Stil`, `Schulungsfolien`. */
const OF_PICTURES =
  /(?:stil|(?<!s)tone|illustration|illustrationen|grafik|grafiken|folien?|palette|optik|ansicht|zeichnung|hintergrund|bild|bilder|plakat|skizze|piktogramme?|symbole?|farben?|flachen?|schrift|design|look|raum|saal|halle|kabel|karton|schild|regal|tisch|wagen)$|^(?:ocker|turkis|beige|anthrazit|petrol|mint|violett|koralle|senf|creme|indigo|magenta|cyan|ochre|teal|navy|taupe|mauve|khaki|sepia|pastell?|vektor|isometrie)/

/**
 * Whether a find is more likely a thing than a person. A text for people hides it all the same, since a hidden word costs little there. Where a name refuses
 * the whole text, `Vektorillustration`, `Farben Blau` and `Floor Drain` must not: German writes every noun with a capital, and so does a label.
 */
function isHardlyAName(all: ReadonlyArray<{ text: string; chance: number }>, lists: Weights['lists']): boolean {
  if (all.some(({ text }) => !/[\p{L}.'’-]/u.test(text))) return true
  const words = all.filter(({ text }) => LARGE.test(text)).map(({ text, chance }) => {
    const plain = plainOf(text)
    const isIn = (...names: Array<keyof typeof lists>) => names.some((name) => knows(lists, name, plain))
    return {
      chance,
      isWord: isIn('small', 'large'),
      isFirst: isIn('first'),
      isOften: isIn('firstOften'),
      isFamily: isIn('family'),
      isFamilyOften: isIn('familyOften'),
      isThing: ENDS_OF_WORDS.test(plain) || isCompound(plain, lists),
      isOfPictures: OF_PICTURES.test(plain),
      isLikeAnAdjective: /e[rnsm]?$/.test(plain),
    }
  })
  if (words.length === 0) return true
  const chance = words.reduce((sum, one) => sum + one.chance, 0) / words.length
  const [first, last] = [words[0]!, words.at(-1)!]
  if (last.isOfPictures && (first === last || !first.isOften || first.isWord)) return true
  if (words.length === 1) {
    if (first.isThing && chance < 0.9) return true
    if (first.isOften) return first.isWord && chance < 0.2
    if (first.isWord) return true
    if (first.isFirst) return chance < 0.22
    return chance < (first.isFamilyOften ? 0.6 : first.isFamily ? 0.8 : 0.45)
  }
  // `Ilka Klein` is somebody, `Daniel Kim` mostly, `Kwame King` too, `Rebar Stack` seldom and `Pipe Bench` never
  if (last.isWord) {
    if (first.isOften) return first.isWord && chance < 0.2
    return first.isWord || first.isThing || chance < (first.isFirst ? 0.5 : 0.7)
  }
  const isThing = last.isThing && !last.isFamily
  // `Friedrich Amselbach`, `Claire Beaumarchand`
  if (first.isOften && !(first.isWord && isThing)) return false
  if (first.isFirst) return chance < (first.isWord && isThing ? 0.3 : 0.2)
  // `Schlichter Aufbau`, `Dock Leveler`
  return chance < (isThing && (first.isThing || first.isLikeAnAdjective) ? 0.9 : 0.3)
}

/** `Vektorillustration`, `Kühlkette`, `Millstone`: it ends with a word of the language, and so does what stands before it. */
function isCompound(plain: string, { small, large, family }: Weights['lists']): boolean {
  const isWord = (part: string): boolean => small.has(part) || large.has(part)
  const lastPart = plain.slice(plain.lastIndexOf('-') + 1)
  if (lastPart !== plain) return isWord(lastPart) && !family.has(lastPart)
  for (let at = 3; at <= plain.length - 4; at++) {
    if (!isWord(plain.slice(at))) continue
    const head = plain.slice(0, at)
    if (plain.length - at >= 6 || isWord(head) || (/(?:s|n|en|es|er|e)$/.test(head) && isWord(head.replace(/(?:en|es|er|s|n|e)$/, '')))) return true
  }
  return false
}

/** The words between two places of the text. */
function wordsAt(words: readonly Word[], start: number, end: number): Span {
  let [low, high] = [0, words.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (words[middle]!.start < start) low = middle + 1
    else high = middle
  }
  let last = low
  while (last < words.length && words[last]!.end <= end) last++
  return { first: low, last }
}

/** Parts that touch, or have only a space or a small word of a name between them, are one name. */
function joined(names: Span[], words: readonly Word[], text: string): Span[] {
  const out: Span[] = []
  for (const one of names.sort((a, b) => a.first - b.first || b.last - a.last)) {
    const before = out.at(-1)
    if (before && one.first < before.last) before.last = Math.max(before.last, one.last)
    else if (before && one.first === before.last && /^[^\S\n]+$/.test(text.slice(words[before.last - 1]!.end, words[one.first]!.start))) before.last = one.last
    else out.push({ ...one })
  }
  return out
}

// ── addresses ───────────────────────────────────────────────────────────────

// no word of an address has more than 60 letters: without an end, a "word" of 20,000 signs is read again from each of them
const LARGE_WORD = String.raw`(?:(?:[dlDLO]|[dD]ell)['’])?\p{Lu}[\p{L}\p{M}'’.-]{0,59}`
/** The first letter small or large: `calle`, `Calle`. */
const either = (words: string) => words.split('|').map((word) => (/^\p{Ll}/u.test(word) ? `[${word[0]}${word[0]!.toUpperCase()}]${word.slice(1)}` : word)).join('|')
const NO = String.raw`\d{1,4}(?:\s?[-–/]\s?\d{1,4})?(?:\s?[a-zA-Z](?![\p{L}\p{N}]))?`
const FLAT = String.raw`(?:[,\s]\s{0,20}(?:(?:${either(String.raw`wohnung|whg\.?|app\.?|apt\.?|apartment|flat|unit|suite|top|stiege|etage|appartement|appt\.?|étage|bâtiment|bât\.?|piso|puerta|esc\.?|escalera|planta|portal|local`)})\s?[\p{L}\d.º°ª/-]{1,6}(?![\p{L}\p{N}])|#\s?\d{1,5}|\d{1,2}\s?\.?\s?[º°ª](?:[.\s]{0,2}(?:izq|dcha|izda|dch|[A-H](?!\p{L}))\.?)?|bajo(?!\p{L})))*`
const SMALL_ES = '(?:(?:de|del|la|las|los|el|dei|della|degli|di|san|santa|y)[^\\S\\n]+){0,3}'
const SMALL_FR = "(?:(?:de|du|des|la|le|les|et|aux?|en|sur|sous)[^\\S\\n]+|[ldLD]['’]){0,3}"
const STREET = [
  // Lindenstraße 5a, Kaiser-Friedrich-Str. 12, An der Alten Mühlengasse 7
  String.raw`(?:(?:Am|An|Auf|Im|In|Zum|Zur|Unter|Hinter|Vor|Bei|Alte[rnm]?|Neue[rnm]?|Große[rnm]?|Kleine[rnm]?|Lange|Obere[rn]?|Untere[rn]?|Hohe[rn]?|Sankt|St\.|Van)[^\S\n]+(?:(?:den|der|dem|de)[^\S\n]+)?){0,3}\p{L}[\p{L}\p{M}'’.-]{0,59}(?:${either(String.raw`stra(?:ß|ss)en?|str\.|weg|gasse|platz|allee|ring|damm|ufer|promenade|chaussee|steig|stieg|pfad|markt|hof|höfe|graben|zeile|wall|park|laan|straat|plein|gracht|kade`)})[^\S\n]+${NO}`,
  String.raw`(?:Straße|Strasse|Platz|Allee|Weg|Markt)[^\S\n]+(?:(?:de[rsm]|zu[mr]?|am|an)[^\S\n]+(?:\p{L}+[^\S\n]+){1,3})?${NO}`,
  // Hinter den Höfen 64: any noun, so the postal code has to follow
  String.raw`(?:Am|An|Auf|Im|In|Zum|Zur|Unter|Hinter|Vor|Bei)[^\S\n]+(?:(?:den|der|dem)[^\S\n]+)?(?:${LARGE_WORD}[^\S\n]+){1,2}${NO}(?=\s*[,\n]\s*(?:[A-Z]{1,2}-)?\d{4,5}[^\S\n]+\p{Lu})`,
  // 12 Elmwood Drive, 4 West 3rd Street
  String.raw`\d{1,5}[a-zA-Z]?,?[^\S\n]+(?:(?:${LARGE_WORD}|\d{1,3}(?:st|nd|rd|th))[^\S\n]+){1,4}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Court|Ct|Close|Way|Place|Pl|Square|Sq|Boulevard|Blvd|Terrace|Ter|Crescent|Cres|Gardens|Grove|Hill|Row|Mews|Parade|Parkway|Pkwy|Highway|Hwy|Circle|Cir|Trail|Walk|Wharf|Quay|Green|Rise|View|Approach|Mount|Park|Marg|Nagar|Embankment)(?![\p{L}])\.?`,
  // 12 bis, rue de la Paix
  String.raw`\d{1,4}(?:\s?(?:bis|ter|quater|[a-zA-Z])(?!\p{L}))?,?[^\S\n]+(?:${either(String.raw`rue|avenue|av\.|boulevard|bd\.?|blvd|place|pl\.|quai|impasse|allées?|chemin|route|cours|square|passage|ruelle|faubourg|sentier|esplanade|villa|résidence|lotissement|hameau`)})[^\S\n]+${SMALL_FR}${LARGE_WORD}(?:[^\S\n]+${SMALL_FR}${LARGE_WORD}){0,4}`,
  // Calle de los Olivos, 12 · Via Roma 5 · ul. Długa 5
  String.raw`(?:${either(String.raw`calle|c/|cl\.|avenida|avda?\.?|plaza|pza\.?|paseo|pº|travesía|ronda|camino|carretera|ctra\.?|glorieta|pasaje|callejón|cuesta|rambla|carrer|rúa|vía|via|viale|piazza|corso|vicolo|largo|ul\.|ulica|al\.|aleja|pl\.|rua`)})[^\S\n]*${SMALL_ES}${LARGE_WORD}(?:[^\S\n]+${SMALL_ES}${LARGE_WORD}){0,4}[^\S\n]*,?[^\S\n]*(?:n(?:úm)?\.?\s?º?\s?)?${NO}`,
  String.raw`(?:Postfach|P\.?\s?O\.?\s?Box|Boîte postale|B\.P\.|BP|Apartado(?: de [Cc]orreos)?|Casella postale|Postbus|Skrytka pocztowa)[^\S\n]+\d(?:[\d ]{0,8}\d)?`,
].map((source) => `(?:${source})`).join('|')
const TOWN_WORD = String.raw`(?:(?:St|Ste|Sta|Bad|Gr|Kl|Hl)\.[ ]?|[LldD]['’])?\p{Lu}[\p{L}\p{M}'’-]{0,59}`
const TOWN = String.raw`(?!(?:Herrn?|Frau|Mr|Mrs|Tel|Telefon|Phone|Fax|Email|E-Mail)(?!\p{L}))${TOWN_WORD}(?:[ ](?:(?:am|an|der|den|ob|im|in|bei|sur|sous|lès|en|de|del|la|le|les|el|upon|on|of|du)[ ]){0,3}${TOWN_WORD}){0,3}(?:[ ]\(\p{Lu}[\p{L}. ]{1,24}\))?`
const POSTCODE = [
  // Portland, OR 97205
  String.raw`${TOWN},?[^\S\n]+[A-Z]{2}\.?[^\S\n]+\d{5}(?:-\d{4})?`,
  // Leeds LS1 4DY, Dublin D02 X285, Bengaluru 560001
  String.raw`${TOWN},?\s+(?:[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}|[A-Z]\d[\dW]\s?[A-Z\d]{4}|\d{3}\s?\d{3})(?![\p{L}\p{N}])`,
  // 01067 Dresden, CH-8001 Zürich, 1012 AB Amsterdam, 00-950 Warszawa, 1204 Genève
  String.raw`(?:[A-Z]{1,2}[- ])?(?:\d{2}-\d{3}|\d{3}\s\d{2}|\d{4}\s?[A-Z]{2}(?![\p{L}])|\d{4,6}),?[^\S\n]+${TOWN}`,
].map((source) => `(?:${source})`).join('|')
const COUNTRY = String.raw`Deutschland|Germany|Allemagne|Alemania|Österreich|Austria|Autriche|Schweiz|Switzerland|Suisse|Suiza|France|Frankreich|Francia|Italia|Italy|Italien|Italie|España|Spain|Spanien|Espagne|Nederland|Netherlands|Niederlande|Polska|Poland|Polen|United Kingdom|UK|England|Scotland|Wales|Ireland|Irland|India|Indien|USA|U\.S\.A\.|United States`
const BETWEEN = String.raw`(?:\s{0,20}[,;·|/]\s{0,20}|[^\S\n]{0,20}\n[^\S\n]{0,20}|[^\S\n]{1,20}(?:in|à|en|at)?[^\S\n]{0,20}|\s{1,20}[–-]\s{1,20})`
const TAIL = String.raw`${FLAT}(?:${BETWEEN}(?:${POSTCODE}))?(?:${BETWEEN}(?:${COUNTRY})(?![\p{L}]))?`
const WHOLE = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}.-])(?:${STREET})(?![\\p{L}\\p{N}])${TAIL}`, 'gu')
const FORM = new RegExp(WHOLE.source, 'u')
const TAIL_HERE = new RegExp(TAIL, 'uy')
const NO_BEHIND = new RegExp(String.raw`[,\s]{0,2}${NO}(?![\p{L}\p{N}])`, 'uy')

interface Place {
  start: number
  end: number
}

function addressesIn(text: string, hits: ReadonlyArray<Place & { isStreet: boolean }>): Place[] {
  const places: Place[] = []
  const add = (start: number, end: number) => {
    const same = places.find((one) => one.start <= end && start <= one.end)
    if (!same) places.push({ start, end })
    else [same.start, same.end] = [Math.min(same.start, start), Math.max(same.end, end)]
  }
  for (const match of text.matchAll(WHOLE)) add(match.index, match.index + match[0].length)
  const sure = places.map((place) => ({ ...place }))
  for (const hit of hits) {
    if (!hit.isStreet) continue
    let { start, end } = hit
    // cells of two lines of a table: `by`, `4711;aberger;import`, `4712`
    if (/;\S[^;]*;\S/.test(text.slice(start, end)) && text.slice(start, end).includes('\n')) continue
    // the form of the street says better where it begins: `Oliver Castellano, 79 West 3rd Street`
    const street = sure.find((one) => one.start < end && start < one.end)
    if (street && !/^(?:\s|\p{L}+\.?\s?[\p{N}\p{L}]{1,4}\s*,)*$/u.test(text.slice(start, Math.max(start, street.start)))) start = Math.max(start, street.start)
    // `My address is still Ermou 45`
    start += /^(?:(?:still|now|already|again|currently|also|noch|immer|jetzt|nun|weiterhin|auch|toujours|encore|maintenant|aussi|ahora|todavía|aún|también)\s+)+(?=\S)/u.exec(text.slice(start, end))?.[0].length ?? 0
    // the number that belongs to the street, and the town behind it
    if (!/\p{N}/u.test(text.slice(start, end))) {
      const before = /(?<![\p{L}\p{N}.,/-])\d{1,5}(?:\s?(?:bis|ter|[a-z]))?,?[^\S\n]+$/u.exec(text.slice(Math.max(0, start - 14), start))
      NO_BEHIND.lastIndex = end
      const behind = before ? null : NO_BEHIND.exec(text)
      if (before) start -= before[0].length
      else if (behind) end += behind[0].length
    }
    TAIL_HERE.lastIndex = end
    end += TAIL_HERE.exec(text)?.[0].trimEnd().length ?? 0
    // a town alone, or a street without a number, says nothing about somebody
    if (!/\p{N}/u.test(text.slice(start, end))) continue
    add(start, end)
  }
  // a town that touches an address belongs to it
  for (const hit of hits) {
    if (hit.isStreet) continue
    const beside = places.find((one) => /^[\s,]{0,3}$/.test(text.slice(Math.min(one.end, hit.start), hit.start)) && hit.start >= one.end && hit.start - one.end <= 3)
    if (beside) beside.end = Math.max(beside.end, hit.end)
  }
  return places
}

// ── user names ──────────────────────────────────────────────────────────────

const USER_SIGN = /[\p{L}\p{N}._-]/u
const USER_WORDS = String.raw`benutzer(?:name|kennung|konto|[_-]?id)?|nutzer(?:name|kennung)?|anwender(?:name)?|kennung|login(?:[- _]?name)?|anmeldename|user(?:[ _-]?(?:name|id))?|account|screen ?name|handle|nickname|(?:nom d['’]|l['’])?utilisateur|identifiant|pseudo|compte|usuari[oa]|nombre de usuario|cuenta|alias`
const USER_LABEL = new RegExp(String.raw`(?<![\p{L}])(?:${USER_WORDS})(?![\p{L}])(?<mark>["'’]?\s*[:=]\s*["'’]?|\s+["'„“»«]?)(?<value>[\p{L}\p{N}][\p{L}\p{N}._-]{1,63})`, 'giu')
const AT = /(?<![\p{L}\p{N}._%+@/-])@[\p{L}\p{N}_](?:[\p{L}\p{N}_.-]{1,62}[\p{L}\p{N}_])(?![\p{L}\p{N}/@])/gu

function* userNamesIn(text: string, isWord: (word: string) => boolean): Generator<Place> {
  for (const match of text.matchAll(USER_LABEL)) {
    const { mark, value: whole } = match.groups as { mark: string; value: string }
    const start = match.index + match[0].length - whole.length
    // the full stop belongs to the sentence: `find the account yourself.`
    const value = whole.replace(/[.-]+$/, '')
    const isOdd = /[\p{N}_]|\p{L}\.\p{L}/u.test(value)
    // behind a colon it is what the label says; in a sentence it has to look like no word: `Benutzer jnguyen17 kann sich nicht anmelden`
    if (/[:=]/.test(mark) ? isWord(value) && !isOdd : !isOdd && (isWord(value) || LARGE.test(value))) continue
    if (/^\p{N}+$/u.test(value)) continue
    // the first half of a word: `the user didn't answer`
    if (/n$/i.test(value) && /^['’]t(?!\p{L})/iu.test(text.slice(start + value.length, start + value.length + 3))) continue
    yield { start, end: start + value.length }
  }
  for (const match of text.matchAll(AT)) yield { start: match.index, end: match.index + match[0].length }
}
