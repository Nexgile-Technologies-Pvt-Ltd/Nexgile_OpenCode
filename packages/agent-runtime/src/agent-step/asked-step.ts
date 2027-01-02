/**
 * Tools that answer a question about tables (DAT-5). The model writes a query over the names of the business map, so it is told them before, and a query that
 * could not be asked may be put right twice. What the query comes to, a program has worked out: the model gets the sentences about it, and the first lines.
 */
import { askableOf, QUERY_RULES, rulesFor, tellNamed, tellTables, type Askable, type AskableTable } from '@nexgile/agent-spec/asked'
import { type AgentPackage, overMapOf, type QuestionAnswer, type Read } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import { askableGiven, type GivenTables, titleOf } from '../own-tables/index.ts'
import { markAsData } from './data-text.ts'
import type { ToolOutcome } from './tool-step.ts'
import type { AgentStepRequest, StepTool } from './types.ts'

/** So often a query may be put right, one after the other. */
export const MOST_CORRECTIONS = 2
/** So many lines go to the model. A person sees all of them beside the answer. */
const MOST_LINES = 100
/** What the person has said before and still belongs to the question: "and without Austria?" */
const MOST_SAID = 4

/** What the approved entries of the package let this read answer, by the day on which the run began. Whether an entry holds now is asked at each call. */
export const askableAtStart = (pkg: Pick<AgentPackage, 'objects' | 'links' | 'numbers' | 'examples' | 'things' | 'matches' | 'words'>, read: Pick<Read, 'call' | 'connection'>, day: string): Askable | null => {
  const { call } = read
  return 'question' in call ? askableOf(pkg, call.question, day, undefined, overMapOf(read)) : null
}

/** Whether it can be about the files of the person too. */
export const asksGiven = ({ call }: Pick<Read, 'call'>): boolean => 'question' in call && call.given_tables === true

export const QUERY_INPUT = 'One SELECT over the names of the tables, as your instructions say it.'

/** A part of the instructions. */
export interface TablesOf {
  tool: string
  text: string
  /** So many letters at its beginning are the same for every question. */
  always: number
  /** Tables that stand there by their names alone. */
  onlyNamed: string[]
  /** The examples of right answers that it gets as patterns. */
  examples: string[]
  /** The files of the person are its tables too. */
  isGiven?: true
  /** Its tables lie in several sources, and one question may go to all of them: the rules for its queries. */
  across?: string
}

/** What a model reads about the tables of its tools, chosen by the words of the question. */
export function tablesOf(tools: readonly StepTool[], request: Pick<AgentStepRequest, 'chat' | 'input'>): TablesOf[] {
  const asking = tools.filter(({ asks }) => asks !== undefined)
  if (asking.length === 0) return []
  const said = wordsOf(request)
  return asking.map(({ name, asks, asksGiven: isGiven }) => {
    if (asks!.tables.length === 0 && isGiven) return { tool: name, text: 'It has no tables of its own.', always: 0, onlyNamed: [], examples: [], isGiven: true }
    if (asks!.tables.length === 0) return { tool: name, text: 'None of its tables is in use now, so it answers nothing.', always: 0, onlyNamed: [], examples: [] }
    return { tool: name, ...tellTables(asks!, said), ...(isGiven && { isGiven: true }), ...(asks!.isAcross && { across: rulesFor(asks!) }) }
  })
}
function wordsOf({ chat, input }: Pick<AgentStepRequest, 'chat' | 'input'>): string[] {
  if (chat) return [chat.text, ...chat.history.flatMap((one) => (one.by === 'person' ? [one.text] : [])).slice(-MOST_SAID).reverse()]
  return textsIn(input)
}
const textsIn = (value: Json): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [])

const HEADING = '# Questions about tables'
/** The instructions without our own rules for a query: a number in one of their examples, such as `share > 5`, tells nobody a figure. */
export const withoutRules = (instructions: string): string => instructions.replace(new RegExp(`${HEADING}\\n\\n.*?\\n\\n`, 's'), '')

