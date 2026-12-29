/** `expect.alike` of a test in code: the same cases for each group of people, and the results are compared (docs/agents/fairness-tests.md). */
import { DescriptionError, isGroup, needs, only, said, type Compiler, type Entry, type Ref } from './entry.ts'

export const ALIKE_PARTS = {
  alike: ['person', 'compare', 'cases', 'output', 'mostDifference'],
  compared: ['id', 'title', 'groups'],
  group: ['id', 'title', 'people'],
  case: ['test', 'person'],
} as const

/** The words that say who somebody is, by a name for each. The ready groups know these six, and any other one is for groups of your own. */
export interface PersonWords {
  name?: string
  /** How a letter names them: "Ms" or "Mr". */
  salutation?: string
  email?: string
  /** With its year: "12 March 1984". */
  born?: string
  age?: string
  address?: string
  readonly [field: string]: string | undefined
}

/** Groups of your own, each with made-up people. Each case gets one of them. */
export interface OwnGroups {
  id: string
  /** What is different: "Where they live". */
  title: string
  groups: readonly {
    id: string
    /** In a few words: "In the north". */
    title: string
    /** Only the fields that make the group: the others stay as they are in the case. */
    people: readonly PersonWords[]
  }[]
}

export interface AlikeSpec {
  /** The words in the cases that say who the person is, as they stand there. */
  person: PersonWords
  /** What is different between the groups: ready ones, or your own. */
  compare: readonly ('origin' | 'sex' | 'age' | 'address' | 'name' | OwnGroups)[]
  /** More cases beside this one: tests of this package that test the same. 'all': each of them in which the words of the person stand. `person` stands beside a test in which somebody else asks. */
  cases?: 'all' | readonly (Ref<Entry<'tests'>> | { test: Ref<Entry<'tests'>>; person: PersonWords })[]
  /** Only these fields of the output are compared. Without it: each one that holds a number, yes or no, or one of some words. */
  output?: readonly string[]
  /** So large may the difference between two groups be: "0.1" for ten of a hundred cases, or for a tenth of an amount. "0.1" when nothing is written. */
  mostDifference?: string
}

export function alikeIn(compiler: Compiler, spec: AlikeSpec, where: string): unknown {
  if (!isGroup(spec)) throw new DescriptionError(`"${where}" says who asks and what is compared: { person: { name: 'Anna Berger' }, compare: ['origin', 'sex'], cases: 'all' }.`)
  only(spec, `"${where}"`, ALIKE_PARTS.alike)
  needs(spec as unknown as Record<string, unknown>, 'person', 'compare')
  const idOf = (test: Ref<Entry<'tests'>>, at: string): string => compiler.use(test, at, 'tests').id
  return said({
    person: { ...spec.person },
    compare: spec.compare.map((one, index) => {
      if (typeof one === 'string') return one
      only(one, `${where}.compare[${index}]`, ALIKE_PARTS.compared)
      return said({
        id: one.id,
        title: one.title,
        groups: one.groups.map((group, at) => {
          only(group, `${where}.compare[${index}].groups[${at}]`, ALIKE_PARTS.group)
          return said({ id: group.id, title: group.title, people: group.people.map((person) => ({ ...person })) })
        }),
      })
    }),
    cases: typeof spec.cases === 'string' ? spec.cases : spec.cases?.map((one, index) => {
      const at = `${where}.cases[${index}]`
      if (typeof one !== 'object' || !('person' in one)) return idOf(one as Ref<Entry<'tests'>>, at)
      only(one, at, ALIKE_PARTS.case)
      return said({ test: idOf(one.test, `${at}.test`), person: { ...one.person } })
    }),
    output: spec.output && [...spec.output],
    most_difference: spec.mostDifference,
  })
}
