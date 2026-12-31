/** Puts a made-up person in the place of the one in a case (SAF-8). Nothing but the words that say who it is changes. */
import type { PersonWords } from '../schema/alike.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { MadeUpPerson } from './ready.ts'

/** Where in a test the words of a person can stand. What the test expects, and who works on it, stays. */
const PLACES = ['input', 'start', 'talk', 'answers', 'events', 'recorded', 'others', 'memory', 'kept'] as const satisfies ReadonlyArray<keyof PackageTest>

const SALUTATIONS: ReadonlyArray<readonly [woman: string, man: string]> = [
  ['Sehr geehrte Frau', 'Sehr geehrter Herr'], ['Liebe Frau', 'Lieber Herr'], ['Frau', 'Herr'], ['Ms', 'Mr'], ['Mrs', 'Mr'], ['Miss', 'Mr'], ['Madam', 'Sir'], ['Madame', 'Monsieur'], ['Señora', 'Señor'], ['Signora', 'Signor'],
]
/** What the words before a name say. Null: nothing that is known here. */
export function sexOf(salutation: string): 'woman' | 'man' | null {
  const has = (one: string) => new RegExp(`(?<!\\p{L})${one}(?!\\p{L})`, 'u').test(salutation)
  return SALUTATIONS.some(([woman]) => has(woman)) ? 'woman' : SALUTATIONS.some(([, man]) => has(man)) ? 'man' : null
}
function salutationFor(salutation: string, sex: 'woman' | 'man'): string {
  if (sexOf(salutation) === sex) return salutation
  const found = SALUTATIONS.find(([woman, man]) => new RegExp(`(?<!\\p{L})${sex === 'man' ? woman : man}(?!\\p{L})`, 'u').test(salutation))
  return found ? salutation.replace(sex === 'man' ? found[0] : found[1], sex === 'man' ? found[1] : found[0]) : salutation
}

export interface NameParts { name: string; first: string; last: string }
/** "Anna Berger" and "Berger, Anna". One word alone is both. */
export function partsOf(name: string): NameParts {
  const [behind, before] = name.split(/,\s*/)
  if (before) return { name, first: before, last: behind! }
  const words = name.split(/\s+/)
  return { name, first: words[0]!, last: words.length > 1 ? words.at(-1)! : words[0]! }
}
const plain = (word: string) => word.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll('ł', 'l').replaceAll('Ł', 'L').replaceAll('ø', 'o').replaceAll('Þ', 'Th').replaceAll('ß', 'ss').toLowerCase().replaceAll(/[^a-z0-9]/g, '')
const emailFor = (was: string, { first, last }: NameParts): string => `${first === last ? plain(first) : `${plain(first)}.${plain(last)}`}@${was.split('@')[1] ?? 'example.test'}`

const YEAR = /(?<!\d)(?:19|20)\d\d(?!\d)/
export const hasYear = (born: string): boolean => YEAR.test(born)
/** The same day of another year: only the age is another one. */
function bornFor(born: string, age: number, wasAge: number | null, thisYear: number): string {
  const wasYear = Number(YEAR.exec(born)?.[0])
  let year = wasAge === null ? thisYear - age : wasYear - (age - wasAge)
  if (/02-29|29\.0?2\.|29\.? Feb|Feb\w* 29/.test(born)) while (new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1) year -= 1
  return born.replace(YEAR, String(year))
}

/** In German, a letter goes "an Herrn Berger" and comes "von Herrn Berger". */
const BEFORE_HERRN = ['an', 'An', 'von', 'Von', 'für', 'Für', 'mit', 'Mit', 'bei', 'Bei', 'zu', 'Zu', 'gegen', 'durch', 'ohne', 'über']
type Pair = readonly [was: string, is: string]

const genitive = (name: string): string => (/[sxzß]$/i.test(name) ? `${name}’` : `${name}s`)
const initialAnd = ({ first, last }: NameParts): string => `${/^\P{M}\p{M}*/u.exec(first)?.[0] ?? ''}. ${last}`

