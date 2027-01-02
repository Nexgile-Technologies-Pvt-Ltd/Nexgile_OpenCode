/** `agents/<id>.yaml`: one agent, what it is told, what it may use and how much it may cost. */
import { z } from 'zod'
import { LANGUAGE_NAMES } from '../expr/languages.ts'
import { AgentLanguagesSchema } from './agent-languages.ts'
import { AnswerSourcesSchema } from './answer-sources.ts'
import { type DataSchema, DataSchemaSchema, type ObjectData, ObjectDataSchema } from './data.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { CallersSchema, type OfOther, type OfOwn, otherFields, otherProblem } from './others.ts'
import { PublicSchema } from './public-agents.ts'
import { SHEET_KINDS } from './sheet-kinds.ts'
import { DescriptionSchema, FieldNameSchema, IdSchema, OpenToSchema, TitleSchema, noneTwice, reference, text } from './text.ts'
import { didYouMean } from './unknown-field.ts'
import { DurationSchema, type Json, JsonSchema, MoneySchema, TemplateSchema, TimeZoneSchema } from './values.ts'
import { WorkbenchSchema } from './workbench.ts'
import { type AmountsAs, AmountsAsSchema, type JsonLayout, JsonLayoutSchema, KINDS_OF_AGENT, kindOfTemplate, KINDS_OF_WAY, type PageRules, PageRulesSchema, TemplateNameSchema, WRITTEN_KINDS, type WrittenKind } from './written-files.ts'

/** The kinds of tools an agent can be given: a read, an action or a rule of the business map. */
export const TOOL_KINDS = ['read', 'action', 'rule'] as const
export type ToolKind = (typeof TOOL_KINDS)[number]

export const ToolRefSchema = reference(TOOL_KINDS, 'read:get-invoice')
/** What an agent is told about without a tool for it: an object or a rule, as it stands in the approved map. */
export const KnowledgeRefSchema = reference(['object', 'rule'], 'object:invoice')

/** Reads `action:book-refund` as its kind and its id. Only for a text that ToolRefSchema took. */
export function toolOf(ref: string): { kind: ToolKind; id: string } {
  const colon = ref.indexOf(':')
  return { kind: ref.slice(0, colon) as ToolKind, id: ref.slice(colon + 1) }
}

const BudgetSchema = z.strictObject({
  money: MoneySchema.describe('What the calls of models may cost in one step.'),
  tokens: z.int().min(1).max(PACKAGE_LIMITS.tokens).describe('Tokens of one step, read and written.').optional(),
})

/** A prompt that a read of an MCP server names (docs/agents/mcp.md#prompts). */
const PromptsSchema = z
  .array(
    z.strictObject({
      read: IdSchema.describe('A read whose "call" names a "prompt".'),
      with: z.record(FieldNameSchema, TemplateSchema).describe('A text for each value of the prompt: "${input.customer}". The agent gets it as data beside its instructions, and the server never sees it.').optional(),
    }),
  )
  .min(1)
  .max(PACKAGE_LIMITS.promptsOfAgent)
  .superRefine((prompts, ctx) => {
    const seen = new Set<string>()
    prompts.forEach(({ read }, index) => {
      if (seen.has(read)) ctx.addIssue({ code: 'custom', message: `"${read}" stands here twice.`, path: [index, 'read'] })
      seen.add(read)
    })
  })

/** The reads of the prompts of an agent, as its file would name a tool. */
export const promptReadsOf = ({ prompts = [] }: Pick<Agent, 'prompts'>): string[] => prompts.map(({ read }) => `read:${read}`)

