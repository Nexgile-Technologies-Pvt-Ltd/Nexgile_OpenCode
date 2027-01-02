/**
 * What is said of an action in an area for tests that reaches somebody outside of the company for real (docs/agents/only-a-test.md). The record and programs have
 * the English words. No address stands in them, because an area may hide addresses: the names of the fields say which one is meant.
 */
import { IN_TESTS } from './check.ts'

export interface RealPeople {
  /** Where in the input an address, a telephone number or a chat of somebody outside stands: `/to`, `/guests/1`. */
  at: readonly string[]
  /** An address or a number of somebody outside stands in the package itself. */
  inPackage: boolean
  /** It answers somebody, and only the other system knows whom. */
  answers: boolean
  /** Everybody can read it. */
  everybody: boolean
}

/** So many places are named. */
const MOST_NAMED = 10
const [BEFORE, AFTER] = [`${IN_TESTS}: `, '. A person decides.']
const ALSO = { more: 'and more', inPackage: 'an address in the package', answers: 'whoever is answered', everybody: 'everybody who can read it' } as const
/** The name of a field comes out of a package, and the sentence has to end where we say so. */
const placeOf = (path: string): string => `“${path.replace(/^\//, '').replace(/[“”,]/g, ' ')}”`

/** For whoever decides, and for the record. */
export function realPeopleWords({ at, ...also }: RealPeople): string {
  const others = (['inPackage', 'answers', 'everybody'] as const).flatMap((name) => (also[name] ? [ALSO[name]] : []))
  return BEFORE + [...at.slice(0, MOST_NAMED).map(placeOf), ...(at.length > MOST_NAMED ? [ALSO.more] : []), ...others].join(', ') + AFTER
}
/** What `realPeopleWords` has been told. Null: it is another sentence. `hasMore`: not all fields are named there. */
export function realPeopleOf(reason: string): (RealPeople & { hasMore: boolean }) | null {
  if (!reason.startsWith(BEFORE) || !reason.endsWith(AFTER)) return null
  const parts = reason.slice(BEFORE.length, reason.length - AFTER.length).split(', ')
  const has = (name: keyof typeof ALSO): boolean => parts.includes(ALSO[name])
  return { at: parts.flatMap((part) => (part.startsWith('“') && part.endsWith('”') ? [`/${part.slice(1, -1)}`] : [])), inPackage: has('inPackage'), answers: has('answers'), everybody: has('everybody'), hasMore: has('more') }
}