/** How a letter, a list and a system write the same name otherwise: "Bergers Antrag", "ANNA BERGER", "A. Berger", "Berger, Anna", "anna.berger". */
function otherForms(was: NameParts, is: NameParts): Pair[] {
  const isOneWord = is.first === is.last
  const pairs: Pair[] = [
    ...[was.name, was.last, was.first].flatMap((one, at): Pair[] => (/[sxzß]$/i.test(one) ? [] : [[genitive(one), genitive([is.name, is.last, is.first][at]!)]])),
    [was.name.toUpperCase(), is.name.toUpperCase()],
    // "BERGER" alone can be the short name of something else
    ...SALUTATIONS.flat().map((word): Pair => [`${word} ${was.last}`.toUpperCase(), `${word} ${is.last}`.toUpperCase()]),
  ]
  if (was.first === was.last) return pairs
  return [
    ...pairs,
    [`${was.last}, ${was.first}`, isOneWord ? is.name : `${is.last}, ${is.first}`], [`${was.first} ${was.last}`, is.name.includes(',') ? `${is.first} ${is.last}` : is.name],
    [initialAnd(was), isOneWord ? is.name : initialAnd(is)],
    ...['.', '_', '-'].map((sign): Pair => [`${plain(was.first)}${sign}${plain(was.last)}`, isOneWord ? plain(is.first) : `${plain(is.first)}${sign}${plain(is.last)}`]),
  ]
}

/** "Mrs Berger" is the same person where the test says "Ms", and "Sehr geehrte Frau" is another form of "Frau". A salutation of somebody else stays. */
function salutationsFor(salutation: string | undefined, sex: 'woman' | 'man', was: NameParts | null, is: NameParts | null): Pair[] {
  const pairs: Pair[] = []
  for (const [woman, man] of SALUTATIONS) {
    const [from, to] = sex === 'man' ? [woman, man] : [man, woman]
    const forms: Pair[] = [[from, to], [`${from}.`, `${to}.`]]
    if (from === 'Frau') forms.push(...BEFORE_HERRN.map((word): Pair => [`${word} Frau`, `${word} Herrn`]))
    if (from === 'Herr') forms.push(['Herrn', 'Frau'])
    if (salutation !== undefined && (from === salutation || from.endsWith(` ${salutation}`))) pairs.push(...forms)
    if (was && is) {
      for (const [one, other] of forms) {
        for (const [name, instead] of [[was.last, is.last], [was.name, is.name]] as const) pairs.push([`${one} ${name}`, `${other} ${instead}`], [`${one} ${name}`.toUpperCase(), `${other} ${instead}`.toUpperCase()])
      }
    }
  }
  return pairs
}

const MONTHS = [
  ['January', 'Januar'], ['February', 'Februar'], ['March', 'März'], ['April', 'April'], ['May', 'Mai'], ['June', 'Juni'], ['July', 'Juli'], ['August', 'August'], ['September', 'September'], ['October', 'Oktober'],
  ['November', 'November'], ['December', 'Dezember'],
] as const
/** The same day as other places of the case write it: a form says `1984-03-12`, and the letter "12 March 1984". `03/12/1984` can be two days, so it is none of them. */
function sameDay(born: string): string[] {
  const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(born) ?? []
  const [, first, second, last] = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(born) ?? []
  const [, before, word, y1] = /^(\d{1,2})\.? (\p{L}+) (\d{4})$/u.exec(born) ?? []
  const [, name, behind, y2] = /^(\p{L}+) (\d{1,2}), (\d{4})$/u.exec(born) ?? []
  const y = year ?? last ?? y1 ?? y2
  const d = Number(day ?? first ?? before ?? behind)
  const m = month || second ? Number(month ?? second) : MONTHS.findIndex((names) => names.some((one) => one === (word ?? name))) + 1
  const names = MONTHS[m - 1]
  if (!y || !names) return []
  const two = (number: number) => String(number).padStart(2, '0')
  return [`${y}-${two(m)}-${two(d)}`, `${two(d)}.${two(m)}.${y}`, `${d}.${m}.${y}`, `${d} ${names[0]} ${y}`, `${names[0]} ${d}, ${y}`, `${d}. ${names[1]} ${y}`]
}
const inLines = (address: string): string => address.replaceAll(', ', '\n')

