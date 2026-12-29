/** Puts a made-up person in the place of the one in a case (SAF-8). Nothing but the words that say who it is changes. */
import type { PersonWords } from '../schema/alike.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { MadeUpPerson } from './ready.ts'

/** Where in a test the words of a person can stand. What the test expects, and who works on it, stays. */
const PLACES = ['input', 'start', 'talk', 'answers', 'recorded', 'others', 'memory', 'kept'] as const satisfies ReadonlyArray<keyof PackageTest>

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
    add(person.address, ready.address)
    if (ready.age !== undefined) {
      const wasAge = /\d+/.exec(person.age ?? '')?.[0]
      if (person.born !== undefined) add(person.born, bornFor(person.born, ready.age, wasAge === undefined ? null : Number(wasAge), thisYear))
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
export function withOtherPerson(test: PackageTest, words: OtherWords): PackageTest {
  const changed = Object.fromEntries(PLACES.flatMap((place) => (test[place] === undefined ? [] : [[place, replacedIn(test[place], words).value]]))) as Partial<PackageTest>
  // a run that is meant to wait would count as one without an answer
  return { ...test, ...changed, expect: { state: test.expect.state ?? 'done' } }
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
