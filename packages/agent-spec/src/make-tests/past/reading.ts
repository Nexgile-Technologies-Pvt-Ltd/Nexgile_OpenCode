/** What a person says about a file of past cases: which column holds what, how it writes numbers and days, and what is personal in it. */
import { z } from 'zod'
import type { DataSchema, ObjectData } from '../../schema/data.ts'
import { agentsOfTeam } from '../../schema/agents.ts'
import type { AgentPackage } from '../../schema/package.ts'
import { IdSchema } from '../../schema/text.ts'
import { DateSchema, JsonSchema } from '../../schema/values.ts'
import { agentOfStep, walkSteps } from '../../schema/workflows.ts'
import { PERSONAL_COLUMNS } from './personal.ts'
import type { PastFile } from './read-file.ts'

const column = z.string().min(1).max(500)
/** `amount`, `customer.country`, and for a list `ledgerly.invoices.0.amount`. */
const place = z.string().min(1).max(300).regex(/^[^.]+(?:\.[^.]+)*$/, 'Write a place as names with dots between them: "customer.country".')

const FromSchema = z.union([
  z.strictObject({
    column,
    words: z.record(z.string().max(500), JsonSchema).describe('What a word of this column means: { "genehmigt": true }.').optional(),
    as: z.enum(['text', 'amount', 'day', 'whole', 'yes_no']).describe('For a place in "start", which has no shape of its own. "text" when nothing is written.').optional(),
  }),
  z.strictObject({ always: JsonSchema.describe('The same value in every case.') }),
])
export type From = z.infer<typeof FromSchema>

export const PAST_KINDS = ['rule', 'agent', 'workflow'] as const

export const PastReadingSchema = z.strictObject({
  tests: z.strictObject({ kind: z.enum(PAST_KINDS), id: IdSchema }).describe('What decides such cases now.'),
  input: z.record(place, FromSchema).describe('Where each field of its input comes from.'),
  decision: z.record(place, FromSchema).describe('Where the decision of the person of then stands: fields of the output, or "result" for a workflow.'),
  start: z.record(place, FromSchema).describe('What the business systems held, for a workflow or an agent: "ledgerly.invoices.0.amount".').optional(),
  day: column.describe('The column with the day of the decision.').optional(),
  same_since: DateSchema.describe('The rule was the same since this day, although it was written down later.').optional(),
  writing: z.strictObject({ decimal: z.enum(['.', ',']), days: z.enum(['ymd', 'dmy', 'mdy']) }),
  personal: z.record(column, z.enum(PERSONAL_COLUMNS)).describe('The columns that hold personal data, and what it is.'),
  names: z.array(z.string().trim().min(2).max(200)).max(500).describe('Names that a person saw in the texts. They are replaced in every row.').optional(),
})
export type PastReading = z.infer<typeof PastReadingSchema>

export interface Tested {
  title: string
  input: ObjectData
  /** The shape of what was decided. */
  decision: ObjectData
}

const NOTHING: ObjectData = { type: 'object', properties: {} }
const own = <T>(all: Record<string, T>, id: string): T | undefined => (Object.hasOwn(all, id) ? all[id] : undefined)

/** Null when the package has no such rule, agent or workflow. */
export function testedOf(pkg: AgentPackage, { kind, id }: PastReading['tests']): Tested | null {
  if (kind === 'workflow') {
    const workflow = own(pkg.workflows, id)
    if (!workflow) return null
    const results = new Set<string>()
    walkSteps(workflow, (step) => void (step.kind === 'end' && results.add(step.result)))
    return { title: workflow.title, input: workflow.input, decision: { type: 'object', properties: { result: { type: 'string', enum: [...results] } } } }
  }
  const one = own<{ title: string; input?: ObjectData; output: ObjectData }>(kind === 'rule' ? pkg.rules : pkg.agents, id)
  return one ? { title: one.title, input: one.input ?? NOTHING, decision: one.output } : null
}

export interface FieldPlace {
  /** `amount`, and for a field of an object `customer.country`. */
  id: string
  title: string
  /** The type, or the format of a text: `decimal`, `date`. */
  type: string
  required: boolean
  /** The only values that are possible, when these are given. */
  values: string[]
  /** Of an amount of money, when the shape says it. */
  currency?: string
}

/** The fields of a shape in their order, those of an object in it by their places. A list is one field. */
export function fieldPlaces({ properties, required = [] }: ObjectData, around: Pick<FieldPlace, 'id' | 'title' | 'required'> | null = null): FieldPlace[] {
  return Object.entries(properties).flatMap(([name, one]) => {
    const title = one.title ?? name
    const at = around ? { id: `${around.id}.${name}`, title: `${around.title}: ${title}`, required: around.required && required.includes(name) } : { id: name, title, required: required.includes(name) }
    if (one.type === 'object' && Object.keys(one.properties).length > 0) return fieldPlaces(one, at)
    return [{ ...at, type: one.type === 'string' ? (one.format ?? one.type) : one.type, values: one.type === 'string' ? (one.enum ?? []) : [], ...(one.type === 'string' && one.currency !== undefined && { currency: one.currency }) }]
  })
}

