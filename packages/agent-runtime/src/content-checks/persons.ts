/**
 * The same person keeps one number in a case, however the name is written: `Petra Klein` is `[person 1 kfzqt]` and `Frau Klein` a line later
 * `Frau [person 1.2 kfzqt]`. So a text still makes sense to a model, and each sign stands for the exact words that were there.
 *
 * A spelling belongs to a person when it fits the fullest name that the case has for them: `Klein`, `P. Klein`, `Klein, Petra` and `PETRA KLEIN`
 * fit `Petra Klein`, and so do `Petra Kleins Konto` and `Klein's account`. When two people of the case fit, such as mother and daughter, nobody can know, and it gets a number of its own.
 *
 * Number and spelling are one number in the database: 1000 for `person 1`, 1001 for `person 1.2`.
 */
import type { ContentKind } from '../contracts/index.ts'

const SPELLINGS = 1_000
/** The kinds of which one value can be written in several ways, each with a sign of its own. For a date: `days/kept.ts`. */
export const HAS_SPELLINGS: ReadonlySet<ContentKind> = new Set<ContentKind>(['name', 'date'])

export const numberOfPerson = (person: number, spelling: number): number => person * SPELLINGS + spelling - 1
export const personOf = (number: number): { person: number; spelling: number } => ({ person: Math.floor(number / SPELLINGS), spelling: (number % SPELLINGS) + 1 })

/** The words of a name in small letters and without accents, `von` and `de` left out, because many leave them out. */
function partsOf(name: string): string[] {
  const words = name.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss').toLowerCase().match(/\p{L}+(?:['’]\p{L}+)*/gu) ?? []
  const own = words.filter((word) => !/^(?:von|van|vom|zu|zum|zur|der|den|de|del|della|di|da|dos|das|do|du|des|la|le|les|los|el|al|bin|ibn|ben|ter|ten|af|av|y|e|dr|prof|jr|sr|md|phd)$/.test(word))
  return own.length > 0 ? own : words
}

const fits = (a: string, b: string): boolean => a === b || (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))

/** Whether one of two names says nothing else than the other, and only less. */
function agree(a: readonly string[], b: readonly string[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  // two letters are nobody
  if (!short.some((part) => part.length > 1)) return false
  const left = [...long]
  return short.every((part) => {
    const at = left.findIndex((other) => other === part)
    const found = at !== -1 ? at : left.findIndex((other) => fits(part, other))
    if (found !== -1) left.splice(found, 1)
    return found !== -1
  })
}

/** The last word without the ending that says whose something is: `Schneiders`, `Klein's`, `Hans'`. Null: it has none. */
function withoutEnding(parts: readonly string[]): string[] | null {
  const last = parts.at(-1)!
  const word = /['’]s?$/.test(last) ? last.replace(/['’]s?$/, '') : last.length > 3 && last.endsWith('s') && !last.endsWith('ss') ? last.slice(0, -1) : last
  return word === last || word.length < 2 ? null : [...parts.slice(0, -1), word]
}

/**
 * Whether one of two names is the other with such an ending. Only the last word of a name takes it, so `Frau Peters` is not `Peter Klein`, and she is a person
 * of her own beside `Petra Klein`.
 */
function agreeInAnotherCase(parts: readonly string[], fullest: readonly string[]): boolean {
  const [own, other] = [withoutEnding(parts), withoutEnding(fullest)]
  return ([[own, fullest], [parts, other], [own, other]] as const).some(([a, b]) => a !== null && b !== null && a.at(-1) === b.at(-1) && agree(a, b))
}

/** Where so many people of a case share a word, it is a list, and nobody can say who a single `Klein` is. */
const TOO_MANY = 200

interface Person {
  spellings: number
  /** The name of this person that says the most. Null: one of them cannot be read here, so nobody is taken for this person. */
  fullest: string[] | null
}

const letters = (parts: readonly string[]): number => parts.reduce((sum, part) => sum + part.length, 0)

/** Gives numbers to names that a case does not know yet, one after the other. */
export class People {
  private readonly people = new Map<number, Person>()
  /** Who has this word in one of their names. */
  private readonly byWord = new Map<string, Set<number>>()

  constructor(
    /** `value`: null when the key that opens it is not here. Then nobody is taken for this person. */
    known: ReadonlyArray<{ number: number; value: string | null }>,
    /** The last person that got a number, also when the names of the case were deleted since. */
    private last: number,
  ) {
    for (const { number, value: name } of known) {
      const { person, spelling } = personOf(number)
      this.add(person, spelling, name === null ? null : partsOf(name))
      this.last = Math.max(this.last, person)
    }
  }

  private add(number: number, spelling: number, parts: string[] | null): void {
    let person = this.people.get(number)
    if (!person) this.people.set(number, (person = { spellings: 0, fullest: [] }))
    person.spellings = Math.max(person.spellings, spelling)
    if (parts === null || person.fullest === null) {
      person.fullest = null
      return
    }
    if (parts.length > person.fullest.length || (parts.length === person.fullest.length && letters(parts) > letters(person.fullest))) person.fullest = parts
    for (const part of new Set([...parts, ...(withoutEnding(parts)?.slice(-1) ?? [])])) {
      const others = this.byWord.get(part)
      if (others) others.add(number)
      else this.byWord.set(part, new Set([number]))
    }
  }

  /** The number for a name, and the last person after it. */
  numberFor(name: string): { number: number; last: number } {
    const parts = partsOf(name)
    const same: number[] = []
    const inAnotherCase: number[] = []
    const seen = new Set<number>()
    for (const part of new Set([...parts, ...(withoutEnding(parts)?.slice(-1) ?? [])])) {
      const others = part.length > 1 ? this.byWord.get(part) : undefined
      if (!others || others.size > TOO_MANY) continue
      for (const number of others) {
        if (seen.has(number)) continue
        seen.add(number)
        const { spellings, fullest } = this.people.get(number)!
        if (spellings >= SPELLINGS || fullest === null) continue
        if (agree(parts, fullest)) same.push(number)
        else if (agreeInAnotherCase(parts, fullest)) inAnotherCase.push(number)
      }
    }
    if (same.length === 0) same.push(...inAnotherCase)
    // `KLEIN, PETRA` is Petra Klein, also when there is a `Petra` who could be anybody
    const whole = parts.length > 1 ? same.filter((number) => this.people.get(number)!.fullest!.length >= parts.length) : []
    const [only] = whole.length === 1 ? whole : same.length === 1 ? same : []
    const [person, spelling] = only === undefined ? [++this.last, 1] : [only, this.people.get(only)!.spellings + 1]
    this.add(person, spelling, parts)
    return { number: numberOfPerson(person, spelling), last: this.last }
  }
}
