/**
 * Several connections of an area under one name of a package (TOL-2, #2151), as settings `connectionChoices.<package>_<connection>`. A package says
 * `supplier`, and the area has `north`, `south` and `west`, each with an account of its own. Whoever starts a run names one of them, or gets the usual
 * one. A choice gives no right: the agent still needs the connection `supplier` in its identity, and every rule and every limit holds as before.
 */
import { IdSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'

/** Under one name. A company with more accounts than this has them behind an address of its own. */
export const MOST_CHOICES = 1_000
const MOST_FOR = 100

const Words = z.string().trim().min(1).max(200)
/** One of the Runtime, one that a package names, or one that the sign-in gives. Any other word would be a role that nobody can have. */
const Role = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not a role: small letters, digits and "-", at most 64')

const choiceSchema = z.strictObject({
  title: Words.describe('What people read: "South". Without it, the key.').optional(),
  connection: z.string().min(1).max(63).describe('The connection of the area that is used: its address and its secret.'),
  for: z
    .strictObject({
      roles: z.array(Role).max(MOST_FOR).describe('People with one of these roles.').optional(),
      keys: z.array(z.string().min(1).max(100)).max(MOST_FOR).describe('Programs with one of these access keys, by the number of the key.').optional(),
    })
    .refine(({ roles = [], keys = [] }) => roles.length + keys.length > 0, 'names nobody. Leave it out, and everybody who may start the workflow can choose it')
    .describe('Who may choose it. Without this, everybody who may start the workflow.')
    .optional(),
})

export const choicesSchema = z
  .strictObject({
    title: Words.describe('What the form of a start asks: "Supplier". Without it, the name of the connection.').optional(),
    usual: IdSchema.describe('The key of the choice that a start without one gets. Without it, such a start is refused.').optional(),
    starts: z.record(z.string().regex(/^[a-z0-9-]{1,100}\.[a-z0-9-]{1,100}\.[a-z0-9_-]{1,100}$/, 'is no start: "finance.order.new-letter" is the package, the workflow and the start in its file'), IdSchema)
      .describe('For starts at which nobody can say it, such as something that happens in a ready connection: {"finance.order.new-letter": "south"}.').optional(),
    choices: z.record(IdSchema, choiceSchema).describe('By their keys, which a program sends: "south".'),
  })
  .superRefine(({ usual, starts = {}, choices }, ctx) => {
    const count = Object.keys(choices).length
    if (count === 0) ctx.addIssue({ code: 'custom', path: ['choices'], message: 'has nothing to choose. Take the whole setting away in place of this' })
    if (count > MOST_CHOICES) ctx.addIssue({ code: 'custom', path: ['choices'], message: `has more than ${MOST_CHOICES.toLocaleString('en-US')}` })
    if (usual !== undefined && !Object.hasOwn(choices, usual)) ctx.addIssue({ code: 'custom', path: ['usual'], message: 'is none of the choices' })
    for (const [start, key] of Object.entries(starts)) if (!Object.hasOwn(choices, key)) ctx.addIssue({ code: 'custom', path: ['starts', start], message: 'is none of the choices' })
  })
export type ChoicesOfConnection = z.output<typeof choicesSchema>
export type Choice = z.output<typeof choiceSchema>
export type ConnectionChoices = Readonly<Record<string, ChoicesOfConnection>>

/** `finance_supplier`: the package, and the connection as the package calls it. No id of a package holds a "_". */
export const CHOICES_KEY = /^[a-z0-9-]{1,100}_[a-z0-9-]{1,100}$/
export function placeOfChoices(key: string): { package: string; connection: string } {
  const [name, connection] = key.split('_') as [string, string]
  return { package: name, connection }
}
export const keyOfChoices = (of: { package: string; connection: string }): string => `${of.package}_${of.connection}`

/** What one package has to choose from, by the names of its connections. */
export function choicesOf(all: ConnectionChoices, packageName: string): Map<string, ChoicesOfConnection> {
  const start = `${packageName}_`
  return new Map(Object.entries(all).flatMap(([key, choices]) => (key.startsWith(start) ? [[key.slice(start.length), choices] as const] : [])))
}