const HelperSchema = z
  .strictObject({
    agent: IdSchema.describe('Another agent of the package, or with "package" an agent of that one. What it is for stands in its own file: the title, the description and the input.'),
    package: otherFields.package,
    release: otherFields.release,
    expects: otherFields.expects,
    hands_over: z
      .array(IdSchema)
      .min(1)
      .max(PACKAGE_LIMITS.tools)
      .superRefine(noneTwice)
      .describe('The objects that this helper may change while it works, such as "invoice". In that time nobody else in the case may change them. Not for an agent of another package.')
      .optional(),
  })
  .superRefine((value, ctx) => {
    const problem = otherProblem(value)
    if (problem) ctx.addIssue({ code: 'custom', ...problem })
    else if (value.expects && !value.expects.output) ctx.addIssue({ code: 'custom', message: 'Say in "output" what the answer of this agent holds.', path: ['expects'] })
    else if (value.package !== undefined && value.hands_over) ctx.addIssue({ code: 'custom', message: `An agent of "${value.package}" changes things with the rights of its own package. Take "hands_over" out.`, path: ['hands_over'] })
  })
/** One that this agent can ask. */
export type Helper = { agent: string } & ((OfOwn & { hands_over?: string[] }) | (OfOther & { expects: { output: ObjectData }; hands_over?: undefined }))
/** Its name in the team. An agent of another package can have the name of one of this package. */
export const nameOfHelper = ({ agent, package: name }: Pick<Helper, 'agent' | 'package'>): string => (name === undefined ? agent : `${name}/${agent}`)

/** The helpers of an agent that belong to the same package. */
export const ownHelpersOf = ({ team }: { team?: { helpers: readonly Pick<Helper, 'agent' | 'package'>[] } | undefined }): string[] => (team?.helpers ?? []).flatMap((helper) => (helper.package === undefined ? [helper.agent] : []))

/** An agent, its helpers, and theirs: every agent of the same package that works for it, by its id, with itself first. One that is not there is left out. */
export function agentsOfTeam<One extends Parameters<typeof ownHelpersOf>[0]>(agents: Readonly<Record<string, One>>, id: string): string[] {
  const found = new Set<string>()
  const add = (one: string): void => {
    if (found.has(one) || !Object.hasOwn(agents, one)) return
    found.add(one)
    ownHelpersOf(agents[one]!).forEach(add)
  }
  add(id)
  return [...found]
}

/** Several agents on one piece of work: this one asks its helpers, and each of them answers it. A helper can have helpers too, at most `teamLevels` in all. */
export const TeamSchema = z.strictObject({
  helpers: (z.array(HelperSchema) as unknown as z.ZodArray<z.ZodType<Helper>>)
    .min(1)
    .max(PACKAGE_LIMITS.agents)
    .superRefine((helpers, ctx) => {
      const seen = new Set<string>()
      helpers.forEach((helper, index) => {
        const name = nameOfHelper(helper)
        if (seen.has(name)) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: [index, 'agent'] })
        seen.add(name)
      })
    })
    .describe('The agents that this one can ask.'),
  tools: z
    .array(ToolRefSchema)
    .max(PACKAGE_LIMITS.tools)
    .superRefine(noneTwice)
    .describe('What only its helpers use. A helper may never do more than the agent that asks it, so each tool of a helper stands here or in "tools".')
    .optional(),
  at_once: z.int().min(1).max(PACKAGE_LIMITS.atOnce).describe('How many helpers work side by side, those of its helpers too. 4 when nothing is written. Those that can change something work one after the other.').optional(),
})
export type Team = z.infer<typeof TeamSchema>

/** After the answer of the agent, a model looks through the case for what is worth keeping, and a program finds the sentence that says it. */
export const MemoryProposalsSchema = z.strictObject({
  kinds: z
    .array(text({ max: PACKAGE_LIMITS.memoryKind, lines: 'one' }))
    .min(1)
    .max(PACKAGE_LIMITS.memoryKinds)
    .superRefine(noneTwice)
    .describe('What is worth keeping, each kind in a few words: ["How the customer wants to be reached", "Where their goods go"]. Anything else is not proposed.'),
  ask: z.boolean().describe('Whether a person has to say yes before something is kept. Only "false" keeps it at once, and what contradicts the memory asks a person all the same.').optional(),
  model: IdSchema.describe('The role of the model that looks through the case, such as "small". Without it, the model of the agent does.').optional(),
})
export type MemoryProposals = z.infer<typeof MemoryProposalsSchema>

