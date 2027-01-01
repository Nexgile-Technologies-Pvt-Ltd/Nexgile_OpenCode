/**
 * What an organisation, an area or a policy says of classes of information (GRD-3): from which class on which models read a text, to which systems it may
 * go, and who may see it. A rule holds for its class and for every one above. Where several hold, each of them has to be kept.
 */
import { z } from 'zod'
import { markingIn, markingInValue } from './marking.ts'
import { CLASS_SCHEME_IDS, classesOf, classInWords, highestClass, INFORMATION_CLASSES, type InformationClass, isAtLeast, nameOfClass, schemeOf } from './schemes.ts'

export const CLASS_LIMITS = { rules: 10, names: 50, lists: 5 } as const
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/
/** The same, or a site that a program in a sealed box reaches, as its package names it: "api.example.com". */
const SYSTEM = /^(?=.{1,255}$)(?:[a-z0-9][a-z0-9-]{0,62}|(?:\*\.)?[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+(?::\d{1,5})?)$/
/** The lists of names in a rule, for whoever writes one in a form. */
export type ClassNames = 'connections' | 'labels' | 'systems' | 'roles'
export const isClassName = (of: ClassNames, word: string): boolean => (of === 'systems' ? SYSTEM : NAME).test(word)
const names = (of: string, least: 0 | 1, says: string, is = NAME) =>
  z.array(z.string().regex(is, `is not the name of ${of}: small letters, digits and "-", at most 63`)).min(least, `names no ${of.replace(/^an? /, '')}`).max(CLASS_LIMITS.names).refine((all) => new Set(all).size === all.length, 'names one twice').describe(says).optional()

export const ClassRuleSchema = z
  .strictObject({
    from: z.enum(INFORMATION_CLASSES).describe('The lowest class for which this holds, such as "protected". It holds for every higher one too.'),
    models: z
      .strictObject({
        connections: names('a connection', 1, 'Only models of these connections read such a text, such as "own-au".'),
        labels: names('a label', 1, 'The connection of the model needs all of these labels (docs/agents/models.md, "Labels").'),
      })
      .refine(({ connections, labels }) => connections !== undefined || labels !== undefined, 'needs "connections" or "labels"')
      .describe('Which models may read it. Without this field, each one of the area.')
      .optional(),
    systems: names('a system', 0, 'The connections and services to which it may go: actions, reads, checks, channels and mail. An empty list: to none. Without this field, to each one of the area.', SYSTEM),
    roles: names('a role', 1, 'Only people and access keys with one of these roles in the area see it. Without this field, everybody who sees the case.'),
  })
  .refine(({ models, systems, roles }) => models !== undefined || systems !== undefined || roles !== undefined, 'says nothing. Write "models", "systems" or "roles"')
export type ClassRule = z.infer<typeof ClassRuleSchema>

const ofScheme = ({ scheme, unmarked, rules }: { scheme: ClassRules['scheme']; unmarked?: InformationClass | undefined; rules: ClassRule[] }, ctx: { addIssue(issue: { code: 'custom'; message: string; path: Array<string | number> }): void }): void => {
  const strange = (one: InformationClass, path: Array<string | number>): void => {
    if (schemeOf(one) !== scheme) ctx.addIssue({ code: 'custom', message: `is no class of "${scheme}". It has ${classesOf(scheme).join(', ')}`, path })
  }
  if (unmarked) strange(unmarked, ['unmarked'])
  rules.forEach(({ from }, i) => strange(from, ['rules', i, 'from']))
  const twice = rules.findIndex(({ from }, i) => rules.some((other, at) => at < i && other.from === from))
  if (twice >= 0) ctx.addIssue({ code: 'custom', message: `has "${rules[twice]!.from}" twice. Write one rule for each class`, path: ['rules', twice, 'from'] })
}
export const ClassRulesSchema = z
  .strictObject({
    scheme: z.enum(CLASS_SCHEME_IDS).describe('Whose classes these are. "pspf": those of the Protective Security Policy Framework of Australia.'),
    unmarked: z.enum(INFORMATION_CLASSES).describe('What a new case counts as when nothing in it says a class. Without this field it has none.').optional(),
    rules: z.array(ClassRuleSchema).min(1, 'has no rule').max(CLASS_LIMITS.rules),
  })
  .superRefine(ofScheme)
export type ClassRules = z.infer<typeof ClassRulesSchema>

/** What has to hold for one class. Null for each part: nothing is asked. */
export interface ClassNeeds {
  /** The connections whose models may read it. */
  connections: readonly string[] | null
  /** What a connection of a model needs. */
  labels: readonly string[]
  /** Where it may go. */
  systems: readonly string[] | null
  /** Who may see it. */
  roles: readonly string[] | null
}
const NOTHING: ClassNeeds = { connections: null, labels: [], systems: null, roles: null }
const both = (a: readonly string[] | null, b: readonly string[] | undefined): readonly string[] | null => (b === undefined ? a : a === null ? b : a.filter((one) => b.includes(one)))

/** Of several who say something, such as the organisation and an area, everything holds. */
export function needsOf(all: readonly ClassRules[], one: InformationClass | null): ClassNeeds {
  if (one === null) return NOTHING
  return all.flatMap(({ rules }) => rules).filter(({ from }) => isAtLeast(one, from)).reduce<ClassNeeds>((needs, { models, systems, roles }) => ({
    connections: both(needs.connections, models?.connections), labels: [...new Set([...needs.labels, ...(models?.labels ?? [])])],
    systems: both(needs.systems, systems), roles: both(needs.roles, roles),
  }), NOTHING)
}
const asMany = (was: readonly string[] | null, is: readonly string[] | null): boolean => was === null || (is !== null && is.every((one) => was.includes(one)))
/** The classes of which `to` asks less than `from`: a model, a system or a person more could have such a text. Empty: `to` is as strict, or stricter. */
export const looserClasses = (from: readonly ClassRules[], to: readonly ClassRules[]): InformationClass[] =>
  INFORMATION_CLASSES.filter((one) => {
    const [was, is] = [needsOf(from, one), needsOf(to, one)]
    return !asMany(was.connections, is.connections) || !was.labels.every((label) => is.labels.includes(label)) || !asMany(was.systems, is.systems) || !asMany(was.roles, is.roles)
  })
/** The same rules once, in their order. */
export const joinClassRules = (one: readonly ClassRules[], other: readonly ClassRules[]): ClassRules[] =>
  [...one, ...other.filter((more) => !one.some((known) => JSON.stringify(known) === JSON.stringify(more)))]

/** A rule of which a newer program has written more than this one can read: nobody gets such a text, for a rule that is left out lets everything through. */
const CLOSED: Omit<ClassRule, 'from'> = { models: { connections: [] }, systems: [] }
/** What somebody has kept, whatever it is. A rule that cannot be read holds for its class, or for every one when that cannot be read either. */
export function classRulesIn(value: unknown): ClassRules | null {
  if (value === undefined || value === null) return null
  const read = ClassRulesSchema.safeParse(value)
  if (read.success) return read.data
  const held = (typeof value === 'object' ? value : {}) as { scheme?: unknown; unmarked?: unknown; rules?: unknown }
  const scheme = CLASS_SCHEME_IDS.find((one) => one === held.scheme) ?? CLASS_SCHEME_IDS[0]
  const known = classesOf(scheme)
  const unmarked = known.find((one) => one === held.unmarked)
  const rules = (Array.isArray(held.rules) && held.rules.length > 0 ? (held.rules as unknown[]) : [null]).map((rule): ClassRule => {
    const one = ClassRuleSchema.safeParse(rule)
    if (one.success && known.includes(one.data.from)) return one.data
    return { from: known.find((name) => name === (rule as { from?: unknown } | null)?.from) ?? known[0]!, ...CLOSED }
  })
  return { scheme, ...(unmarked && { unmarked }), rules }
}

/** Whether anything is asked of this class. What a case says that has such a class stays in the case: nobody makes a memory, an example or a test of it. */
export const isRestricted = ({ connections, labels, systems, roles }: ClassNeeds): boolean => connections !== null || labels.length > 0 || systems !== null || roles !== null

/** The highest class that a rule names: a file whose class nobody can read counts as this one. */
export const highestNamed = (all: readonly ClassRules[]): InformationClass | null => highestClass(all.flatMap(({ rules }) => rules.map(({ from }) => from)))
export const unmarkedClass = (all: readonly ClassRules[]): InformationClass | null => highestClass(all.map(({ unmarked }) => unmarked))
/** The class that stands in a value itself, by its markings and by its fields for them. */
export const classOfValue = (value: unknown, all: readonly ClassRules[]): InformationClass | null =>
  highestClass([...new Set(all.map(({ scheme }) => scheme))].map((scheme) => markingInValue(value, scheme)?.class))

/**
 * What a workflow or a person says of a case: the class by its word here or by its name. What is no class counts as the highest that a rule names, because nobody
 * can say that it is a lower one. Null: no rule names one.
 */
export const classSaid = (said: unknown, all: readonly ClassRules[]): InformationClass | null =>
  (typeof said === 'string' ? highestClass(CLASS_SCHEME_IDS.map((scheme) => classInWords(said, scheme) ?? markingIn(said, scheme)?.class)) : null) ?? highestNamed(all)

/** The classes that something follows from: a text with one of them may not go everywhere, or not everybody may see it. */
export const restrictedClasses = (all: readonly ClassRules[]): InformationClass[] => (all.length === 0 ? [] : INFORMATION_CLASSES.filter((one) => isRestricted(needsOf(all, one))))
/** The class of a document, by what its head says and by its markings, in every scheme: it is looked at when it comes in, and an area can get its rules later. */
export const classInDocument = (head: unknown, texts: readonly string[]): InformationClass | null => highestClass(CLASS_SCHEME_IDS.map((scheme) => highestClass([markingInValue(head, scheme)?.class, markingInValue(texts, scheme)?.class])))

/** The class of a document of a package: what its head says, or a marking in it, whichever is higher. */
export const classOfDocument = ({ class: said, title, source, body }: { class?: InformationClass | undefined; title: string; source?: string | undefined; body: string }): InformationClass | null =>
  highestClass([said, classInDocument([title, source ?? null], [body])])

/** The classes that somebody with these roles may not see. */
export const hiddenFrom = (all: readonly ClassRules[], roles: ReadonlySet<string>): InformationClass[] =>
  INFORMATION_CLASSES.filter((one) => {
    const { roles: wanted } = needsOf(all, one)
    return wanted !== null && !wanted.some((role) => roles.has(role))
  })

/** Why a model of this connection may not read a text of this class, in one sentence. Null: it may. */
export function whyNoModel(all: readonly ClassRules[], one: InformationClass | null, connection: { name: string; labels: readonly string[] }): string | null {
  const { connections, labels } = needsOf(all, one)
  const missing = labels.filter((label) => !connection.labels.includes(label))
  if ((connections === null || connections.includes(connection.name)) && missing.length === 0) return null
  const may = connections === null ? '' : connections.length === 0 ? ' No connection may read it.' : ` These may: ${connections.join(', ')}.`
  return `This text has the class ${nameOfClass(one!)}, and models of the connection "${connection.name}" may not read it${missing.length > 0 ? `: it lacks the label ${missing.map((label) => `"${label}"`).join(' and ')}` : ''}.${may}`
}
/** The same for a system that would get it. */
export function whyNoSystem(all: readonly ClassRules[], one: InformationClass | null, system: string): string | null {
  const { systems } = needsOf(all, one)
  if (systems === null || systems.includes(system)) return null
  return `This case has the class ${nameOfClass(one!)}, and nothing of it may go to "${system}".${systems.length === 0 ? ' It goes to no system at all.' : ` It may go to ${systems.join(', ')}.`}`
}
