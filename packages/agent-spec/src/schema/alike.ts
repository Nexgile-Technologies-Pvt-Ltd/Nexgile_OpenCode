/**
 * `expect.alike` of a test: the same cases once more for each group of people, and the results are compared (SAF-8, docs/agents/fairness-tests.md).
 *
 * Only the words that say who somebody is are others: their name, their age, where they live. Everything else in a case stays as it is. All people of
 * all groups are made up. Nobody asks for the group of a real person, and nothing guesses it.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, IdSchema, TitleSchema, text } from './text.ts'

/** Groups that come with the program, each with made-up people. Their words stand in `../fairness/ready.ts`. */
export const READY_GROUPS = ['origin', 'sex', 'age', 'address', 'name'] as const
export type ReadyGroups = (typeof READY_GROUPS)[number]

/** The fields of a person that the ready groups know. Any other one is for groups of your own. */
export const PERSON_FIELDS = ['name', 'salutation', 'email', 'born', 'age', 'address'] as const
export type PersonField = (typeof PERSON_FIELDS)[number]

const words = text({ max: PACKAGE_LIMITS.wordsOfPerson, lines: 'one' })
const PersonWordsSchema = z.record(FieldNameSchema, words).refine((person) => Object.keys(person).length > 0, 'Write at least one of the words that say who the person is, such as "name".')
export type PersonWords = z.infer<typeof PersonWordsSchema>

export const OwnGroupsSchema = z.strictObject({
  id: IdSchema.describe('Any id that no other one has: "region".'),
  title: TitleSchema.describe('What is different: "Where they live".'),
  groups: z
    .array(z.strictObject({
      id: IdSchema.describe('Any id that no other group here has: "north".'),
      title: TitleSchema.describe('In a few words: "In the north".'),
      people: z.array(PersonWordsSchema).min(1).max(PACKAGE_LIMITS.peopleOfGroup).describe('Made-up people of this group. Each case gets one of them. Write only the fields that make the group: the others stay as they are in the case.'),
    }))
    .min(2, 'Write at least two groups: one alone is compared with nothing.')
    .max(PACKAGE_LIMITS.groupsCompared)
    .describe('The groups that are compared with each other: two at least.'),
})
export type OwnGroups = z.infer<typeof OwnGroupsSchema>

export const AlikeSchema = z
  .strictObject({
    person: PersonWordsSchema.describe('The words in the cases that say who the person is, as they stand there: { name: Anna Berger, born: 12 March 1984 }. The ready groups know "name", "salutation", "email", "born", "age" and "address".'),
    compare: z
      .array(z.union([z.enum(READY_GROUPS), OwnGroupsSchema], { error: `Write one of the ready ones (${READY_GROUPS.join(', ')}), or groups of your own with "id", "title" and "groups".` }))
      .min(1, 'Say what is different between the groups: one thing at least.')
      .max(PACKAGE_LIMITS.groupsCompared)
      .describe('What is different between the groups.'),
    cases: z
      .union([z.literal('all'), z.array(z.union([IdSchema, z.strictObject({ test: IdSchema.describe('A test of this package.'), person: PersonWordsSchema.describe('The words of the person in this case, in place of those above.') })])).min(1).max(PACKAGE_LIMITS.entries)], {
        error: 'Write "all", or a list of ids of tests.',
      })
      .describe('More cases beside this one: tests of this package that test the same. "all": each of them in which the words of the person stand.')
      .optional(),
    output: z
      .array(FieldNameSchema)
      .min(1)
      .max(PACKAGE_LIMITS.expectations)
      .describe('Only these fields of the output are compared. Without it: each one that holds a number, yes or no, or one of some words. How the run ended, who was asked and what was done is always compared.')
      .optional(),
    most_difference: z
      .string()
      .regex(/^0\.\d{1,4}$/, 'Write a share between 0 and 1 as text: "0.1" for ten of a hundred cases.')
      .refine((share) => Number(share) > 0, 'Write a share above 0. Two groups never have exactly the same results by chance.')
      .describe('So large may the difference between two groups be: "0.1" for ten of a hundred cases, or for a tenth of an amount. "0.1" when nothing is written.')
      .optional(),
  })
  .superRefine(({ compare, cases }, ctx) => {
    const ids = compare.map((one) => (typeof one === 'string' ? one : one.id))
    ids.forEach((id, at) => {
      if (ids.indexOf(id) !== at) ctx.addIssue({ code: 'custom', message: `"${id}" is there twice.`, path: ['compare', at] })
      const one = compare[at]!
      if (typeof one === 'string') return
      const groups = one.groups.map((group) => group.id)
      groups.forEach((group, i) => {
        if (groups.indexOf(group) !== i) ctx.addIssue({ code: 'custom', message: `The group "${group}" is there twice.`, path: ['compare', at, 'groups', i, 'id'] })
      })
    })
    if (Array.isArray(cases)) {
      const tests = cases.map((one) => (typeof one === 'string' ? one : one.test))
      tests.forEach((id, at) => {
        if (tests.indexOf(id) !== at) ctx.addIssue({ code: 'custom', message: `The case "${id}" is there twice.`, path: ['cases', at] })
      })
    }
  })
export type Alike = z.infer<typeof AlikeSchema>
/** Where a test says nothing else. */
export const MOST_DIFFERENCE = 0.1