/** What an agent keeps from one case for the next one. The Runtime keeps it, and the model never says about whom it asks. */
export const MemorySchema = z.strictObject({
  about: FieldNameSchema.describe('The field of the input that says whom or what the memory is about, such as "customer_id". Each customer then has a memory of their own, and the model cannot ask for that of another one. Without it, all cases of the area share one memory.').optional(),
  what: text({ max: PACKAGE_LIMITS.description }).describe('What the agent keeps, and what it does not: "How the customer wants to get invoices. No amounts and no complaints."'),
  keep: DurationSchema.describe('For how long, such as "180d". The time begins again when it is written anew. After it, the entry is deleted with its history.'),
  propose: MemoryProposalsSchema.describe('After the answer, a model proposes at most three things out of the case that are worth keeping, each with the sentence that says it, and a person says yes or no. It is one more call of a model. Without it, only the agent itself keeps something.').optional(),
})
export type Memory = z.infer<typeof MemorySchema>

/** The agent writes small programs in Python, and a sealed box runs them (docs/agents/calculate.md). They have no network and change nothing. */
export const CalculateSchema = z.strictObject({
  seconds: z.int().min(1).max(PACKAGE_LIMITS.scriptSeconds).describe('The longest time of one program, such as 60. A program that needs longer is ended, and the agent hears why.'),
  memory_mb: z.int().min(PACKAGE_LIMITS.scriptLeastMemoryMb).max(PACKAGE_LIMITS.scriptMemoryMb).describe('The most memory of one program, in MB. When nothing is written, what the server of the boxes allows: 512 as a rule.').optional(),
})
export type Calculate = z.infer<typeof CalculateSchema>

/** A template that an agent fills. It writes the texts at the places that begin with "free", and a program everything else, from its input. */
const TemplateOfAgentSchema = z
  .strictObject({
    template: TemplateNameSchema.describe('A file in templates/: "claim.docx". The agent gets a tool for it, "fill-claim".'),
    name: TemplateSchema.describe('What the file is called, without its ending: "Letter to ${input.supplier}". When the agent writes it once more in the same case, that is the next version of it.'),
    with: z.record(FieldNameSchema, JsonSchema).describe('What a program fills the places with, out of the input of the agent and the run: { invoice: "${input.invoice}", day: "${run.startedAt}" }. The agent cannot change it. A place such as {{free letter}} that is not named here is what the agent writes.').optional(),
    as: z.enum(WRITTEN_KINDS).describe('"pdf" for a PDF of it. Without it, the file stays what the template is.').optional(),
    html: PageRulesSchema.describe('Of a page of HTML: what it may have beside its words.').optional(),
  })
  .superRefine((value, ctx) => {
    const kind = kindOfTemplate(value.template)
    const kinds: readonly WrittenKind[] = kind === null ? [] : KINDS_OF_WAY.template[kind]
    if (value.as !== undefined && kinds.length > 0 && !kinds.includes(value.as)) ctx.addIssue({ code: 'custom', message: `From the template "${value.template}" comes a file of the kind ${kinds.map((one) => `"${one}"`).join(' or ')}, and not "${value.as}".`, path: ['as'] })
    if (value.html !== undefined && kind !== null && kind !== 'html') ctx.addIssue({ code: 'custom', message: `"html" belongs to a template of HTML, and "${value.template}" is none.`, path: ['html'] })
  })
export interface TemplateOfAgent {
  template: string
  name: string
  with?: Record<string, Json>
  as?: WrittenKind
  html?: PageRules
}