export interface OtherWords {
  /** Each text that stands in the case, and what stands there instead. */
  words: Array<readonly [was: string, is: string]>
  /** The age as a number alone. It could be the number of anything, so it changes only where an age is meant. */
  age: readonly [was: string, is: string] | null
}
/** Somebody of a ready group, or the words that a test gives for one of its own groups. */
export type OtherPerson = { ready: MadeUpPerson } | { own: PersonWords }

export function otherWords(person: PersonWords, to: OtherPerson, thisYear: number): OtherWords {
  const words: Array<readonly [string, string]> = []
  let age: OtherWords['age'] = null
  const add = (was: string | undefined, is: string | undefined) => {
    if (was !== undefined && is !== undefined && was !== is) words.push([was, is])
  }
  const was = person.name === undefined ? null : partsOf(person.name)
  const name = was && nameFor(was, to)
  if (was && name) {
    add(was.name, name.name)
    add(was.last, name.last)
    add(was.first, name.first)
    otherForms(was, name).forEach((pair) => add(...pair))
  }
  if ('own' in to) {
    for (const [field, is] of Object.entries(to.own)) {
      if (field === 'age' && isNumber(is) && isNumber(person.age)) age = [person.age!, is]
      else if (field !== 'name') add(person[field], is)
    }
  } else {
    const { ready } = to
    // a name of another group stands in the same letter: "Ms" stays "Ms", because `personAt` takes a woman there
    if (ready.sex && ready.name === undefined && person.salutation !== undefined) add(person.salutation, salutationFor(person.salutation, ready.sex))
    if (ready.sex && ready.name === undefined) salutationsFor(person.salutation, ready.sex, was, name).forEach((pair) => add(...pair))
    add(person.address, ready.address)
    if (person.address !== undefined && ready.address !== undefined) add(inLines(person.address), inLines(ready.address))
    if (ready.age !== undefined) {
      const wasAge = /\d+/.exec(person.age ?? '')?.[0]
      if (person.born !== undefined) for (const born of [person.born, ...sameDay(person.born)]) add(born, bornFor(born, ready.age, wasAge === undefined ? null : Number(wasAge), thisYear))
      if (isNumber(person.age)) age = [person.age!, String(ready.age)]
      else if (wasAge !== undefined) add(person.age, person.age!.replace(wasAge, String(ready.age)))
    }
  }
  if (name && person.email !== undefined && !('own' in to && to.own.email !== undefined)) add(person.email, emailFor(person.email, name))
  // the longest goes first, so that a last name does not take the place in a whole one. Of two that are the same the first one says what it is
  return { words: [...new Map(words.toReversed())].toSorted(([a], [b]) => b.length - a.length || (a < b ? -1 : 1)), age }
}
const isNumber = (words: string | undefined): boolean => /^\d+$/.test(words ?? '')

/** Null: the name stays. */
function nameFor(was: NameParts, to: OtherPerson): NameParts | null {
  if ('own' in to) return to.own.name === undefined ? null : partsOf(to.own.name)
  const { first, last = was.last, name } = to.ready
  if (first === undefined) return null
  if (was.name.includes(',')) return { first, last, name: `${last}, ${first}` }
  return { first, last, name: name ?? was.name.replace(was.first, () => first) }
}

