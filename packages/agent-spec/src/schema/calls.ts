/**
 * How a read or an action reaches a business system. Which form fits is decided by the kind of the connection:
 *
 * | Connection | Read | Action |
 * | --- | --- | --- |
 * | `http` | method and path | method and path |
 * | `mcp` | tool and its digest, the address of a text, or a prompt and its digest | tool and its digest |
 * | `a2a` | a skill of the other agent and its digest, with what it is told | the same |
 * | `sql` | table and columns, a query that a person wrote, or the tables about which an agent may ask questions | not possible |
 * | `servicenow` | table and columns, or the files of a record | record to make or change, or a file that is put beside one or taken away |
 * | `sharepoint` | search, or the files of a folder | a file that is put or taken away, or a folder that is made |
 * | `sftp` | the files of a folder | the same |
 * | `git` | pull requests, a branch, comments, checks, an issue | a push of a branch, a pull request, an answer in one |
 * | `worker` | function | function |
 * | `documents` | search, or the facts about a thing | not possible |
 * | `tables` | the tables about which an agent may ask questions | not possible |
 * | `knowledge` | search | not possible |
 * | `web` | search, a question that is answered with sources, the address of one page, or an address with the steps of a browser | not possible |
 * | `app` | an action of the ready connection that changes nothing | one that changes something |
 *
 * No address and no secret stands here: they are in the settings of the area.
 */
import { z } from 'zod'
import { addressProblem, MAX_ADDRESS } from '../mcp/resource.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { PERSON_PARAMETER, readQuery } from './query.ts'
import { FieldNameSchema, IdSchema, text } from './text.ts'
import { DurationSchema, ExpressionSchema, JsonSchema, Sha256Schema, TemplateSchema } from './values.ts'
import { ColumnNameSchema, FetchFileCallSchema, FilesReadCallSchema, MakeFolderCallSchema, PutFileCallSchema, RemoveFileCallSchema } from './file-calls.ts'
import { GitActionCallSchema, GitReadCallSchema } from './git-calls.ts'
import { checkSentFiles, SentAsSchema } from './sent-files.ts'
import { AskWebReadCallSchema, BrowseReadCallSchema, PageReadCallSchema, WEB_FINDS, WEB_SEARCH_FIELDS } from './web.ts'
import { ActionAnswerSchema, checkForms, ReadAnswerSchema, SoapSchema, XmlSchema } from './xml.ts'

const name = text({ max: PACKAGE_LIMITS.value, lines: 'one' })
const HEADER_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/
/** Headers that say who calls or where to: they belong to the connection. */
const OWN_HEADERS = /^(authorization|proxy-authorization|cookie|host|content-length|transfer-encoding|connection)$/i

export const HeaderNameSchema = z
  .string()
  .superRefine((value, ctx) => {
    if (!HEADER_PATTERN.test(value)) ctx.addIssue({ code: 'custom', message: 'This is not the name of a header. For example "Idempotency-Key".' })
    else if (OWN_HEADERS.test(value)) ctx.addIssue({ code: 'custom', message: `The header "${value}" is set by the connection, not by the package.` })
  })
  .meta({ pattern: '^[!-~]{1,100}$' })

/** What stands in braces in a path. `of`: what is said of the file whose number is in the field, as in `{letter.name}`. */
export interface PathPlace {
  field: string
  of: string | null
}

export const pathPlaces = (path: string): PathPlace[] => [...path.matchAll(/\{([^{}]*)\}/g)].map((match) => placeInPath(match[1]!))
export function placeInPath(name: string): PathPlace {
  const point = name.indexOf('.')
  return point < 0 ? { field: name, of: null } : { field: name.slice(0, point), of: name.slice(point + 1) }
}

/** The fields of the input that a path names: `/invoices/{invoiceId}` gives `invoiceId`, and `/files/{letter.name}` gives `letter`. */
export const pathFields = (path: string): string[] => pathPlaces(path).map(({ field }) => field)

/** What a path can say of a file. All of it as a text has no place in an address. */
export const FILE_IN_PATH = ['name', 'type', 'size', 'sha256'] as const