/** A file for the next program (BLD-5). The agent says what stands in it, in the shape of the package, and hears each place that does not fit. */
export interface DataOfAgent {
  id: string
  name: string
  description?: string
  shape: DataSchema
  with?: Record<string, Json>
  as?: 'json' | 'jsonl'
  amounts?: AmountsAs
  layout?: JsonLayout
}
const DataOfAgentSchema: z.ZodType<DataOfAgent> = z
  .strictObject({
    id: IdSchema.refine((id) => id !== 'file', 'The tool "write-file" is there for files in its own words. Give this file another name.').describe('What the file is, such as "turnover". The agent gets a tool for it, "write-turnover".'),
    name: TemplateSchema.describe('What the file is called, without its ending: "Turnover ${input.month}". When the agent writes it once more in the same case, that is the next version of it.'),
    description: DescriptionSchema.describe('What the file is for. The agent reads it.').optional(),
    shape: DataSchemaSchema.describe('The shape that the next program expects. The agent hears each place that does not fit, and nothing is written until all of it does.'),
    with: z.record(FieldNameSchema, JsonSchema).describe('Fields of the shape that a program fills, out of the input of the agent and the run: { price: "${input.price}" }. The agent cannot change them.').optional(),
    as: z.enum(KINDS_OF_WAY.value).describe('"jsonl" for JSON with one entry of a list in each line. "json" when nothing is written.').optional(),
    amounts: AmountsAsSchema.optional(),
    layout: JsonLayoutSchema.optional(),
  })
  .superRefine(({ shape, with: given, as, layout }, ctx) => {
    if (as === 'jsonl' && shape.type !== 'array') ctx.addIssue({ code: 'custom', message: 'A file of the kind "jsonl" has one line for each entry of a list, so its shape is a list: "type: array".', path: ['shape', 'type'] })
    if (as === 'jsonl' && layout !== undefined) ctx.addIssue({ code: 'custom', message: 'Each entry stands in one line of a file of the kind "jsonl". Take "layout" out.', path: ['layout'] })
    for (const name of Object.keys(given ?? {})) if (shape.type !== 'object' || !Object.hasOwn(shape.properties, name)) ctx.addIssue({ code: 'custom', message: shape.type === 'object' ? `The shape has no field "${name}".${didYouMean(name, Object.keys(shape.properties))}` : 'Only a shape with fields, "type: object", has some that a program can fill.', path: ['with', name] })
  })

/** The agent writes files into the case (docs/agents/written-files.md#files-that-an-agent-writes). A program makes them, and they change nothing outside. */
export const WriteFilesSchema = z
  .strictObject({
    kinds: z
      .array(z.enum(KINDS_OF_AGENT, { error: ({ input }) => (input === 'json' || input === 'jsonl' ? 'JSON needs a shape. Write it under "data", with its "id", its "name" and its "shape".' : input === 'xml' ? 'XML needs a template. Name it under "templates".' : undefined) }))
      .min(1)
      .superRefine(noneTwice)
      .describe('The kinds of files that it writes in its own words, with the tool "write-file": a text as docx, pdf, pptx, md, txt or html, a table as xlsx or csv. "picture" adds the tool "make-picture", where the area has a model for the role "picture".')
      .optional(),
    templates: z
      .array(TemplateOfAgentSchema)
      .min(1)
      .max(PACKAGE_LIMITS.templatesOfAgent)
      .superRefine((templates, ctx) => {
        templates.forEach(({ template }, index) => {
          if (templates.findIndex((one) => one.template === template) < index) ctx.addIssue({ code: 'custom', message: `"${template}" stands here twice.`, path: [index, 'template'] })
        })
      })
      .describe('The templates that it fills, each with a tool of its own.')
      .optional(),
    data: z
      .array(DataOfAgentSchema)
      .min(1)
      .max(PACKAGE_LIMITS.templatesOfAgent)
      .superRefine((files, ctx) => {
        files.forEach(({ id }, index) => {
          if (files.findIndex((one) => one.id === id) < index) ctx.addIssue({ code: 'custom', message: `"${id}" stands here twice.`, path: [index, 'id'] })
        })
      })
      .describe('The files of JSON that it writes for a program, each with its shape and with a tool of its own.')
      .optional(),
    language: z.enum(LANGUAGE_NAMES as [string, ...string[]]).describe('How numbers and dates are written in these files: "de" for 1.234,50 and 28.12.2026. Without it, as in the data: 1234.50 and 2026-12-28.').optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kinds === undefined && value.templates === undefined && value.data === undefined) ctx.addIssue({ code: 'custom', message: 'Say what the agent writes: "kinds" for files in its own words, "templates" for files of the package that it fills, "data" for JSON in a shape, or several of them.' })
  })
export type WriteFiles = z.infer<typeof WriteFilesSchema>

/** What the model of a chat can be told of the person who writes. */
export const CHAT_KNOWS = ['name', 'email'] as const