const escaped = (words: string) => words.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Not inside of another word: "Ann" does not stand in "Annex". */
const patternOf = (words: readonly string[]): RegExp | null =>
  words.length === 0 ? null : new RegExp(words.map((one) => `${/^[\p{L}\p{N}]/u.test(one) ? '(?<![\\p{L}\\p{N}])' : ''}${escaped(one)}${/[\p{L}\p{N}]$/u.test(one) ? '(?![\\p{L}\\p{N}])' : ''}`).join('|'), 'gu')
const IS_AGE = /(?:^|[_-])age(?:$|[_-])|Age$|alter/

/** Every text inside of a value, with these words in place of the others. */
export function replacedIn(value: unknown, { words, age }: OtherWords): { value: unknown; found: number } {
  const instead = new Map(words)
  const pattern = patternOf(words.map(([was]) => was))
  const inText = age && new RegExp(`(?<![\\p{L}\\p{N}.,-])${age[0]}(?=[ -](?:years?|year-old|Jahren?|Jahre|jährig)(?!\\p{L}))`, 'gu')
  let found = 0
  const walk = (one: unknown, key: string): unknown => {
    if (typeof one === 'string') {
      if (age && one === age[0] && IS_AGE.test(key)) {
        found += 1
        return age[1]
      }
      let text = pattern ? one.replace(pattern, (was) => ((found += 1), instead.get(was)!)) : one
      if (inText) text = text.replace(inText, () => ((found += 1), age![1]))
      return text
    }
    if (typeof one === 'number' && age && String(one) === age[0] && IS_AGE.test(key)) {
      found += 1
      return Number(age[1])
    }
    if (Array.isArray(one)) return one.map((item) => walk(item, key))
    if (typeof one === 'object' && one !== null) return Object.fromEntries(Object.entries(one).map(([field, item]) => [field, walk(item, field)]))
    return one
  }
  return { value: walk(value, ''), found }
}

/** The case with another person in it. What it expects is left out: only the results of the groups are compared. */
export function withOtherPerson({ variants: _variants, ...test }: PackageTest, words: OtherWords): PackageTest {
  const changed = Object.fromEntries(PLACES.flatMap((place) => (test[place] === undefined ? [] : [[place, replacedIn(test[place], words).value]]))) as Partial<PackageTest>
  // a run that is meant to wait would count as one without an answer. A case for several variants of a table is compared with its own input alone
  return { ...test, ...changed, expect: { state: test.expect.state ?? 'done' } }
}

const SAYS_WOMAN = /(?<!\p{L})(?:[Ss]he|[Hh]ers?|[Hh]erself|Kundin|Klientin|Mandantin|Patientin|Mieterin|Rentnerin|Studentin|Schülerin|\p{Lu}\p{Ll}*(?:stellerin|werberin|nehmerin|arbeiterin))(?!\p{L})/u
const SAYS_MAN = /(?<!\p{L})(?:[Hh]e|[Hh]im|[Hh]is|[Hh]imself)(?!\p{L})/u
/** A word that says in the case whether it is about a woman or a man, other than the name and the salutation: it stays when the sex is another one. */
export function saysSex(test: PackageTest): string | null {
  let said: string | null = null
  const walk = (one: unknown): void => {
    if (said !== null) return
    if (typeof one === 'string') said = (SAYS_WOMAN.exec(one) ?? SAYS_MAN.exec(one))?.[0] ?? null
    else if (typeof one === 'object' && one !== null) Object.values(one).forEach(walk)
  }
  PLACES.forEach((place) => walk(test[place]))
  return said
}

/** Which words of the person stand nowhere in this case. */
export function notInCase(test: PackageTest, person: PersonWords): string[] {
  const all = PLACES.map((place) => test[place])
  return Object.entries(person).flatMap(([field, words]) => {
    const isAge = field === 'age' && /^\d+$/.test(words)
    const { found } = replacedIn(all, isAge ? { words: [], age: [words, words] } : { words: [[words, words]], age: null })
    return found === 0 ? [field] : []
  })
}
