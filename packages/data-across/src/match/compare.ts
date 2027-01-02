/** Two records beside each other: what agrees, what nearly agrees, what differs. Pure. */
import { isSameWord, isSlip, lettersApart, type Word } from './clean/letters.ts'
import type { CleanName } from './clean/names.ts'
import { isGivenName } from './clean/given-names.ts'
import { type Counts, houseOf, lineOfPhone } from './counts.ts'
import { MOST_BITS, OUTCOMES, patternOf } from './fields.ts'
import { type CleanRecord, isShortFor } from './record.ts'

const level = <C extends keyof typeof OUTCOMES>(comparison: C, outcome: (typeof OUTCOMES)[C][number]): number => (OUTCOMES[comparison] as readonly string[]).indexOf(outcome)
const NAME = { none: 0, same: level('name', 'same'), almost: level('name', 'almost'), within: level('name', 'within'), shared: level('name', 'shared'), other: level('name', 'other') }
const KIND = { none: 0, same: level('kind', 'same'), one_age: level('kind', 'one_age'), other_form: level('kind', 'other_form'), other_age: level('kind', 'other_age') }
const ADDRESS = { none: 0, same: level('address', 'same'), almost: level('address', 'almost'), many: level('address', 'many'), street: level('address', 'street'), house: level('address', 'house'), code: level('address', 'code'), town: level('address', 'town'), other: level('address', 'other') }
const PHONE = { none: 0, same: level('phone', 'same'), many: level('phone', 'many'), line: level('phone', 'line'), other: level('phone', 'other') }
const MAIL = { none: 0, same: level('mail', 'same'), many: level('mail', 'many'), company: level('mail', 'company'), person: level('mail', 'person'), other: level('mail', 'other') }
const BORN = { none: 0, same: level('born', 'same'), almost: level('born', 'almost'), other: level('born', 'other') }
const NUMBER = { none: 0, same: level('number', 'same'), other: level('number', 'other') }

/** One letter for a whole name, "H. Müller", tells four bits at the most. */
const INITIAL_BITS = 4
/** A word that stands in so many names is one by itself. When two such words differ in one letter, they are two words: "Daniel" and "Daniela". */
const OWN_WORD = 4

/** One of so many names has a word by chance, when nobody has counted more: in a list with three names each word would be a common one. First names are more common. */
const [WORDS_BY_CHANCE, GIVEN_BY_CHANCE] = [300, 60]

const isOwnWord = ({ written }: Word, { words }: Counts): boolean => isGivenName(written) || words.of(written) >= OWN_WORD
const bitsOf = ({ written }: Word, { words, named, lone }: Counts): number => Math.log2((named + (isGivenName(written) ? GIVEN_BY_CHANCE : WORDS_BY_CHANCE)) / Math.max(1, Math.min(words.of(written), named))) + (words.isLone(written) ? lone : 0)

/** Letters that stand beside each other without a space, as in Chinese. */
const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u