/**
 * People talk with this agent. Each message of a person is one step of the agent, with the tools, the policies, the limits and the approvals
 * that it has in a workflow too. It answers in words there, so `output` counts only in a workflow, and nobody gives it an `input`.
 */
export const ChatSchema = z.strictObject({
  open_to: OpenToSchema.describe('Who may talk with it: [role:employee]. Each person sees their own conversations and no others.'),
  time_zone: TimeZoneSchema.describe('What "today" is in a conversation, such as "Europe/Berlin".'),
  keep: DurationSchema.describe('How long a conversation is kept after its last message: "30d". After it, it is deleted with everything that was said.'),
  max_turns: z.int().min(1).max(PACKAGE_LIMITS.chatTurns).describe('The most messages of the person in one conversation. After them, a new one begins.'),
  budget: z
    .strictObject({
      money: MoneySchema.describe('What the calls of models may cost in one conversation.'),
      tokens: z.int().min(1).max(PACKAGE_LIMITS.tokens).describe('Tokens of one conversation, read and written.').optional(),
    })
    .describe('What one conversation may cost, from its first message to its last. The budget of the agent holds for each answer beside it.'),
  history: z
    .strictObject({
      last: z.int().min(1).max(PACKAGE_LIMITS.chatHistory).describe('So many of the last messages of the person, with their answers, the model reads word for word. 8 when nothing is written.').optional(),
      older: z.enum(['summary', 'left_out']).describe('What becomes of the older ones. "summary": a model puts them into a summary, which the person can read and correct. "left_out": the agent hears nothing of them. A summary when nothing is written.').optional(),
      model: IdSchema.describe('The role of the model that writes the summary, such as "small". Without it, the model of the agent does.').optional(),
    })
    .describe('What the agent hears of what was said before in the conversation. Without it, the last 8 messages word for word and a summary of the older ones.')
    .optional(),
  knows: z
    .array(z.enum(CHAT_KNOWS))
    .min(1)
    .max(CHAT_KNOWS.length)
    .superRefine(noneTwice)
    .describe('What the model is told of the person who writes, out of the list of people of this Runtime: [name, email]. It stands beside their message, as data of the case. Without it, the model does not hear who writes. "from_person" in a field of an action works in both cases.')
    .optional(),
  examples: z
    .array(text({ max: PACKAGE_LIMITS.chatExample, lines: 'one' }))
    .min(1)
    .max(PACKAGE_LIMITS.chatExamples)
    .superRefine(noneTwice)
    .describe('Questions with which people can begin, such as "How do I send a chair back?". The page for employees offers them beside the name of the agent, and the person can change one before it is sent.')
    .optional(),
  sheets: z
    .array(z.enum(SHEET_KINDS))
    .min(1)
    .max(SHEET_KINDS.length)
    .superRefine(noneTwice)
    .describe('What it may put beside the chat, with versions: [chart, table, document]. A program takes the numbers from what was read. Without it, it answers in words.')
    .optional(),
  public: PublicSchema.describe('Only for an agent that is made for people without an account, on a website. Then "open_to" is [role:visitor], and nobody reaches it before an administrator of the area has opened it, with a reason.').optional(),
})
export type Chat = z.infer<typeof ChatSchema>

/** A question that changes nothing. Its answer says that the agent, its model and the key for it work, before a person finds out that they do not. */
export const SignOfLifeSchema = z.strictObject({
  question: text({ max: PACKAGE_LIMITS.signOfLife }).describe('A question that every version of the agent can answer in one sentence, such as "Which refunds do you take care of?". No names, no numbers of cases and nothing secret: it goes to the model each time.'),
})
export type SignOfLife = z.infer<typeof SignOfLifeSchema>

/** How a list stands in what a model reads: as JSON, in a short form with the names of the fields only once, or in the one of both that is better for it. */
export const LIST_FORMS = ['json', 'table', 'itself'] as const
export type ListForm = (typeof LIST_FORMS)[number]
/** Where lists stand in what a model reads and writes. */
export const LIST_PLACES = ['input', 'tools', 'knowledge', 'answer'] as const
export type ListPlace = (typeof LIST_PLACES)[number]

