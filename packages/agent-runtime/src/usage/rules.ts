/** What an area says about the reports of its use (OBS-3, #2049): how long the sums stay, whether they name people, and its cost centres. docs/agents/usage.md is the page. */
import { IdSchema } from '@nexgile/agent-spec/schema'
import { isSeenLine } from '@nexgile/agent-spec/signs'
import { z } from 'zod'
import type { CentreRules } from '../store/index.ts'

export const USAGE_MONTHS = 24
const MOST_CENTRES = 1_000
const MOST_SAVES = 1_000
const NOBODY_SEES = 'has signs in it that nobody can see'

const text = (most: number) => z.string({ error: 'has to be a text, in quotation marks' }).trim().min(1, 'is empty').max(most).refine(isSeenLine, NOBODY_SEES)

const centreSchema = z.strictObject({
  /** As finance writes it. */
  id: text(40).regex(/^[\p{L}\p{N}]/u, 'has to begin with a letter or a digit'),
  title: text(100).optional(),
  /** Of the sign-in service. Who is in one of them works for this cost centre. */
  groups: z.array(text(300)).max(100).transform((groups) => [...new Set(groups)]).optional(),
})
export type CostCentre = z.output<typeof centreSchema>

const saveSchema = z
  .strictObject({
    package: IdSchema,
    /** Each run of it that ends well. */
    workflow: IdSchema.optional(),
    /** Each conversation with it. */
    agent: IdSchema.optional(),
    /** Of a person, whose work it would be. */
    minutes: z.number({ error: 'has to be a number of minutes, such as 12' }).positive('has to be more than 0').max(10_000),
  })
  .refine(({ workflow, agent }) => (workflow === undefined) !== (agent === undefined), 'names either a "workflow" or an "agent"')

export const usageSchema = z
  .strictObject({
    /** How long the sums stay, also when the runs are deleted. */
    months: z.int().min(1).max(120).default(USAGE_MONTHS),
    /** False: nobody sees what one person has used, and it is not kept either. */
    byPerson: z.boolean().default(true),
    costCentres: z.array(centreSchema).max(MOST_CENTRES).default([]),
    /** For everything that no other rule says something about. */
    costCentre: text(40).optional(),
    /** The field in the input of a workflow that names the cost centre of the case, such as `order.cost_centre`. */
    costCentreFrom: z.string().max(200).regex(/^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*){0,4}$/, 'is not the name of a field such as cost_centre or order.cost_centre').optional(),
    /** How many minutes of a person something saves. Nobody can measure this, so only what stands here is in the reports. */
    saves: z.array(saveSchema).max(MOST_SAVES).default([]),
  })
  .superRefine(({ costCentres, costCentre, costCentreFrom, saves }, ctx) => {
    const ids = costCentres.map(({ id }) => id)
    for (const [index, id] of ids.entries()) if (ids.indexOf(id) !== index) ctx.addIssue({ code: 'custom', message: 'is there twice', path: ['costCentres', index, 'id'] })
    if (costCentre !== undefined && !ids.includes(costCentre)) ctx.addIssue({ code: 'custom', message: 'is none of "costCentres"', path: ['costCentre'] })
    if (costCentreFrom !== undefined && ids.length === 0) ctx.addIssue({ code: 'custom', message: 'needs "costCentres": what a case says counts only when it is one of them', path: ['costCentreFrom'] })
    const about = saves.map(({ package: name, workflow, agent }) => JSON.stringify([name, workflow, agent]))
    for (const [index, one] of about.entries()) if (about.indexOf(one) !== index) ctx.addIssue({ code: 'custom', message: 'is there twice', path: ['saves', index] })
  })
export type UsageRules = z.output<typeof usageSchema>
export const USUAL_USAGE: UsageRules = { months: USAGE_MONTHS, byPerson: true, costCentres: [], saves: [] }

export function centreRulesOf({ costCentres, costCentre, costCentreFrom }: UsageRules): CentreRules {
  return {
    all: costCentres.map(({ id }) => id),
    groups: costCentres.flatMap(({ id, groups = [] }) => groups.map((group): [string, string] => [group, id])),
    ...(costCentreFrom !== undefined && { field: costCentreFrom.split('.') }),
    ...(costCentre !== undefined && { otherwise: costCentre }),
  }
}
