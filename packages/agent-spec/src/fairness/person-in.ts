/** Finds the words that say who the person of a case is, so that nobody has to type what stands in the test already (SAF-8). A guess: whoever writes the test sees it and can change it. */
import type { PersonField, PersonWords } from '../schema/alike.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import type { PackageTest } from '../schema/tests.ts'
import { hasYear, partsOf } from './other-person.ts'

const NAMES: ReadonlyArray<readonly [PersonField, RegExp, (words: string) => boolean]> = [
  ['email', /mail/i, (words) => /^[^\s@]+@[^\s@]+$/.test(words)],
  ['born', /born|birth|geburt/i, hasYear],
  ['age', /(?:^|[_-])(?:age|alter)$|Age$/, (words) => /^\d{1,3}$/.test(words)],
  ['address', /address|street|anschrift|adresse/i, (words) => /\p{L}/u.test(words) && !words.includes('@')],
  // the name of a file or of a product is no name of a person
  ['name', /^name$|(?:customer|person|applicant|sender|patient|employee|candidate|client|guest|member|full|kunde|absender)_?-?(?:name)?$/i, (words) => /^\p{Lu}[\p{L}'’.-]*,? (?:[\p{L}'’.-]+ )*\p{Lu}[\p{L}'’.-]*$/u.test(words)],
]
const SALUTATION = '(Ms|Mrs|Miss|Mr|Frau|Herr|Herrn|Madame|Monsieur|Señora|Señor)\\.?'

/** Null: nothing in the case looks like a person. */
export function personIn(test: Pick<PackageTest, 'input' | 'start' | 'talk'>): PersonWords | null {
  const person: Record<string, string> = {}
  const texts: string[] = []
  const walk = (value: unknown, key: string): void => {
    if (typeof value === 'string' || typeof value === 'number') {
      const words = String(value)
      if (typeof value === 'string') texts.push(words)
      if (words.length > PACKAGE_LIMITS.wordsOfPerson || words.includes('\n')) return
      for (const [field, isNamed, fits] of NAMES) if (person[field] === undefined && isNamed.test(key) && fits(words)) person[field] = words
    } else if (Array.isArray(value)) value.forEach((one) => walk(one, key))
    else if (typeof value === 'object' && value !== null) for (const [field, one] of Object.entries(value)) walk(one, field)
  }
  // the input says it before the systems do, which know others too
  for (const place of [test.input, test.talk, test.start]) if (Object.keys(person).length === 0) walk(place, '')
  if (Object.keys(person).length === 0) return null
  if (person.name !== undefined) {
    const { last } = partsOf(person.name)
    const said = texts.map((text) => new RegExp(`(?<!\\p{L})${SALUTATION} (?:\\p{L}+ )?${last.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'u').exec(text)).find((found) => found !== null)
    if (said) person.salutation = said[1]!
  }
  return person
}