export const ListsSchema = z
  .strictObject({
    as: z.enum(LIST_FORMS).describe('"json": as JSON, with the names of the fields at every entry. "table": in a short form, with the names once and one line for each entry. "itself": the short form for lists of similar objects with more than ten entries, and JSON for all others.').optional(),
    input: z.enum(LIST_FORMS).describe('Only for what a step gives to the agent. Without it, "as" holds.').optional(),
    tools: z.enum(LIST_FORMS).describe('Only for what its tools and helpers answer. Without it, "as" holds.').optional(),
    knowledge: z.enum(LIST_FORMS).describe('Only for the objects and rules of the package that it is told about. Without it, "as" holds.').optional(),
    answer: z.enum(LIST_FORMS).describe('Only for its own answer. "table" asks the model for the short form, "itself" lets it choose, and "json" takes nothing but JSON. Either is read back and checked against "output". Without it, "as" holds, and the model may choose.').optional(),
  })
  .refine((lists) => Object.values(lists).some((form) => form !== undefined), { error: 'Say at least how lists stand everywhere: { as: itself }.' })
export type Lists = z.infer<typeof ListsSchema>
/** The form at one place. Without the field, everything is JSON, as before. */
export const listFormAt = (lists: Lists | undefined, place: ListPlace): ListForm => {
  if (!lists) return 'json'
  // nobody has asked for an answer in the short form, so the model may choose
  if (place === 'answer') return lists.answer ?? (lists.as === 'table' ? 'itself' : (lists.as ?? 'json'))
  return lists[place] ?? lists.as ?? 'json'
}

/** In quotes, as every number with a point in this format. */
export const TemperatureSchema = z
  .string()
  .regex(/^(?:[01](?:\.[0-9]{1,2})?|2(?:\.0{1,2})?)$/, { error: 'Write a number from 0 to 2 in quotes, with at most two digits after the point: "0.2".' })
export const TopPSchema = z
  .string()
  .regex(/^(?:0(?:\.[0-9]{1,2})?|1(?:\.0{1,2})?)$/, { error: 'Write a number from 0 to 1 in quotes, with at most two digits after the point: "0.9".' })

