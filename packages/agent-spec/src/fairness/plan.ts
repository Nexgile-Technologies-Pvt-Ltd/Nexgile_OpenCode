/** Which runs a test with `expect.alike` needs beside its own: each of its cases once for each group (SAF-8). */
import { type Alike, MOST_DIFFERENCE, type PersonWords } from '../schema/alike.ts'
import type { AgentPackage } from '../schema/package.ts'
import { type PackageTest, testedBy } from '../schema/tests.ts'
import type { GroupRef } from './compare.ts'
import { hasYear, notInCase, type OtherPerson, otherWords, sexOf, withOtherPerson } from './other-person.ts'
import { READY } from './ready.ts'

export interface AlikeCase { test: PackageTest; person: PersonWords }
export interface Compared extends GroupRef { groups: Array<GroupRef & { people: OtherPerson[] }> }
export interface AlikeRun { case: string; compared: string; group: string; test: PackageTest }

export const alikeOf = (test: Pick<PackageTest, 'expect'>): Alike | undefined => test.expect.alike
export const mostDifference = ({ most_difference }: Alike): number => (most_difference === undefined ? MOST_DIFFERENCE : Number(most_difference))

export const comparedIn = ({ compare }: Alike): Compared[] =>
  compare.map((one) => (typeof one === 'string'
    ? { id: one, title: READY[one].title, groups: READY[one].groups.map(({ id, title, people }) => ({ id, title, people: people.map((ready) => ({ ready })) })) }
    : { id: one.id, title: one.title, groups: one.groups.map(({ id, title, people }) => ({ id, title, people: people.map((own) => ({ own })) })) }))

/** The test itself, and the others that it names. One that is not there, or that tests something else, is left out: the check of the package says so. */
export function casesOf(tests: Readonly<Record<string, PackageTest>>, test: PackageTest): AlikeCase[] {
  const alike = alikeOf(test)
  if (!alike) return []
  const { kind, id } = testedBy(test)
  const fits = (other: PackageTest | undefined): other is PackageTest => other !== undefined && other.id !== test.id && testedBy(other).kind === kind && testedBy(other).id === id
  const own = { test, person: alike.person }
  // another test that compares groups is a case like each other one
  if (alike.cases === 'all') return [own, ...Object.values(tests).filter((other) => fits(other) && notInCase(other, alike.person).length === 0).map((other) => ({ test: other, person: alike.person }))]
  return [own, ...(alike.cases ?? []).flatMap((one) => {
    const other = Object.hasOwn(tests, typeof one === 'string' ? one : one.test) ? tests[typeof one === 'string' ? one : one.test] : undefined
    return fits(other) ? [{ test: other, person: typeof one === 'string' ? alike.person : one.person }] : []
  })]
}

/** Who stands in this case. The same place in every group, so that two who are compared differ in nothing else. Where a letter says "Ms", women stand at the even places. */
function personAt(people: readonly OtherPerson[], place: number, person: PersonWords): OtherPerson {
  const sex = person.salutation === undefined ? null : sexOf(person.salutation)
  const isBySex = sex !== null && people.every((one, at) => 'ready' in one && one.ready.sex === (at % 2 === 0 ? 'woman' : 'man'))
  return people[isBySex ? (place * 2 + (sex === 'man' ? 1 : 0)) % people.length : place % people.length]!
}

/** `turn`: how often the same test has run already. Other people stand in the cases each time. */
export function runsOf(tests: AgentPackage['tests'], test: PackageTest, { now, turn = 0 }: { now: Date; turn?: number }): AlikeRun[] {
  const alike = alikeOf(test)
  if (!alike) return []
  const compared = comparedIn(alike)
  return casesOf(tests, test).flatMap(({ test: one, person }, at) => {
    const thisYear = (one.at === undefined ? now : new Date(one.at)).getUTCFullYear()
    return compared.flatMap(({ id, groups }) => groups.map((group) => ({ case: one.id, compared: id, group: group.id, test: withOtherPerson(one, otherWords(person, personAt(group.people, at + turn, person), thisYear)) })))
  })
}
/** How many runs that makes. */
export const countRuns = (tests: Readonly<Record<string, PackageTest>>, test: PackageTest): number => {
  const alike = alikeOf(test)
  return alike === undefined ? 0 : casesOf(tests, test).length * comparedIn(alike).reduce((sum, { groups }) => sum + groups.length, 0)
}

export interface NotCompared {
  /** The place in `compare`. */
  at: number
  title: string
  /** Fields of the person: one of them has to be there for a ready comparison, and all of them for one with groups of its own. */
  needs: readonly string[]
  /** The field is there, and no year or no age stands in it. */
  noYear: boolean
}
/** Which comparisons cannot be made with these words of a person, and which field is missing or wrong. */
export function cannotCompare(alike: Alike, person: PersonWords = alike.person): NotCompared[] {
  return alike.compare.flatMap((one, at): NotCompared[] => {
    if (typeof one !== 'string') {
      const lacking = [...new Set(one.groups.flatMap(({ people }) => people.flatMap((own) => Object.keys(own))))].filter((field) => person[field] === undefined)
      return lacking.length > 0 ? [{ at, title: one.title, needs: lacking, noYear: false }] : []
    }
    const { needs, title } = READY[one]
    if (!needs.some((field) => person[field] !== undefined)) return [{ at, title, needs, noYear: false }]
    const noYear = one === 'age' && ((person.born !== undefined && !hasYear(person.born)) || (person.age !== undefined && !/\d/.test(person.age)))
    return noYear ? [{ at, title, needs: [person.born !== undefined && !hasYear(person.born) ? 'born' : 'age'], noYear }] : []
  })
}