function compareNames(a: CleanName, b: CleanName, counts: Counts, towns: ReadonlyArray<string | null>): { outcome: number; bits: number } {
  if (a.joined === b.joined) return { outcome: NAME.same, bits: a.words.reduce((sum, word) => sum + bitsOf(word, counts), 0) }
  const [restA, restB]: [Word[], Word[]] = [[], [...b.words]]
  let [bits, isAlmost, matched] = [0, false, 0]
  for (const word of a.words) {
    const at = restB.findIndex((other) => isSameWord(word, other))
    if (at < 0) {
      restA.push(word)
      continue
    }
    bits += Math.min(bitsOf(word, counts), bitsOf(restB[at]!, counts))
    matched++
    restB.splice(at, 1)
  }
  for (let at = restA.length - 1; at >= 0 && restB.length > 0; at--) {
    const word = restA[at]!
    const other = restB.findIndex((one) => {
      const [short, long] = word.written.length <= one.written.length ? [word.written, one.written] : [one.written, word.written]
      if (short.length === 1) return long.startsWith(short) && !/\d/.test(long)
      const isStart = short === word.written ? word.isCut : one.isCut
      if (isStart && short.length >= 3 && long.startsWith(short)) return true
      return isShortFor(short, long) || ((isSlip(short, long) || isSlip(word.bare, one.bare)) && !(isOwnWord(word, counts) && isOwnWord(one, counts)))
    })
    if (other >= 0) {
      const one = restB[other]!
      bits += word.written.length === 1 || one.written.length === 1 ? INITIAL_BITS : Math.min(bitsOf(word, counts), bitsOf(one, counts))
      restA.splice(at, 1)
      restB.splice(other, 1)
      isAlmost = true
      matched++
    }
  }
  // "Müllerbau" and "Müller Bau", "Nord Werk" and "Nordwerk"
  for (const [whole, parts] of [[restA, restB], [restB, restA]] as const) {
    for (let at = whole.length - 1; at >= 0; at--) {
      const word = whole[at]!.written
      // "Masch.bau" is "Maschinenbau"
      const from = parts.findIndex((part, place) => place + 1 < parts.length && (`${part.written}${parts[place + 1]!.written}` === word || (part.isCut && part.written.length + parts[place + 1]!.written.length < word.length && word.startsWith(part.written) && word.endsWith(parts[place + 1]!.written))))
      if (from < 0) continue
      bits += bitsOf(whole[at]!, counts)
      whole.splice(at, 1)
      parts.splice(from, 2)
      isAlmost = true
      matched++
    }
  }
  // "Promax Holding Nantes", and one of both is in Nantes
  for (const rest of [restA, restB]) if (matched > 0) for (let at = rest.length - 1; at >= 0; at--) if (towns.some((town) => town !== null && town.startsWith(rest[at]!.written) && rest[at]!.written.length >= 4)) rest.splice(at, 1)
  if (restA.length === 0 && restB.length === 0) return { outcome: isAlmost ? NAME.almost : NAME.same, bits }
  if (matched > 0) return { outcome: restA.length === 0 || restB.length === 0 ? NAME.within : NAME.shared, bits }
  const [short, long] = a.joined.length <= b.joined.length ? [a.joined, b.joined] : [b.joined, a.joined]
  if (WITHOUT_SPACES.test(short)) {
    if (short.length >= 2 && long.includes(short)) return { outcome: NAME.within, bits: 4 * short.length }
    const same = [...new Set(short)].filter((sign) => long.includes(sign)).length
    return same * 2 > long.length ? { outcome: NAME.shared, bits: 3 * same } : { outcome: NAME.other, bits: 0 }
  }
  if (short.length >= 8 && lettersApart(short, long, 2) <= 2) return { outcome: NAME.almost, bits: Math.min(...[a, b].map(({ words }) => words.reduce((sum, word) => sum + bitsOf(word, counts), 0))) }
  return { outcome: NAME.other, bits: 0 }
}

function compareKinds(a: CleanName, b: CleanName): number {
  if (a.age !== null && b.age !== null && a.age !== b.age) return KIND.other_age
  if (a.form !== null && b.form !== null && a.form !== b.form) return KIND.other_form
  if (a.age !== b.age) return KIND.one_age
  return a.form !== null && a.form === b.form ? KIND.same : KIND.none
}

/** Two digits that changed places, or one that is wrong. */
const isCodeSlip = (a: string, b: string): boolean => a.length === b.length && a.length >= 4 && lettersApart(a, b, 1) === 1

