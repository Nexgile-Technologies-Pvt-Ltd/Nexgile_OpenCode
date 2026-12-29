/**
 * What the files say about flows and agents of other packages (FLW-5, docs/agents/other-packages.md). The package that calls names the other
 * one, the releases that it takes, and what it expects. The other package says who may call: nobody, when it says nothing.
 */
import { z } from 'zod'
import { type ObjectData, ObjectDataSchema } from './data.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { IdSchema, noneTwice } from './text.ts'

const NUMBER = '(?:0|[1-9][0-9]{0,8})'
/** `^3`, `^3.2`, `~3.2.1`, or one release alone: `3.2.0`. */
export const RANGE_PATTERN = new RegExp(`^(?:[\\^~]${NUMBER}(?:\\.${NUMBER}){0,2}|${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-[0-9A-Za-z-]{1,40}(?:\\.[0-9A-Za-z-]{1,40}){0,5})?)$`)

export const ReleaseRangeSchema = z
  .string({ error: (issue) => (typeof issue.input === 'number' ? `Write which releases are taken as a text: "^${issue.input}".` : undefined) })
  .regex(RANGE_PATTERN, { error: 'Write "^3.2" for 3.2 and every later release up to 4.0, "~3.2" for 3.2 with its corrections, or "3.2.0" for this one alone.' })
  .describe('Which releases are taken: "^3.2" is 3.2 and every later one up to 4.0, "~3.2" is 3.2 with its corrections, "3.2.0" is this one alone. Which one it is, is decided when the run begins, and stays so.')

/** What the package that calls relies on. A release of the other package that does not give it is not taken. */
export const ExpectsSchema = z.strictObject({
  input: ObjectDataSchema.describe('What it is given.'),
  output: ObjectDataSchema.describe('What has to come back. What else the other one gives is left out. Without it, only that it is done.').optional(),
  changes: z.boolean().describe('true: it may change something in a business system. Without it, a release that changes something is not taken.').optional(),
})
export type Expects = z.infer<typeof ExpectsSchema>

/** The three fields that name a flow or an agent of another package. */
export const otherFields = {
  package: IdSchema.describe('Only for one of another package: the name of that package. Its release says who may call it, and it runs with its own rights, limits and approvals.').optional(),
  release: ReleaseRangeSchema.optional(),
  expects: ExpectsSchema.describe('Only for one of another package: what this package relies on. The check of this package knows it from here, and the Runtime compares it with the release.').optional(),
}
/** The same for a type: either all three are there, or none is. */
export interface OfOther { package: string; release: string; expects: Expects }
export interface OfOwn { package?: undefined; release?: undefined; expects?: undefined }

export function otherProblem(value: { package?: string | undefined; release?: unknown; expects?: unknown }): { path: string[]; message: string } | null {
  if (value.package === undefined) {
    const left = (['release', 'expects'] as const).find((field) => value[field] !== undefined)
    return left === undefined ? null : { path: [left], message: `"${left}" belongs to one of another package. Name that one in "package", or take "${left}" out.` }
  }
  if (value.release === undefined) return { path: ['release'], message: `Say which releases of "${value.package}" are taken: release: "^3.2".` }
  if (value.expects === undefined) return { path: ['expects'], message: `Say in "expects" what "${value.package}" is given and what has to come back, each as a shape.` }
  return null
}

/** The packages that may call a flow or ask an agent. */
export const CallersSchema = z.array(IdSchema).min(1).max(PACKAGE_LIMITS.callers).superRefine(noneTwice)

export const NOTHING_EXPECTED: ObjectData = { type: 'object', properties: {} }