export const AgentSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema,
    description: DescriptionSchema.optional(),
    role: text({ max: PACKAGE_LIMITS.role }).describe('Who the agent is, in a few sentences.'),
    instructions: text({ max: PACKAGE_LIMITS.instructions }).describe('What the agent has to do, and what it must not do.'),
    model: IdSchema.describe('The role of the model in models.yaml, such as "main".'),
    model_labels: z
      .array(IdSchema)
      .min(1)
      .max(PACKAGE_LIMITS.modelLabels)
      .superRefine(noneTwice)
      .describe('Labels that each model of this agent and of its helpers must have, such as "eu". An administrator of the area says which connection has them. A model without one of them never answers for this agent, also when all others are away.')
      .optional(),
    temperature: TemperatureSchema.describe('How different the answers of the model may be, in quotes: "0" nearly always gives the same one, "1" more than one. An area says how far an agent may go. Without it, the setting of the area holds. Some models do not know it.').optional(),
    top_p: TopPSchema.describe('From how many of the likely next words the model chooses, in quotes: "0.9" leaves out the most unlikely ones. Without it, the setting of the area holds. Choose this or "temperature": many models take only one of them.').optional(),
    mode: z.enum(['read', 'act']).describe('"read": it can only look. "act": it may also use the actions in its list.'),
    tools: z
      .array(ToolRefSchema)
      .max(PACKAGE_LIMITS.tools)
      .superRefine(noneTwice)
      .describe('Each tool by its name: "read:get-invoice", "action:book-refund" or "rule:refund-limit". An empty list is possible.'),
    knows: z.array(KnowledgeRefSchema).max(PACKAGE_LIMITS.tools).superRefine(noneTwice).describe('Objects and rules that the agent is told about: "object:invoice".').optional(),
    skills: z.array(IdSchema).max(PACKAGE_LIMITS.skills).superRefine(noneTwice).describe('Names of folders in skills/.').optional(),
    always_read: z
      .array(IdSchema)
      .min(1)
      .max(PACKAGE_LIMITS.alwaysRead)
      .superRefine(noneTwice)
      .describe('Skills whose text the model reads at every call, in this order. None of them stands in "skills" too. At most 60,000 characters together.')
      .optional(),
    prompts: PromptsSchema.describe('Prompts of MCP servers that belong to the instructions. Each is the one that its read pins, so a server cannot change what the agent has to do.').optional(),
    memory: MemorySchema.describe('What the agent remembers from one case for the next one. It gets the tools "recall" and "remember" for it.').optional(),
    calculate: CalculateSchema.describe('The agent may calculate with code: it writes small programs in Python, and a sealed box without a network runs them. Its tool is "calculate". The files of its input are inside, and charts and tables that a program writes become files of the case.').optional(),
    workbench: WorkbenchSchema.describe('The agent has a computer of its own in every step of the kind "agent" that it does: a shell, a folder and named packages in a sealed box with a kernel of its own. The box begins with the first command. A step of the kind "workbench" says the same for one step only.').optional(),
    write_files: WriteFilesSchema.describe('The agent may write files into the case: a letter, a table, slides, a PDF. A program makes them out of what it says, or fills a template of the package. A file with the name of an earlier one of the case is its next version. The area has to work with files.').optional(),
    input: ObjectDataSchema.describe('What a step gives to the agent. Without it, the agent gets only its instructions.').optional(),
    output: ObjectDataSchema.describe('The shape of the answer. An answer of another shape is refused.'),
    lists: ListsSchema.describe('How lists stand in what the model reads: as JSON, or in a short form that needs fewer tokens. For all places, or for one of them. Only the text for the model is another one: what is kept and shown stays as it is. Without it, everything is JSON.').optional(),
    languages: AgentLanguagesSchema.describe('In which languages the agent writes to people, where it is not every one: { only: [en, de], others: en }. Without it, everybody is answered in the language in which they write. A program looks at each answer and at each letter.').optional(),
    sources: AnswerSourcesSchema.describe('Whether every sentence of its answer has to rest on what it has read, and what becomes of an answer with too few of them. It holds for the texts of an answer, and in a conversation for each message of the agent.').optional(),
    chat: ChatSchema.describe('Only for an agent that people talk with: who may do it, how long a conversation is kept, and what it may cost. An action that it can use there needs a limit or an approval.').optional(),
    team: TeamSchema.describe('Only for an agent that asks others: its helpers, and what they may do.').optional(),
    open_to: CallersSchema.describe('The packages whose agents may ask this one as a helper, by their names: [offers]. It works with the rights, limits and approvals of this package, and only its answer goes back. Without it, no other package can.').optional(),
    budget: BudgetSchema.describe('What one step of this agent may cost, together with its helpers. The step ends before the call that would pass it.'),
    sign_of_life: SignOfLifeSchema.describe('Only for an agent that is to be asked from time to time whether it answers. The agent gets no tool for it, so it can look at nothing and change nothing. All questions of one day cost at most 0.01 US dollars.').optional(),
    max_model_calls: z.int().min(1).max(PACKAGE_LIMITS.modelCalls).describe('The most calls of a model in one step.'),
    max_answer_tokens: z.int().min(1).max(PACKAGE_LIMITS.answerTokens).describe('The longest answer of the model in one call, in tokens. 4096 when nothing is written. The budget has to hold for one answer of this length.').optional(),
    max_tool_calls: z.int().min(0).max(PACKAGE_LIMITS.toolCalls).describe('The most calls of tools in one step. 50 when nothing is written.').optional(),
    timeout: DurationSchema.describe('The longest time of one step, without the time it waits for a person. 10 minutes when nothing is written.').optional(),
  })
  .meta({ id: 'Agent', title: 'Agent' })

export type Agent = z.infer<typeof AgentSchema>

/** The labels that a model needs for all of these agents: of a team, of a workflow, of a package. */
export const modelLabelsOf = (agents: Iterable<Pick<Agent, 'model_labels'>>): string[] => [...new Set([...agents].flatMap(({ model_labels }) => model_labels ?? []))]