export const PathSchema = z
  .string()
  .superRefine((value, ctx) => {
    const problem = pathProblem(value)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })
  .meta({ pattern: '^/', maxLength: PACKAGE_LIMITS.value })
  .describe('The path behind the address of the connection. A field of the input stands in braces: "/invoices/{invoiceId}".')

function pathProblem(value: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')) return 'Write only the path, such as "/refunds". The address of the system is in the settings of the area.'
  if (!value.startsWith('/')) return `A path begins with "/". For example "/${/^[\w-]+$/.test(value) ? value : 'refunds'}".`
  if (value.length > PACKAGE_LIMITS.value) return `A path has at most ${PACKAGE_LIMITS.value} characters.`
  if (value.includes('${')) return 'A path takes a field of the input in braces, without a dollar sign: "/invoices/{invoiceId}".'
  if (/[?#]/.test(value)) return 'Leave out "?" and "#". Write what comes after them into "query".'
  if (!/^[!-~]+$/.test(value) || value.includes('\\')) return 'A path has no spaces, no backslash and only plain letters. Write other characters with percent signs.'
  if (value.split('/').some((part) => part === '..' || part === '.' || /^(%2e|\.){1,2}$/i.test(part))) return 'A path cannot hold "." or ".." as a part.'
  const rest = value.replace(/\{([^{}]*)\}/g, (_, name: string) => {
    const { field, of } = placeInPath(name)
    return FieldNameSchema.safeParse(field).success && (of === null || (FILE_IN_PATH as readonly string[]).includes(of)) ? '' : '{'
  })
  if (/[{}]/.test(rest)) return 'Between braces stands the name of one field of the input: "/invoices/{invoiceId}". Of a file it can be "{letter.name}", "{letter.type}", "{letter.size}" or "{letter.sha256}".'
  return null
}

const query = z
  .record(name, TemplateSchema)
  .describe('What stands behind "?" in the address. For a read without this field, each input that is not in the path stands there.')
  .optional()
const headers = z
  .record(HeaderNameSchema, text({ max: PACKAGE_LIMITS.value, lines: 'one' }).refine((value) => !value.includes('${'), { error: 'A header has a fixed value. What comes from an input or a model cannot stand here.' }))
  .describe('Headers with a fixed value.')
  .optional()
const body = JsonSchema.describe('What is sent. Without this field, each input that is not in the path is sent as a JSON object.').optional()
const is_error = ExpressionSchema.describe('True when an answer with a good code is an error all the same: "${output.error} != \'\'".').optional()

const as = SentAsSchema.optional()

const sent = { query, headers, as, body, xml: XmlSchema.optional(), soap: SoapSchema.optional() }

export const HttpReadCallSchema = z
  .strictObject({ method: z.enum(['GET', 'HEAD', 'POST']).describe('POST only for a search that changes nothing.'), path: PathSchema, ...sent, answer: ReadAnswerSchema.optional(), is_error })
  .superRefine(checkForms)
  .superRefine(checkSentFiles)
export const HttpActionCallSchema = z
  .strictObject({ method: z.enum(['POST', 'PUT', 'PATCH', 'DELETE']).describe('The method of the request.'), path: PathSchema, ...sent, answer: ActionAnswerSchema.optional(), is_error })
  .superRefine(checkForms)
  .superRefine(checkSentFiles)

export const ToolCallSchema = z.strictObject({
  tool: name.describe('The name of one tool of the MCP server.'),
  digest: Sha256Schema.describe('The digest of the name, the description and both schemas of the tool. When the server changes one of them, the tool is refused.'),
})

/** A text of an MCP server, by its address. What stands in it can change each day, as in every system that is read. */
export const ResourceReadCallSchema = z.strictObject({
  resource: z
    .string()
    .superRefine((value, ctx) => {
      const problem = addressProblem(value)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
    })
    .meta({ pattern: '^[A-Za-z][A-Za-z0-9+.-]*:', maxLength: MAX_ADDRESS })
    .describe('The address of one text of the MCP server. A field of the input stands in braces: "invoices://{invoiceId}".'),
})

/** A prompt of an MCP server. It can tell an agent what to do, so it is pinned as a tool is. */
export const PromptReadCallSchema = z.strictObject({
  prompt: name.describe('The name of one prompt of the MCP server.'),
  digest: Sha256Schema.describe('The digest of the prompt: its description, its values and its text with a sign in place of each value that comes later. When the server changes one of them, the prompt is refused.'),
  values: z.record(name, TemplateSchema).describe('For each value of the prompt a fixed text, which the server gets, or a field of the input: "${input.customer}". The server never sees a field of the input. Without "values", each field of the input is the value of the same name.').optional(),
})

/** Who answers when an agent of another platform asks something back before it has finished. */
export const ASKED_BACK = ['agent', 'person', 'nobody'] as const
export type AskedBackBy = (typeof ASKED_BACK)[number]

const askedSkill = {
  skill: name.describe('The id of one skill on the card of the other agent.'),
  digest: Sha256Schema.describe('The digest of what the card says about the agent and about this skill. When one of them changes, the skill is refused until somebody has looked.'),
  message: TemplateSchema.describe('What the other agent is told: "Where is shipment ${input.shipment}?".').optional(),
  data: z.record(name, JsonSchema).describe('Values that go along with the text, for an agent that takes data: { shipment: "${input.shipment}" }.').optional(),
}
const isTold = (value: { message?: unknown; data?: unknown }, ctx: z.RefinementCtx): void => {
  if (value.message === undefined && value.data === undefined) ctx.addIssue({ code: 'custom', message: 'Say what the other agent is told: "message", or "data" for an agent that takes data.', path: ['message'] })
}

/** A skill of an agent of another platform (docs/agents/other-agents.md). Its protocol has no field for the skill, so what is wanted stands in the text or in the data. */
export const SkillReadCallSchema = z
  .strictObject({
    ...askedSkill,
    asks_back: z
      .enum(ASKED_BACK)
      .describe('Who answers when the other agent asks something back. "agent", when nothing is written: the agent that has asked it. In a step of a workflow, where no agent asks, a person does. "person": always a person. "nobody": the task is given up.')
      .optional(),
  })
  .superRefine(isTold)
/** What changes something was approved as it is. So no agent adds words of its own to it. */
export const SkillActionCallSchema = z
  .strictObject({
    ...askedSkill,
    asks_back: z
      .enum(['person', 'nobody'])
      .describe('Who answers when the other agent asks something back. "person", when nothing is written. "nobody": the task is given up. No agent of the package answers for an action, because nobody would have approved its words.')
      .optional(),
  })
  .superRefine(isTold)

export const FunctionCallSchema = z.strictObject({
  function: name.describe('The name of the function in the action worker.'),
  version: name.describe('The version of the function, in quotes.'),
})

export const CONDITION_KINDS = ['equals', 'not_equals', 'less', 'at_most', 'more', 'at_least', 'one_of', 'begins_with', 'is_empty', 'is_not_empty'] as const
export type ConditionKind = (typeof CONDITION_KINDS)[number]
const columnName = ColumnNameSchema

const where = z
  .array(
    z
      .strictObject({
        column: columnName.describe('The column that is looked at.'),
        is: z.enum(CONDITION_KINDS).describe('How it is compared.'),
        value: JsonSchema.describe('A fixed value, or a field of the input: "${input.invoiceId}".').optional(),
      })
      .superRefine((value, ctx) => {
        const without = value.is === 'is_empty' || value.is === 'is_not_empty'
        if (without && value.value !== undefined) ctx.addIssue({ code: 'custom', message: `"${value.is}" compares with nothing. Take "value" out.`, path: ['value'] })
        if (!without && value.value === undefined) ctx.addIssue({ code: 'custom', message: `Say what the column is compared with: "value".`, path: ['value'] })
      }),
  )
  .max(PACKAGE_LIMITS.conditions)
  .describe('Only the rows for which all of these are true.')
  .optional()
const behind = DurationSchema.describe('The database is a copy, and what stands in it can be this old: "10m". Every answer says so.').optional()
const row_rules = z.literal('row_rules')
const forPerson = 'For a connection of the kind "sql" with the rights of the person: what gives them only their own rows. The database knows a person by the email address with which they sign in. "row_rules": the database has rules about rows, and the connection tells it the person.'

export const TableReadCallSchema = z.strictObject({
  table: columnName.describe('The table or view, with its schema if there is one: "finance.invoices".'),
  columns: z
    .record(FieldNameSchema, columnName)
    .refine((value) => Object.keys(value).length > 0, { error: 'Name at least one column.' })
    .describe('For each field of the output, the column it comes from.'),
  where,
  person: z
    .union([row_rules, z.strictObject({ column: columnName.describe('The column that holds the person.') })], { error: 'Write "row_rules", or { column: "..." } with the column that holds the person.' })
    .describe(`${forPerson} { column: OWNER }: only rows whose column holds the person.`)
    .optional(),
  order: z.array(z.strictObject({ column: columnName.describe('The column that is sorted by.'), direction: z.enum(['up', 'down']).describe('"up": the smallest first. "down": the largest first.') })).max(PACKAGE_LIMITS.conditions).describe('How the rows are sorted.').optional(),
  limit: z.int().min(1).max(PACKAGE_LIMITS.readRows).describe('The most rows.'),
  whole_table: z
    .literal(true)
    .describe('Yes, this read may go through a whole table. Only DynamoDB asks for it, where a read without the key of the table or of an index does so: it is slow there, and each part that is read is paid for. The connection has a limit for it.')
    .optional(),
  behind,
})

export const QueryReadCallSchema = z
  .strictObject({
    query: text({ max: PACKAGE_LIMITS.instructions }).describe('A query that a person wrote and approved. A parameter is a colon and a field of the input: ":invoiceId". Each column has the name of a field of the output.'),
    person: z
      .enum(['row_rules', 'in_query'])
      .describe(`${forPerson} "in_query": the query itself compares with the parameter ":${PERSON_PARAMETER}", which the Runtime fills in.`)
      .optional(),
    limit: z.int().min(1).max(PACKAGE_LIMITS.readRows).describe('The most rows.'),
    behind,
  })
  .superRefine((value, ctx) => {
    const { parameters, problems } = readQuery(value.query)
    for (const { message, from } of problems) ctx.addIssue({ code: 'custom', message: `Line ${value.query.slice(0, from).split('\n').length}: ${message}`, path: ['query'] })
    const isUsed = parameters.has(PERSON_PARAMETER)
    if (value.person === 'in_query' && !isUsed) ctx.addIssue({ code: 'custom', message: `The query does not compare with ":${PERSON_PARAMETER}", so it would give the rows of everybody.`, path: ['query'] })
    if (value.person !== 'in_query' && isUsed) ctx.addIssue({ code: 'custom', message: `":${PERSON_PARAMETER}" is the person in whose name it is read. Write "person: in_query" beside the query.`, path: ['person'] })
  })

const eachOnce = (ids: readonly string[], ctx: Pick<z.core.$RefinementCtx<unknown>, 'addIssue'>): void => ids.forEach((id, index) => { if (ids.indexOf(id) !== index) ctx.addIssue({ code: 'custom', message: `"${id}" stands here twice.`, path: [index] }) })

/** Tables of the business map about which an agent asks a question. A model writes the query, and a program holds it against the map (docs/agents/questions.md). */
export const QuestionReadCallSchema = z.strictObject({
  question: z
    .array(IdSchema)
    .max(PACKAGE_LIMITS.askedTables)
    .superRefine(eachOnce)
    .describe('The business objects that a question can be about. Each of them says in "questions" which rows a role sees. The numbers and links between them come along by themselves. [] only beside "given_tables" or "things".'),
  across: z
    .array(IdSchema)
    .min(1)
    .max(PACKAGE_LIMITS.askedSources)
    .superRefine(eachOnce)
    .describe('The other connections that one question may ask beside "connection", by their names in connections.yaml. Each of them gets its own part of the question, and the answers are put together where the agent runs. Without it a question goes to one database.')
    .optional(),
  things: z
    .array(IdSchema)
    .min(1)
    .max(PACKAGE_LIMITS.askedThings)
    .superRefine(eachOnce)
    .describe('The things that a question can be about, such as [customer], with the numbers over them. Of each one the parts come along that lie in the connections of this read. What lies in another source is not asked.')
    .optional(),
  given_tables: z
    .literal(true)
    .describe('The tables of the CSV, Excel and JSON files that somebody adds to the conversation, or gives with a run, can be asked too, by the person who has added them and nobody else. Only for a connection of the kind "tables".')
    .optional(),
  person: row_rules.describe('The database has rules about rows of its own, and they hold beside those of the business map. Only for a connection with the rights of the person.').optional(),
  limit: z.int().min(1).max(PACKAGE_LIMITS.readRows).describe('The most lines of an answer.'),
  behind,
}).superRefine((value, ctx) => {
  if (value.question.length === 0 && value.given_tables !== true && value.things === undefined) ctx.addIssue({ code: 'custom', message: 'Name at least one business object that a question can be about.', path: ['question'] })
  if (value.things !== undefined && value.across === undefined && value.given_tables) ctx.addIssue({ code: 'custom', message: 'The files that somebody adds are no part of a thing. Write a read of its own for them, and take "given_tables" out.', path: ['given_tables'] })
  if (value.across !== undefined && value.given_tables) ctx.addIssue({ code: 'custom', message: 'The files that somebody adds lie in no other source. Write a read of its own for them, and take "given_tables" out.', path: ['given_tables'] })
})

/** How the question is compared with the documents of the package (docs/agents/search.md). */
export const SEARCH_WAYS = ['words', 'meaning', 'both'] as const
export type SearchWay = (typeof SEARCH_WAYS)[number]

const CASE_PATH = /^[A-Za-z_][\w-]*(\.[A-Za-z_][\w-]*){0,4}$/
const FEWER: ReadonlySet<ConditionKind> = new Set(['is_empty', 'is_not_empty'])
const IN_ORDER: ReadonlySet<ConditionKind> = new Set(['less', 'at_most', 'more', 'at_least'])
/** Which documents of a knowledge base are searched at all, by what is known about each beside its text. */
export const DocumentConditionSchema = z
  .strictObject({
    field: text({ max: 60, lines: 'one' }).describe('A field of the documents, such as "country". A Markdown file names it in its head, or a person sets it. Small and capital letters are the same.'),
    is: z.enum(CONDITION_KINDS).describe('How it is compared. "less", "at_most", "more" and "at_least" compare numbers, and days such as 2027-01-31.'),
    value: z.union([z.string().max(200), z.number(), z.boolean(), z.array(z.union([z.string().max(200), z.number(), z.boolean()])).min(1).max(50)], { error: 'A field is compared with a text, a number, true or false, or with a list of them.' }).describe('A fixed value, or a list of which one is enough.').optional(),
    case: z.string().max(200).regex(CASE_PATH, { error: 'Write the name of a field of the case, such as "country" or "customer.country".' }).describe('A field of the case in place of a fixed value: of the input of the step, as the workflow gives it. No model can say it or change it. When the case has nothing in it, nothing is searched.').optional(),
    today: z.literal(true).describe('The day on which it is searched, in the time zone of the area, in place of a fixed value: "valid_from", at_most, today.').optional(),
    or_empty: z.literal(true).describe('A document that does not have the field fits, too. Without this, it does not.').optional(),
  })
  .superRefine((value, ctx) => {
    const given = (['value', 'case', 'today'] as const).filter((name) => value[name] !== undefined)
    if (FEWER.has(value.is)) {
      if (given.length > 0) ctx.addIssue({ code: 'custom', message: `"${value.is}" compares with nothing. Take "${given[0]}" out.`, path: [given[0]!] })
      if (value.or_empty) ctx.addIssue({ code: 'custom', message: `"${value.is}" says already what a document without the field is. Take "or_empty" out.`, path: ['or_empty'] })
      return
    }
    if (given.length === 0) ctx.addIssue({ code: 'custom', message: 'Say what the field is compared with: "value", "case" or "today".', path: ['value'] })
    if (given.length > 1) ctx.addIssue({ code: 'custom', message: `The field is compared with one thing. Take "${given[1]}" out.`, path: [given[1]!] })
    if (value.today && (value.is === 'one_of' || value.is === 'begins_with')) ctx.addIssue({ code: 'custom', message: 'A day is compared with "at_most", "at_least", "less", "more", "equals" or "not_equals".', path: ['is'] })
    if (IN_ORDER.has(value.is) && value.value !== undefined && !isInOrder(value.value)) ctx.addIssue({ code: 'custom', message: 'What is smaller or larger is a number, or a day in quotes such as "2027-01-31".', path: ['value'] })
  })
export type DocumentCondition = z.infer<typeof DocumentConditionSchema>
const isInOrder = (value: unknown): boolean => typeof value === 'number' || (typeof value === 'string' && /^\s*(-?\d{1,30}(\.\d{1,30})?|\d{4}-\d{2}-\d{2}([T ].*)?)\s*$/i.test(value))

/** How much the age of a document counts in one search of a knowledge base (docs/agents/knowledge-bases.md). */
export const SearchAgeSchema = z
  .strictObject({
    counts: z.enum(['not_at_all', 'a_little', 'much'], { error: 'Write "not_at_all", "a_little" or "much".' }).describe('"a_little": of two parts that fit alike, the one of the newer document comes first; what is new counts up to a tenth more. "much": after two years a document counts half as much, but never less than 0.3. "not_at_all": also when the settings of the knowledge base say something else.').optional(),
    half_after_days: z.int().min(1).max(36_500).describe('In place of "counts": after so many days, a document counts half as much.').optional(),
    never_below: z.number().min(0.05).max(0.95).describe('Only beside "half_after_days": however old a document is, it counts at least so much. 0.3 when nothing is written.').optional(),
    day: z.enum(['changed', 'made'], { error: 'Write "changed" or "made". A day that stands in a field of the documents is named with "field".' }).describe('Which day counts: when the document was changed, or when it was made. Without this and without "field", what the settings of the knowledge base say, and else "changed".').optional(),
    field: text({ max: 60, lines: 'one' }).describe('In place of "day": a field of the documents that holds a day, such as "valid from". Before that day has come, a document counts as an old one.').optional(),
  })
  .superRefine((value, ctx) => {
    if (value.counts === undefined && value.half_after_days === undefined) ctx.addIssue({ code: 'custom', message: 'Say how much the age counts: "counts" or "half_after_days".', path: ['counts'] })
    if (value.counts !== undefined && value.half_after_days !== undefined) ctx.addIssue({ code: 'custom', message: 'The age counts in one way. Take "counts" or "half_after_days" out.', path: ['half_after_days'] })
    if (value.never_below !== undefined && value.half_after_days === undefined) ctx.addIssue({ code: 'custom', message: '"never_below" stands beside "half_after_days". Take it out.', path: ['never_below'] })
    if (value.day !== undefined && value.field !== undefined) ctx.addIssue({ code: 'custom', message: 'One day counts. Take "day" or "field" out.', path: ['field'] })
    for (const name of ['day', 'field'] as const) if (value.counts === 'not_at_all' && value[name] !== undefined) ctx.addIssue({ code: 'custom', message: `When the age does not count, no day does. Take "${name}" out.`, path: [name] })
  })
export type SearchAge = z.infer<typeof SearchAgeSchema>

const isDay = (text: string): boolean => z.iso.date().safeParse(text.trim()).success

export const SearchReadCallSchema = z.strictObject({
  search: TemplateSchema.describe('What is searched: "${input.question}".'),
  by: z
    .enum(SEARCH_WAYS)
    .describe('What of the question is compared with the documents of the package or of the knowledge base. "words", when nothing is written: the words. "meaning": what it says, also in other words and in another language. "both": what stands high in one of the two comes first. Left out for a knowledge base with settings of its own, these say it.')
    .optional(),
  where: z.array(DocumentConditionSchema).min(1).max(PACKAGE_LIMITS.conditions).describe('Only for a connection of the kind "knowledge": only the documents for which all of these are true. The model hears that others are left out, and cannot ask for them.').optional(),
  age: SearchAgeSchema.describe('Only for a connection of the kind "knowledge": how much newer documents count more in this search. Left out, the settings of the knowledge base say it.').optional(),
  holds_on: TemplateSchema.describe('Only for documents, and not for the web: the day on which they have to hold, such as the day of the order: "${input.day}". Documents that say that they do not hold on that day are left out, and for a decision what its owner has approved for that day counts. Empty, or left out by whoever asks: every document is found, and for a decision what holds today.').optional(),
  limit: z.int().min(1).max(100).describe('The most parts of documents. It can be left out for a connection of the kind "knowledge": then the settings of the knowledge base say it.').optional(),
  things: z
    .array(IdSchema)
    .min(1)
    .max(PACKAGE_LIMITS.askedThings)
    .superRefine(eachOnce)
    .describe('Only for a connection of the kind "knowledge": the things of the business map whose numbers and names the base has found in its documents, such as [customer]. The answer says about which of them a document is, when whoever asks may see them in their own system too.')
    .optional(),
  across: z
    .array(IdSchema)
    .min(1)
    .max(PACKAGE_LIMITS.askedSources)
    .superRefine(eachOnce)
    .describe('Only beside "things": the connections in which their leading parts lie. Each of them is asked whether a record is there, and whether this person may see it.')
    .optional(),
  about: TemplateSchema.describe('Only beside "things": the number or the name of one of them: "${input.customer}". Then only its documents are searched. Empty, or left out by whoever asks: all of them.').optional(),
  finds: z.enum(WEB_FINDS).describe('Only for the web: what is looked for. "pages", when nothing is written. Not every search finds "news", "pictures" and "videos".').optional(),
  ...WEB_SEARCH_FIELDS,
}).superRefine(({ things, across, about, holds_on }, ctx) => {
  if (things !== undefined && across === undefined) ctx.addIssue({ code: 'custom', message: 'Name in "across" the connection in which the leading part of each of these things lies. It says whether a record is there, and who may see it.', path: ['things'] })
  // a fixed one is a mistake mostly, and never one in words
  if (holds_on !== undefined && !holds_on.includes('${') && !isDay(holds_on)) ctx.addIssue({ code: 'custom', message: 'Write a field of the input that holds the day, such as "${input.day}", or a day in quotes such as "2026-12-28".', path: ['holds_on'] })
  for (const [name, value] of Object.entries({ across, about })) if (value !== undefined && things === undefined) ctx.addIssue({ code: 'custom', message: `"${name}" stands only beside "things", the things of the business map that the documents are about.`, path: [name] })
})

/** What the approved facts of the documents of this package say about a thing, or how two things belong together. */
export const FactsReadCallSchema = z.strictObject({
  facts: TemplateSchema.describe('The name of a thing: "${input.thing}".'),
  to: TemplateSchema.describe('The name of another thing. Then the answer is the shortest way from one to the other.').optional(),
  steps: z.int().min(1).max(PACKAGE_LIMITS.factSteps).describe('How many links it goes from the thing: 1 gives only what is joined to it directly.'),
  limit: z.int().min(1).max(PACKAGE_LIMITS.factsOfRead).describe('The most facts.'),
})

/** What the approved facts of a knowledge base answer to a question: a path over the links between things, which is checked before it runs. */
export const AskFactsReadCallSchema = z.strictObject({
  ask_facts: TemplateSchema.describe('The question, in plain words: "${input.question}". It names a thing as the documents write it, and asks for others that belong to it over one or more links: "Which orders wait because of part P-20?"'),
  limit: z.int().min(1).max(PACKAGE_LIMITS.factsOfRead).describe('The most answers. Each comes with the facts that lead to it.'),
})

export const RecordActionCallSchema = z
  .strictObject({
    table: columnName.describe('The table of the record: "incident".'),
    change: z.enum(['create', 'update']).describe('A new record, or a change of one that is there.'),
    record: TemplateSchema.describe('For "update": the id of the record, "${input.id}".').optional(),
    values: z.record(columnName, JsonSchema).refine((value) => Object.keys(value).length > 0, { error: 'Name at least one column.' }).describe('The new value of each column.'),
  })
  .superRefine((value, ctx) => {
    if (value.change === 'update' && value.record === undefined) ctx.addIssue({ code: 'custom', message: 'Say which record is changed: "record".', path: ['record'] })
    if (value.change === 'create' && value.record !== undefined) ctx.addIssue({ code: 'custom', message: 'A new record has no id yet. Take "record" out.', path: ['record'] })
  })

/** Which version of something in the catalogue of ready connections. A number would lose what "1" and "1.0" are. */
export const AppVersionSchema = z.string({ error: 'Write the version in quotes: "1".' }).regex(/^[1-9][0-9]{0,3}$/, { error: 'A version is a whole number in quotes: "1".' })

/** What a ready connection does (`kind: app`). Its catalogue knows the request, the right that it needs, and what comes back. */
const appCall = {
  action: IdSchema.describe('What the ready connection does, by its id in the catalogue: "find-tasks".'),
  version: AppVersionSchema.describe('The version of it with which the package was tested, in quotes. A newer one can ask for something else.'),
  values: z
    .record(FieldNameSchema, JsonSchema)
    .describe('What it gets, where the input has no field of the same name: a fixed value, or "${input.orderId}". A field of the input that has the same name goes in by itself.')
    .optional(),
}
export const AppReadCallSchema = z.strictObject({
  ...appCall,
  limit: z.int().min(1).max(PACKAGE_LIMITS.readRows).describe('The most entries, for one that gives a list. Its pages are read until then.').optional(),
})
export const AppActionCallSchema = z.strictObject(appCall)

export const ReadCallSchema = z
  .union([HttpReadCallSchema, ToolCallSchema, ResourceReadCallSchema, PromptReadCallSchema, SkillReadCallSchema, TableReadCallSchema, QueryReadCallSchema, QuestionReadCallSchema, SearchReadCallSchema, FactsReadCallSchema, AskFactsReadCallSchema, AskWebReadCallSchema, PageReadCallSchema, BrowseReadCallSchema, FunctionCallSchema, AppReadCallSchema, FilesReadCallSchema, FetchFileCallSchema, GitReadCallSchema], {
    error: 'Say how the system is read: "method" and "path", "tool" and "digest", "resource", "prompt" and "digest", "skill" and "digest" of another agent, "table" with "columns", "query", "question", "search", "facts", "ask_facts", "ask_web", "page" or "browse" of the web, "function" and "version", "action" and "version" of a ready connection, "files_in" or "fetch" for files, or "git" for a repository.',
  })
  .meta({ id: 'ReadCall' })
export type ReadCall = z.infer<typeof ReadCallSchema>

export const ActionCallSchema = z
  .union([HttpActionCallSchema, ToolCallSchema, SkillActionCallSchema, RecordActionCallSchema, FunctionCallSchema, AppActionCallSchema, PutFileCallSchema, MakeFolderCallSchema, RemoveFileCallSchema, GitActionCallSchema], {
    error: 'Say how the system is called: "method" and "path", "tool" and "digest", "skill" and "digest" of another agent, "table" with "change" and "values", "function" and "version", "action" and "version" of a ready connection, "put" and "into", "make_folder" or "remove_file" for files, or "git" for a repository.',
  })
  .meta({ id: 'ActionCall' })
export type ActionCall = z.infer<typeof ActionCallSchema>

export type AppCall = z.infer<typeof AppReadCallSchema>
/** Whether a call goes to a ready connection. No other form has a field "action". */
export const isAppCall = <Call extends ReadCall | ActionCall>(call: Call): call is Extract<Call, { action: string }> => 'action' in call