/** The part of the instructions about them. `always`: so many letters at its beginning stay the same with other words. */
export function tablesText(all: readonly TablesOf[], { lookUp, isChat }: { lookUp: string | null; isChat: boolean }): { text: string; always: number } {
  const tools = all.map(({ tool }) => `"${tool}"`).join(' and ')
  const across = all.filter((one) => one.across !== undefined)
  // with numbers over several sources there are more rules, and the others are among them
  const rules = across.map((one) => one.across!).sort((a, b) => b.length - a.length)[0] ?? QUERY_RULES
  const more = [
    // the rules below say how one query goes to several systems, and the others cannot do it
    ...(across.length > 0 && across.length < all.length ? [`- Only ${across.map(({ tool }) => `"${tool}"`).join(' and ')} can ask several systems in one query, and only its tables go together in one. The others ask one database each.`] : []),
    ...(lookUp === null ? [] : [`- The tool "${lookUp}" tells you the columns of a table of which you have only the name.`]),
    ...(isChat ? ['- The person sees all lines of each answer as a table and as a chart. So say in one or two sentences what they come to, and do not write the table again.'] : []),
    '- Sums, differences and percentages stand in the answer of the tool. Take them from there, and never work one out yourself.',
  ]
  const given = all.filter(({ isGiven }) => isGiven).map(({ tool }) => `"${tool}"`)
  if (given.length > 0) more.push(GIVEN_RULE(given.join(' and '), isChat))
  const head = `${HEADING}\n\nThis is for ${all.length === 1 ? 'the tool' : 'the tools'} ${tools}. ${rules}\n${more.join('\n')}`
  const headingOf = (tool: string): string => (all.length === 1 ? '' : `# The tables of "${tool}"\n\n`)
  const first = all[0]?.always ?? 0
  return {
    text: [head, ...all.map(({ tool, text }) => `${headingOf(tool)}${text}`)].join('\n\n'),
    always: first === 0 ? head.length : head.length + 2 + headingOf(all[0]!.tool).length + first,
  }
}

const GIVEN_RULE = (tools: string, isChat: boolean): string =>
  `- The CSV, Excel and JSON files that the person has added are tables of ${tools} too. Their names, columns and links stand beside the ${isChat ? 'message' : 'input'} of the person, as data. When none stands there, there is none.${isChat ? ' When the person wants to know something about a list of their own, say that they can add it as a CSV or Excel file to a message.' : ''}`

/** So many letters about the files of the person go to a model at once. */
const MOST_GIVEN_TOLD = 20_000
const MOST_WITHOUT = 20

/** What a model reads about the tables in the files that the person has added. `named`: each of them in full, for a look at one of which `text` has only the name. */
export interface GivenTold { source: string; text: string; named: Record<string, string> }

/** Null: the person has added no such file. All of it comes out of the files, so a check of the content looks at it before a model does. */
export function tellGiven(given: GivenTables, tools: readonly StepTool[], request: Pick<AgentStepRequest, 'chat' | 'input' | 'time'>): GivenTold | null {
  if (given.tables.length + given.without.length === 0) return null
  const { askable } = askableGiven(given.tables, tools.flatMap(({ asksGiven: about }) => about?.taken ?? []), request.time.timeZone)
  const { text } = tellTables(askable, wordsOf(request), MOST_GIVEN_TOLD)
  const without = given.without.slice(0, MOST_WITHOUT).map(({ fileName, sheet, why }) => `- ${titleOf({ fileName, sheet, ofSheets: sheet === null ? 1 : 2 })}: ${why}`)
  const left = given.without.length - without.length
  return {
    source: 'the tables in the files that the person has added',
    text: [...(text === '' ? [] : [text]), ...(without.length > 0 ? [`These cannot be asked:\n${without.join('\n')}${left > 0 ? `\n- and ${left} more` : ''}`] : [])].join('\n\n'),
    named: Object.fromEntries(askable.tables.map(({ name }) => [name, tellNamed(askable, [name]).text])),
  }
}

export const LOOK_UP = {
  description: 'Tells you the columns, numbers and links of tables of which you have only the names. It changes nothing.',
  input: { type: 'object', properties: { tables: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5 } }, required: ['tables'], additionalProperties: false } as JsonObject,
}
/** It is a part of the signed package, like the instructions, so it is not marked as data. What comes out of a file of the person is. */
export function lookUpTables(tools: readonly StepTool[], names: readonly string[], given: GivenTold | null): ToolOutcome {
  const parts: string[] = []
  const left = new Set(names)
  for (const { asks } of tools) {
    if (!asks) continue
    const { text, unknown } = tellNamed(asks, names)
    if (text !== '') parts.push(text)
    for (const name of names) if (!unknown.includes(name)) left.delete(name)
  }
  const ofFiles = names.flatMap((name) => (given && Object.hasOwn(given.named, name) ? [name] : []))
  if (ofFiles.length > 0) parts.push(markAsData(given!.source, ofFiles.map((name) => given!.named[name]!).join('\n\n')))
  for (const name of ofFiles) left.delete(name)
  const known = [...tools.flatMap(({ asks }) => asks?.tables ?? []).map(({ name }: AskableTable) => name), ...Object.keys(given?.named ?? {})]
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