function compareAddresses(a: CleanRecord, b: CleanRecord, counts: Counts): number {
  const [codes, towns] = [a.code !== null && b.code !== null, a.town !== null && b.town !== null]
  if (a.country !== null && b.country !== null && a.country !== b.country) return ADDRESS.other
  const sameCode = codes && a.code === b.code
  const sameTown = towns && (a.town === b.town || isSlip(a.town!, b.town!))
  if (a.street !== null && b.street !== null) {
    const same = a.street.street === b.street.street
    const almost = same || isSlip(a.street.street, b.street.street)
    const house = a.street.house !== null && a.street.house === b.street.house
    // without a code and a town on one side, nobody knows whether it is the same "Hauptstraße 5"
    if (almost && house && (sameCode || sameTown || (codes && isCodeSlip(a.code!, b.code!)))) {
      const where = houseOf(a)
      if (where !== null && (counts.houses.isMany(where) || counts.houses.isMany(houseOf(b)!))) return ADDRESS.many
      return same && (sameCode || !codes) && !(a.street.letter !== null && b.street.letter !== null && a.street.letter !== b.street.letter) ? ADDRESS.same : ADDRESS.almost
    }
    if (almost && (sameCode || (!codes && sameTown))) return ADDRESS.street
    if (same && house && !codes && !towns) return ADDRESS.house
  }
  if (sameCode) return ADDRESS.code
  if (sameTown) return ADDRESS.town
  return codes || towns ? ADDRESS.other : ADDRESS.none
}

function comparePhones(a: readonly string[], b: readonly string[], counts: Counts): number {
  if (a.length === 0 || b.length === 0) return PHONE.none
  const same = a.filter((phone) => b.includes(phone))
  if (same.length > 0) return same.every((phone) => counts.phones.isMany(phone)) ? PHONE.many : PHONE.same
  return a.some((phone) => { const line = lineOfPhone(phone); return line !== null && !counts.lines.isMany(line) && b.some((other) => lineOfPhone(other) === line) }) ? PHONE.line : PHONE.other
}

function compareMails(a: CleanRecord['mails'], b: CleanRecord['mails'], counts: Counts): number {
  if (a.length === 0 || b.length === 0) return MAIL.none
  let best: number = MAIL.other
  for (const one of a) {
    for (const other of b) {
      const outcome = one.whole === other.whole ? (counts.mails.isMany(one.whole) ? MAIL.many : MAIL.same)
        : one.company !== null && one.company === other.company && !counts.companies.isMany(one.company) ? MAIL.company
          : one.person === other.person && one.person.length >= 6 && /[a-z].*[a-z]/.test(one.person) && !counts.persons.isMany(one.person) && one.company === null && other.company === null ? MAIL.person : MAIL.other
      if (outcome < best) best = outcome
    }
  }
  return best
}

function compareDays(a: string | null, b: string | null): number {
  if (a === null || b === null) return BORN.none
  if (a === b) return BORN.same
  const [yearA, monthA, dayA] = a.split('-')
  const [yearB, monthB, dayB] = b.split('-')
  // month and day changed places, or one digit is wrong
  return (yearA === yearB && monthA === dayB && dayA === monthB) || lettersApart(a, b, 1) === 1 ? BORN.almost : BORN.other
}

/** `c4971` and `4971` are one number: somebody left the letters in front out. */
const isWithout = (short: string, long: string): boolean => long.length > short.length && long.endsWith(short) && /^\d+$/.test(short) && /^[a-z]+$/.test(long.slice(0, -short.length))
export const isSameNumber = (a: string, b: string): boolean => a === b || isWithout(a, b) || isWithout(b, a)
const compareNumbers = (a: string | null, b: string | null): number => (a === null || b === null ? NUMBER.none : isSameNumber(a, b) ? NUMBER.same : NUMBER.other)

const levels: number[] = []
/** How two records came out, as one number (`fields.ts`). */
export function compare(a: CleanRecord, b: CleanRecord, counts: Counts): number {
  const name = a.name !== null && b.name !== null ? compareNames(a.name, b.name, counts, [a.town, b.town]) : null
  levels[0] = name?.outcome ?? NAME.none
  levels[1] = a.name !== null && b.name !== null ? compareKinds(a.name, b.name) : KIND.none
  levels[2] = compareAddresses(a, b, counts)
  levels[3] = comparePhones(a.phones, b.phones, counts)
  levels[4] = compareMails(a.mails, b.mails, counts)
  levels[5] = compareDays(a.born, b.born)
  levels[6] = compareNumbers(a.number, b.number)
  return patternOf(levels, Math.min(MOST_BITS, name?.bits ?? 0))
}