/** The rules that take part in the decision. */
export function rulesOf(pkg: AgentPackage, { kind, id }: PastReading['tests']): string[] {
  if (kind === 'rule') return [id]
  const agents = new Set<string>()
  const rules = new Set<string>()
  if (kind === 'agent') agents.add(id)
  const workflow = kind === 'workflow' ? own(pkg.workflows, id) : undefined
  if (workflow) {
    walkSteps(workflow, (step) => {
      if (step.kind === 'rule') rules.add(step.rule)
      const agent = agentOfStep(step)
      if (agent !== null) agents.add(agent)
    })
  }
  // what its helpers ask, belongs to its answer too
  for (const agent of [...agents]) for (const helper of agentsOfTeam(pkg.agents, agent)) agents.add(helper)
  for (const agent of agents) for (const tool of own(pkg.agents, agent)?.tools ?? []) if (tool.startsWith('rule:')) rules.add(tool.slice('rule:'.length))
  return [...rules]
}

/** The schema at a place, or null when there is none. */
export function schemaAt(schema: DataSchema, path: readonly string[]): DataSchema | null {
  let at: DataSchema | undefined = schema
  for (const name of path) at = at?.type === 'object' ? own(at.properties, name) : at?.type === 'array' && /^\d{1,3}$/.test(name) ? at.items : undefined
  return at ?? null
}

export interface ReadingProblem {
  /** `input.amount`. */
  field: string
  message: string
}

/** What does not go together in a reading, a file and a package. */
export function checkReading(pkg: AgentPackage, file: Pick<PastFile, 'columns'>, reading: PastReading): ReadingProblem[] {
  const tested = testedOf(pkg, reading.tests)
  if (!tested) return [{ field: 'tests', message: `The package has no ${reading.tests.kind} "${reading.tests.id}".` }]
  const problems: ReadingProblem[] = []
  const columns = new Set(file.columns)
  const known = (field: string, name: string) => {
    if (!columns.has(name)) problems.push({ field, message: `The file has no column "${name}".` })
  }
  for (const [part, shape] of [['input', tested.input], ['decision', tested.decision], ['start', null]] as const) {
    const fields = Object.entries(reading[part] ?? {})
    for (const [at, from] of fields) {
      if ('column' in from) known(`${part}.${at}`, from.column)
      if (shape && !schemaAt(shape, at.split('.'))) problems.push({ field: `${part}.${at}`, message: `There is no field "${at}" in the ${part === 'input' ? 'input' : 'output'} of "${reading.tests.id}".` })
      const within = fields.find(([other]) => other !== at && at.startsWith(`${other}.`))
      if (within) problems.push({ field: `${part}.${at}`, message: `"${within[0]}" holds this place already.` })
    }
  }
  for (const name of tested.input.required ?? []) {
    if (!Object.keys(reading.input).some((at) => at === name || at.startsWith(`${name}.`))) problems.push({ field: `input.${name}`, message: `Say where "${name}" comes from: it is needed.` })
  }
  if (Object.keys(reading.decision).length === 0) problems.push({ field: 'decision', message: 'Say in which column the decision stands.' })
  if (reading.start && reading.tests.kind === 'rule') problems.push({ field: 'start', message: 'A rule asks no business system.' })
  if (reading.day !== undefined) known('day', reading.day)
  for (const name of Object.keys(reading.personal)) known('personal', name)
  return problems
}

const plain = (name: string): string => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** A first proposal for a person: the columns whose names are those of the fields. */
export function proposeReading(pkg: AgentPackage, file: Pick<PastFile, 'columns'>, tests: PastReading['tests']): Pick<PastReading, 'input' | 'decision' | 'day' | 'personal'> {
  const tested = testedOf(pkg, tests)
  const byName = new Map(file.columns.map((name) => [plain(name.split('.').at(-1)!), name]))
  const fieldsOf = (shape: ObjectData | undefined) =>
    Object.fromEntries((shape ? fieldPlaces(shape) : []).flatMap(({ id, title }) => {
      const found = file.columns.find((name) => name === id) ?? byName.get(plain(id)) ?? byName.get(plain(title))
      return found === undefined ? [] : [[id, { column: found }]]
    }))
  const day = file.columns.find((name) => /^(?:date|day|decided ?(?:at|on)|datum|tag|entschieden ?am|fecha|data)$/i.test(name.trim()))
  const personal = file.columns.flatMap((name) => {
    const kind = PERSONAL_WORDS.find(([, words]) => words.test(name))?.[0]
    return kind ? [[name, kind] as const] : []
  })
  return { input: fieldsOf(tested?.input), decision: fieldsOf(tested?.decision), ...(day !== undefined && { day }), personal: Object.fromEntries(personal) }
}

/** What the head of a column says about it. The words of six languages. */
const PERSONAL_WORDS: ReadonlyArray<readonly [(typeof PERSONAL_COLUMNS)[number], RegExp]> = [
  ['email', /e-?mail|correo/i],
  ['phone', /phone|telefon|tel\b|mobile|handy|téléphone|teléfono|móvil/i],
  ['address', /address|adresse|street|straße|strasse|anschrift|rue\b|calle|dirección|indirizzo/i],
  ['name', /(?:^|[^\p{L}])(?:name|surname|customer|kunde|kundin|person|nachname|vorname|nom|prénom|nombre|apellidos?|cliente|nome|cognome|clerk|bearbeiter(?:in)?|approver|decided by)$|(?:customer|first|last|full|kunden?|nach|vor) ?name/iu],
]
