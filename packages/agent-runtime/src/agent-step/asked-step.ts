/**
 * Tools that answer a question about tables (DAT-5). The model writes a query over the names of the business map, so it is told them before, and a query that
 * could not be asked may be put right twice. What the query comes to, a program has worked out: the model gets the sentences about it, and the first lines.
 */
import { askableOf, QUERY_RULES, tellNamed, tellTables, type Askable, type AskableTable } from '@nexgile/agent-spec/asked'
import type { AgentPackage, QuestionAnswer, Read } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { ToolOutcome } from './tool-step.ts'
import type { AgentStepRequest, StepTool } from './types.ts'

/** So often a query may be put right, one after the other. */
export const MOST_CORRECTIONS = 2
/** So many lines go to the model. A person sees all of them beside the answer. */
const MOST_LINES = 100
/** What the person has said before and still belongs to the question: "and without Austria?" */
const MOST_SAID = 4

/** What the approved entries of the package let this read answer, by the day on which the run began. Whether an entry holds now is asked at each call. */
export const askableAtStart = (pkg: Pick<AgentPackage, 'objects' | 'links' | 'numbers' | 'examples'>, { call }: Pick<Read, 'call'>, day: string): Askable | null =>
  'question' in call ? askableOf(pkg, call.question, day) : null

export const QUERY_INPUT = 'One SELECT over the names of the tables, as your instructions say it.'

/** A part of the instructions. */
export interface TablesOf {
  tool: string
  text: string
  /** Tables that stand there by their names alone. */
  onlyNamed: string[]
  /** The examples of right answers that it gets as patterns. */
  examples: string[]
}

/** What a model reads about the tables of its tools, chosen by the words of the question. */
export function tablesOf(tools: readonly StepTool[], request: Pick<AgentStepRequest, 'chat' | 'input'>): TablesOf[] {
  const asking = tools.filter(({ asks }) => asks !== undefined)
  if (asking.length === 0) return []
  const said = wordsOf(request)
  return asking.map(({ name, asks }) => {
    if (asks!.tables.length === 0) return { tool: name, text: 'None of its tables is in use now, so it answers nothing.', onlyNamed: [], examples: [] }
    return { tool: name, ...tellTables(asks!, said) }
  })
}
function wordsOf({ chat, input }: Pick<AgentStepRequest, 'chat' | 'input'>): string[] {
  if (chat) return [chat.text, ...chat.history.flatMap((one) => (one.by === 'person' ? [one.text] : [])).slice(-MOST_SAID).reverse()]
  return textsIn(input)
}
const textsIn = (value: Json): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [])

export function tablesText(all: readonly TablesOf[], { lookUp, isChat }: { lookUp: string | null; isChat: boolean }): string {
  const tools = all.map(({ tool }) => `"${tool}"`).join(' and ')
  const more = [
    ...(lookUp === null ? [] : [`- The tool "${lookUp}" tells you the columns of a table of which you have only the name.`]),
    ...(isChat ? ['- The person sees all lines of each answer as a table and as a chart. So say in one or two sentences what they come to, and do not write the table again.'] : []),
    '- Sums, differences and percentages stand in the answer of the tool. Take them from there, and never work one out yourself.',
  ]
  return [`# Questions about tables\n\nThis is for ${all.length === 1 ? 'the tool' : 'the tools'} ${tools}. ${QUERY_RULES}\n${more.join('\n')}`, ...all.map(({ tool, text }) => (all.length === 1 ? text : `# The tables of "${tool}"\n\n${text}`))].join('\n\n')
}

export const LOOK_UP = {
  description: 'Tells you the columns, numbers and links of tables of which you have only the names. It changes nothing.',
  input: { type: 'object', properties: { tables: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5 } }, required: ['tables'], additionalProperties: false } as JsonObject,
}
/** It is a part of the signed package, like the instructions, so it is not marked as data. */
export function lookUpTables(tools: readonly StepTool[], names: readonly string[]): ToolOutcome {
  const parts: string[] = []
  const left = new Set(names)
  for (const { asks } of tools) {
    if (!asks) continue
    const { text, unknown } = tellNamed(asks, names)
    if (text !== '') parts.push(text)
    for (const name of names) if (!unknown.includes(name)) left.delete(name)
  }
  const known = tools.flatMap(({ asks }) => asks?.tables ?? []).map(({ name }: AskableTable) => name)
  if (left.size > 0) parts.push(`There is no table ${[...left].map((name) => JSON.stringify(name)).join(', ')}. The tables are ${known.slice(0, 100).join(', ')}.`)
  return { kind: 'told', text: parts.join('\n\n'), isError: left.size === names.length, receipt: null, ms: 0 }
}

/** The lines as the model reads them. Whoever marks them as data comes behind this. */
export function answerText(output: Json): string {
  const { columns, rows, more, facts = [] } = output as unknown as QuestionAnswer
  const shown = rows.slice(0, MOST_LINES)
  const heads = columns.map(({ title, unit }) => (unit === undefined ? title : `${title} (${unit})`))
  const left = rows.length - shown.length
  return [
    ...facts,
    `${rows.length === 0 ? 'No line.' : `${rows.length} ${rows.length === 1 ? 'line' : 'lines'}${more ? ', and there are more of them that nobody has read' : ''}. Each has: ${JSON.stringify(heads)}`}`,
    ...shown.map((row) => JSON.stringify(row)),
    ...(left > 0 ? [`(${left} more lines are left out here. The person sees them.)`] : []),
  ].join('\n')
}

export const NO_MORE_CORRECTIONS: ToolOutcome = {
  kind: 'told', isError: true, receipt: null, ms: 0,
  text: `A query has been put right ${MOST_CORRECTIONS} times, and it could still not be asked, so this one was not sent. Do not ask again. Say in your answer what you could not find out, and why.`,
}
