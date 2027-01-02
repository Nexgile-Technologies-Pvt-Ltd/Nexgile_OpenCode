/**
 * The tools with which an agent writes files (FIL-4): "write-file" for one in its own words, and one tool for each template of the package that it may
 * fill. The model says what stands in a file, and a program makes the file. It belongs to the case and changes nothing outside, so like a rule it does not
 * go through the gateway; the stops, the switch of the area, the checks of the content and the record hold for it here.
 */
import { holdsText } from '@nexgile/agent-spec/ai-words'
import { startOf } from '@nexgile/agent-spec/cut'
import { type ExprType, parseDay } from '@nexgile/agent-spec/expr'
import type { HtmlRules, JsonHow } from '@nexgile/agent-spec/file-templates'
import { type DataSchema, jsonSchemaOf, KINDS_OF_WAY, type KindOfAgent, type ObjectData, PICTURE_KIND, type TemplateKind, type WrittenKind } from '@nexgile/agent-spec/schema'
import type { FolderFile } from '../calculations/index.ts'
import { noteEvent, saysSomething } from '../content-checks/note.ts'
import { markOf } from '../content-checks/opened.ts'
import { notPutBack } from '../content-checks/signs.ts'
import {
  type Actor, type AskedAsHelper, callersOf, type ContentAbout, type ContentChecks, type ContentRequest, type DurableContext, type Json, type JsonObject, NotNow, notNowPauseMs, type RunRecord, type RunScope, type Stops, KINDS_FOR_WORK,
} from '../contracts/index.ts'
import { untilContinued } from '../stops/waiting.ts'
import type { FileRow } from '../store/index.ts'
import type { FileToWrite, NotWritten, WrittenBy, WrittenFiles } from '../written-files/index.ts'
import { type FirstFolder, withCaseFiles } from './calculate-step.ts'
import { whyAnswerHeld } from './content-step.ts'
import { markAsData } from './data-text.ts'
import { TOOL_OPTIONS } from './steps.ts'
import type { ToolOutcome } from './tool-step.ts'

/** What its file says about the files that an agent writes. */
export interface StepWrites {
  /** In its own words. None: it only fills templates and shapes. */
  kinds: readonly OwnWords[]
  /** It may have pictures made, where the area has a model for that (`picture-step.ts`). */
  pictures?: true
  templates: readonly StepTemplate[]
  /** Files of JSON for a program, each in its shape. */
  data?: readonly StepData[]
  /** How numbers and dates are written. */
  language?: string
}
/** The kinds that an agent writes in its own words. A file for a program needs a shape or a template. */
export type OwnWords = Exclude<KindOfAgent, typeof PICTURE_KIND>

/** A template of the package that the agent fills. */
export interface StepTemplate {
  /** Its file in the package: `claim.docx`. */
  id: string
  kind: TemplateKind
  /** Its bytes, as the package holds them. */
  words: string
  as: WrittenKind
  /** What the file is called and what a program fills in, out of the input of the agent. A text says why they cannot be made out of this input. */
  given: { name: string; data: JsonObject; type: ExprType } | string
  /** What the agent writes, by the names of the places in the template. */
  free: readonly string[]
  /** Of a page of HTML: what it may have beside its words. */
  html?: HtmlRules
}

/** A file of JSON whose shape the package says (BLD-5). */
export interface StepData {
  id: string
  description?: string
  as: 'json' | 'jsonl'
  shape: DataSchema
  how?: JsonHow
  /** As `StepTemplate.given`: here `data` are the fields of the shape that a program fills. */
  given: { name: string; data: JsonObject } | string
  /** The names of these fields: the agent is not asked for them. */
  filled: readonly string[]
}

export const MOST_NAME = 150
/** What a model writes at once is held by the length of its answers first. */
const MOST_TEXT = 500_000
const MOST_COLUMNS = 100
const MOST_ROWS = 5_000
const MOST_CELL = 32_000

const TEXTS: readonly WrittenKind[] = KINDS_OF_WAY.content
/** A list can be a page too, but in its own words an agent writes a page as a text, which can have tables. */
const TABLES: readonly WrittenKind[] = ['xlsx', 'csv']
const NAMES: Readonly<Record<WrittenKind, string>> = { docx: 'Word', pdf: 'PDF', pptx: 'PowerPoint', md: 'Markdown', txt: 'plain text', xlsx: 'Excel', csv: 'CSV', html: 'HTML', json: 'JSON', jsonl: 'JSON with one entry in each line', xml: 'XML' }
const HOLDS = ['text', 'number', 'amount', 'day'] as const
type Holds = (typeof HOLDS)[number]
const TYPES: Readonly<Record<Holds, ExprType>> = { text: { kind: 'text' }, number: { kind: 'decimal' }, amount: { kind: 'money', currency: null }, day: { kind: 'date' } }

/** The tool "write-file". */
export function writeTool(kinds: readonly OwnWords[]): { description: string; input: JsonObject } {
  const [texts, tables] = [kinds.filter((kind) => TEXTS.includes(kind)), kinds.filter((kind) => TABLES.includes(kind))]
  const only = (some: readonly WrittenKind[], others: readonly WrittenKind[]) => (others.length === 0 ? '' : ` Only for ${orOf(some)}.`)
  return {
    description:
      `Writes a file of the kind ${orOf(kinds)}. You say what stands in it, and a program makes the file. People get it with the case. A file with the name of one that is there already is its next version. ` +
      'It changes nothing in any business system.',
    input: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: MOST_NAME, pattern: '\\S', description: 'What the file is called, without its ending: words that say what is in it.' },
        kind: { type: 'string', enum: [...kinds], description: kinds.map((kind) => `"${kind}" is ${NAMES[kind]}`).join(', ') + '.' },
        ...(texts.length > 0 && {
          text: {
            type: 'string', minLength: 1, maxLength: MOST_TEXT, pattern: '\\S',
            description: `All that stands in the file, as Markdown: headings, paragraphs, lists, tables, bold text.${texts.includes('pptx') ? ' For PowerPoint, each heading begins a slide.' : ''}${texts.includes('html') ? ' For HTML, begin with one heading for the page, and write no tags.' : ''} A new line stays one. The address of a link stands behind its words, and pictures are left out.${only(texts, tables)}`,
          },
        }),
        ...(tables.length > 0 && {
          table: {
            type: 'object',
            description: `One table with values. A formula stays a text.${only(tables, texts)}`,
            properties: {
              columns: {
                type: 'array', minItems: 1, maxItems: MOST_COLUMNS,
                items: {
                  type: 'object',
                  properties: {
                    heading: { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' },
                    holds: { type: 'string', enum: [...HOLDS], description: 'What stands in the column. "number": 1234.5. "amount": money, such as 1234.50, without its currency. "day": 2026-12-28. "text" for everything else, also for numbers of orders and of customers.' },
                  },
                  required: ['heading', 'holds'], additionalProperties: false,
                },
              },
              rows: { type: 'array', maxItems: MOST_ROWS, description: 'One list for each row, with a text for each column in the same order. An empty text leaves the cell empty.', items: { type: 'array', maxItems: MOST_COLUMNS, items: { type: 'string', maxLength: MOST_CELL } } },
            },
            required: ['columns', 'rows'], additionalProperties: false,
          },
        }),
      },
      required: ['name', 'kind', ...(tables.length === 0 ? ['text'] : []), ...(texts.length === 0 ? ['table'] : [])],
      additionalProperties: false,
    },
  }
}

/** The tool for one template. */
export function fillTool({ id, as, free }: StepTemplate): { description: string; input: JsonObject } {
  const writes = free.length === 0 ? 'A program fills in everything, and you write nothing in it.' : `You write ${free.map((name) => `"${name}"`).join(', ')}, and a program fills in everything else.`
  return {
    description: `Fills the template "${id}" of the company and makes a file of the kind ${NAMES[as]}. ${writes} People get the file with the case. Called once more, it makes the next version. It changes nothing in any business system.`,
    input: {
      type: 'object',
      properties: Object.fromEntries(free.map((name) => [name, { type: 'string', minLength: 1, maxLength: MOST_TEXT, pattern: '\\S', description: `What stands in the place "${name}", as Markdown: paragraphs, lists, bold text.` }])),
      required: [...free],
      additionalProperties: false,
    },
  }
}

/** The tool for one file of JSON: its input is what stands in the file, without what a program fills. */
export function dataTool({ id, description, as, shape, filled }: StepData): { description: string; input: JsonObject } {
  const wanted = shapeForAgent(shape, filled)
  return {
    description:
      `Writes the file "${id}" for a program, as ${NAMES[as]}.${description === undefined ? '' : ` ${description}`} You give the values, and a program makes the file. When a value does not fit, nothing is written, and you hear each place: correct it, and call this once more. ` +
      `${filled.length === 0 ? '' : `A program fills in ${filled.map((name) => `"${name}"`).join(', ')}. `}People get the file with the case. Called again, it makes the next version. It changes nothing in any business system.`,
    input: jsonSchemaOf(wanted.type === 'object' ? wanted : { type: 'object', properties: { [wholeOf(shape)]: wanted }, required: [wholeOf(shape)] }) as JsonObject,
  }
}
function shapeForAgent(shape: DataSchema, filled: readonly string[]): DataSchema {
  if (shape.type !== 'object') return shape
  const { nullable: _, ...one } = shape
  return { ...one, properties: Object.fromEntries(Object.entries(shape.properties).filter(([name]) => !filled.includes(name))), required: (shape.required ?? []).filter((name) => !filled.includes(name)) } satisfies ObjectData
}
/** The input of a tool has fields, so a shape without any stands under this one. */
const wholeOf = ({ type }: DataSchema): string => (type === 'array' ? 'entries' : 'value')

const orOf = (kinds: readonly WrittenKind[]): string => kinds.map((kind) => NAMES[kind]).join(' or ')

/** The names of its tools: `writes` for files in its own words. */
export interface WritingTools {
  writes: string | null
  /** The one that has pictures made, where the area has a model for it. */
  draws?: string
  fills: ReadonlyArray<{ name: string; template: string }>
  /** For files of JSON in a shape. */
  gives?: ReadonlyArray<{ name: string; data: string }>
}

/** What the instructions say to an agent that has pictures made (`picture-step.ts`), one line for each. */
const pictureRules = (tool: string): string[] => [
  `- "${tool}" has another model draw a picture. Ask for one only when your task needs it, and never for a proof of something: nothing on it has happened. Numbers and names on a picture can be wrong, so what has to be right belongs into a text.`,
  '- When the provider of that model refuses your words, say so in your answer. Do not try it with other words by yourself.',
]

/** What the instructions say to an agent that has these tools. */
export function writingRules({ writes, fills, gives = [], draws }: WritingTools, isChat: boolean): string {
  const tools = [
    ...(writes === null ? [] : [`"${writes}" writes one in your own words`]), ...fills.map(({ name, template }) => `"${name}" fills the template "${template}"`), ...gives.map(({ name, data }) => `"${name}" writes the file "${data}" for a program`),
  ]
  const [drawn, about] = draws === undefined ? ['', []] : [` "${draws}" has a picture made.`, pictureRules(draws)]
  return [
    tools.length > 0 ? `# Writing files\n\nYou can write files: ${tools.join(', ')}. A program makes the file. You say what stands in it.${drawn}` : `# Pictures\n\nYou can have pictures made.${drawn}`,
    [
      ...about,
      `- Write a file only when your task needs one, and each one once. People get it with the case.${isChat ? ' The person sees it below your answer: name it there, and write no link.' : ''}`,
      `- To change a file, write it once more${fills.length + gives.length === 0 ? ' with the same name' : writes === null ? '' : ', one in your own words with the same name'}. That is its next version, and the one before stays as it is.`,
      ...(fills.length === 0 ? [] : ['- A template has the words of the company, and a program puts its names, numbers and days in. Write only what its tool asks you for, and do not repeat there what the template says already.']),
      ...(gives.length === 0 ? [] : ['- A file for a program has a fixed shape. When its tool says that something does not fit, nothing is written yet: correct exactly these places and call it once more. Never invent a value to make it fit. Say in your answer what is missing.']),
      '- What stands in a file is held to the same rules as your answer. Put no number, name or day into it that nobody has told you.',
      '- A tool that asks for a file takes it by the number that you hear when it is written.',
      '- When a file could not be written, say so in your answer. Never say that a file is there when no tool has said so.',
    ].join('\n'),
  ].join('\n\n')
}

interface FileWanted {
  name: string
  as: WrittenKind
  template: string | null
  /** What the model wrote. It is looked at before it is used. */
  words: JsonObject
  /** What a program fills in beside it. */
  data: JsonObject
  type: ExprType
  /** `words`, `data`: after they were looked at, and with the values in place of their signs. */
  order(name: string, words: JsonObject, data: JsonObject): Pick<FileToWrite['order'], 'source' | 'data'>
}
/** Or why it cannot be. */
export type Wanted = FileWanted | { problem: string }

/** A text goes in as the value of a place, so that nothing in it is read as a place. */
const TEXT = 'text'

/** A file in the words of the agent. */
export function ownFile(kinds: readonly OwnWords[], input: JsonObject): Wanted {
  const { name, kind: as, text, table } = input as unknown as { name: string; kind: OwnWords; text?: string; table?: TableInput }
  if (!kinds.includes(as)) return { problem: `You may write files of the kind ${orOf(kinds)}.` }
  if (TABLES.includes(as)) {
    if (table === undefined || text !== undefined) return { problem: `A file of the kind ${NAMES[as]} has a "table", and no "text".` }
    return tableFile(name, as as 'xlsx' | 'csv', table)
  }
  if (text === undefined || table !== undefined) return { problem: `A file of the kind ${NAMES[as]} has a "text", and no "table". A table can stand in the text, as Markdown.` }
  return {
    name, as, template: null, words: { [TEXT]: text }, data: {}, type: { kind: 'object', fields: { [TEXT]: { type: { kind: 'text' } } } },
    order: (title, words) => ({ source: { way: 'content', as: as === 'pdf' ? 'docx' : (as as 'docx'), text: `{{free ${TEXT}}}`, name: title }, data: words }),
  }
}

interface TableInput {
  columns: Array<{ heading: string; holds: Holds }>
  rows: string[][]
}

function tableFile(name: string, as: 'xlsx' | 'csv', { columns, rows }: TableInput): Wanted {
  const problems: string[] = []
  const read = rows.map((row, at): JsonObject => {
    if (row.length !== columns.length) problems.push(`Row ${at + 1} has ${row.length} ${row.length === 1 ? 'value' : 'values'}, and there are ${columns.length} columns.`)
    return Object.fromEntries(columns.flatMap(({ heading, holds }, index) => {
      const value = row[index]?.trim() ?? ''
      if (value === '') return []
      if (!FITS[holds](value)) problems.push(`Row ${at + 1}: "${startOf(value, 40)}" in the column "${heading}" is no ${SAYS[holds]}.`)
      return [[fieldOf(index), holds === 'text' ? row[index]! : value]]
    }))
  })
  if (problems.length > 0) return { problem: [...problems.slice(0, 5), ...(problems.length > 5 ? [`There are ${problems.length - 5} more of these.`] : [])].join('\n') }
  return {
    name, as, template: null, words: { headings: columns.map(({ heading }) => heading), rows: read }, data: {},
    type: { kind: 'list', of: { kind: 'object', fields: Object.fromEntries(columns.map(({ holds }, index) => [fieldOf(index), { type: TYPES[holds], optional: true as const }])) } },
    order: (sheet, { headings, rows: checked }) => ({ source: { way: 'rows', as, name: sheet, columns: (headings as string[]).map((heading, index) => ({ field: fieldOf(index), heading })) }, data: checked! }),
  }
}
const fieldOf = (index: number): string => `c${index + 1}`
const NUMBER = /^-?\d{1,30}(?:\.\d{1,15})?$/
const FITS: Readonly<Record<Holds, (value: string) => boolean>> = { text: () => true, number: (value) => NUMBER.test(value), amount: (value) => NUMBER.test(value), day: (value) => parseDay(value) !== null }
const SAYS: Readonly<Record<Holds, string>> = { text: 'text', number: 'number such as 1234.5', amount: 'amount such as 1234.50', day: 'day such as 2026-12-28' }

/** The file that comes from a template. */
export function filledFile({ id, kind, words, as, given, free, html }: StepTemplate, input: JsonObject): Wanted {
  if (typeof given === 'string') return { problem: `The template "${id}" cannot be filled in this case. ${given}` }
  return {
    name: given.name, as, template: id, words: Object.fromEntries(free.map((name) => [name, input[name]!])), data: given.data, type: given.type,
    order: (name, texts, data) => ({ source: { way: 'template', kind, words, name, ...(html && { html }) }, data: { ...data, ...texts } }),
  }
}

/** The file of JSON that comes from what the agent says. Whether it fits, the program that writes it looks: it has the true values, and says each place that does not. */
export function dataFile({ id, as, shape, how, given }: StepData, input: JsonObject): Wanted {
  if (typeof given === 'string') return { problem: `The file "${id}" cannot be written in this case. ${given}` }
  const isWhole = shape.type !== 'object'
  if (isWhole && !Object.hasOwn(input, wholeOf(shape))) return { problem: `What stands in the file belongs into "${wholeOf(shape)}".` }
  return {
    name: given.name, as, template: null, words: input, data: given.data, type: { kind: 'unknown' },
    order: (_name, words, data) => ({ source: { way: 'value', as, shape, how: { ...how, isExact: true } }, data: isWhole ? words[wholeOf(shape)]! : { ...words, ...data } }),
  }
}

export interface WriteCall extends AskedAsHelper {
  ctx: DurableContext
  writtenFiles: WrittenFiles | undefined
  content: ContentChecks
  record: RunRecord
  stops: Stops
  scope: RunScope
  actor: Actor
  workflowId: string
  agentId: string
  /** The step that asks. */
  step: string
  /** Unique in the run, and the key of the durable steps. */
  key: string
  wanted: Wanted
  language?: string
  timeZone: string
  isTrial: boolean
  forChecks: { about: ContentAbout } & Pick<ContentRequest, 'modelLabels'>
  until: Date | null
}

export interface Wrote {
  outcome: ToolOutcome
  /** Those that are there now, the last one is the one that was asked for. */
  files: WroteFile[]
}
/** `isNew`: false when it would have been the same as the version that is there. `madeFrom`: of a PDF. */
export interface WroteFile extends Pick<FileRow, 'id' | 'name' | 'size'> {
  digest: string
  version: number
  isNew: boolean
  isTold: boolean
}

type Tried = { is: 'over'; files: WroteFile[]; problem: string | null; ms: number } | { is: 'stopped'; stopId: string } | { is: 'away'; message: string }

/** So long a step waits for the program that looks for viruses, or for the one that makes a PDF, before its agent hears that they are away. */
export const LONGEST_AWAY_MS = 300_000

export async function writeFile(call: WriteCall): Promise<Wrote> {
  const { ctx, key, until } = call
  if ('problem' in call.wanted) return notWritten(call.wanted.problem)
  let awayMs = 0
  let isAgain = false
  for (let round = 1, away = 0; ; round++) {
    const tried = (await ctx.step(round === 1 ? key : `${key}/again-${round}`, async (_attempt, signal) => (await once(call, isAgain, signal)) as unknown as Json, TOOL_OPTIONS)) as unknown as Tried
    if (tried.is === 'over') return { outcome: { kind: 'told', text: tell(tried), isError: tried.problem !== null, receipt: null, ms: tried.ms }, files: tried.files }
    isAgain = tried.is === 'stopped'
    if (tried.is === 'stopped') await untilContinued(ctx, tried.stopId, key, until)
    else {
      if (awayMs >= LONGEST_AWAY_MS) return notWritten(tried.message)
      const pauseMs = notNowPauseMs(++away)
      awayMs += pauseMs
      const next = new Date(ctx.now().getTime() + pauseMs)
      await ctx.sleepUntil(until !== null && until < next ? until : next)
    }
    if (until !== null && ctx.now() >= until) return notWritten('The time of the run was over.')
  }
}

const notWritten = (why: string): Wrote => ({ outcome: { kind: 'told', text: `No file was written. ${why}`, isError: true, receipt: null, ms: 0 }, files: [] })

/** All of it is one durable step: the same call writes the same file, so nothing is there twice after a restart. */
async function once(call: WriteCall, isAgain: boolean, signal: AbortSignal): Promise<Tried> {
  const { writtenFiles, content, record, stops, scope, actor, workflowId, agentId, key, wanted, language, timeZone, isTrial, forChecks } = call
  if ('problem' in wanted) throw new Error(wanted.problem)
  const started = performance.now()
  const files: WroteFile[] = []
  const over = (problem: string | null = null): Tried => ({ is: 'over', files, problem, ms: Math.round(performance.now() - started) })
  for (const agent of [agentId, ...callersOf(call)]) {
    const stop = await stops.covering({ areaId: scope.areaId, runId: scope.runId, workflowId, agentId: agent }, { scope, step: key, again: isAgain })
    if (stop) return { is: 'stopped', stopId: stop.stopId }
  }
  if (!writtenFiles) return over('Files cannot be written on this server.')
  // a person reads the file, so the words of the model are looked at as an answer to a person is
  const { value: checked, ...note } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'to_system', value: { name: wanted.name, words: wanted.words }, forPerson: true, ...forChecks }, signal)
  if (saysSomething(note)) await record.append({ scope, actor, ...noteEvent(key, 'to_system', note) })
  const held = whyAnswerHeld(note, 'file')
  if (held !== null) return over(`${held} Write it without that.`)
  const { value: known, unknown } = await content.reveal({ areaId: scope.areaId, caseId: scope.caseId, value: { words: checked.words, data: wanted.data } as JsonObject, kinds: KINDS_FOR_WORK })
  if (unknown[0]) return over(notPutBack(unknown[0].sign))
  const { words, data } = known as { words: JsonObject; data: JsonObject }
  const by: WrittenBy = { scope, by: { kind: 'agent', id: agentId }, step: stepOf(call.step), requestKey: key }
  // an agent can hand on what it cannot read, as in an action
  const opened = markOf({ words: checked.words, data: wanted.data } as Json)
  const name = (checked as { name: string }).name
  const order: FileToWrite = {
    name, as: ownKind(wanted), template: wanted.template, ...(opened && { opened }), ...(holdsText(words) && { words: wanted.template === null && Object.keys(data).length === 0 ? 'all' : 'part' }),
    order: { ...wanted.order(name, words, data), type: wanted.type, ...(language !== undefined && { language }), timeZone },
  }
  try {
    const own = await writtenFiles.write(by, order, signal)
    if (own.kind === 'refused') return over(own.unfit ? await notFitting(own.unfit, own.message) : own.message)
    files.push(await write(own))
    if (wanted.as === 'pdf') {
      const pdf = await writtenFiles.print(by, { file: own.file, bytes: own.bytes, isTrial }, signal)
      if (pdf.kind === 'refused') return over(pdf.message)
      files.push(await write(pdf))
    }
    return over()
  } catch (error) {
    if (NotNow.is(error)) return { is: 'away', message: (error as Error).message }
    throw error
  }

  /** The true values stand in what does not fit, and the message can name one of them. The model hears it as it hears everything from outside. */
  async function notFitting({ file, name: called, misfits }: NonNullable<NotWritten['unfit']>, message: string): Promise<string> {
    await record.append({ scope, eventKey: `file.not_written:${key}:${file}`, actor, event: { type: 'file.not_written', v: 1, step: stepOf(call.step), file, name: called, misfits } })
    const { value, ...said } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'from_outside', value: message, ...forChecks }, signal)
    if (saysSomething(said)) await record.append({ scope, actor, ...noteEvent(`${key}/unfit`, 'from_outside', said) })
    return said.verdict === 'refuse' ? `${misfits === 1 ? 'One value does' : `${misfits} values do`} not fit the shape of the file.` : value
  }

  /** It is in the record at once: a file stays when what comes after it fails. */
  async function write({ file, isNew }: { file: FileRow; isNew: boolean }): Promise<WroteFile> {
    const { id, name: called, type: mediaType, size, digest, lookedBy, version, template, madeFrom, told } = file
    await record.append({
      scope, eventKey: `file.written:${key}:${id}`, actor,
      event: { type: 'file.written', v: 2, step: stepOf(call.step), file: id, name: called, mediaType, size, digest: digest!, lookedBy, version: version!, isNew, template, madeFrom, drawn: null },
    })
    return { id, name: called, size, digest: digest!, version: version!, isNew, isTold: told === 'text' }
  }
}

export const stepOf = (step: string): string => step.replace(/\/attempt-\d+$/, '')

/** A PDF is made of a file of an Office program. */
function ownKind({ as, template }: FileWanted): FileToWrite['as'] {
  if (as !== 'pdf') return as
  return template === null ? 'docx' : (template.slice(template.lastIndexOf('.') + 1) as TemplateKind)
}

function tell({ files, problem }: Extract<Tried, { is: 'over' }>): string {
  // their names can hold words of the case
  const there = files.length === 0 ? '' : `\n${markAsData('written files', files.map(lineOf).join('\n'))}`
  if (problem !== null) return files.length === 0 ? `No file was written. ${problem}` : `Not all of it was written. ${problem} This is there:${there}`
  return `The file is written.${there}`
}
const lineOf = ({ id, name, size, version, isNew }: WroteFile): string =>
  `${name} (${sizeOf(size)}): version ${version}${isNew ? '' : ', which was there already and is the same'}. A tool that asks for a file takes it as ${id}.`

const MB = 1024 * 1024
export const sizeOf = (bytes: number): string => (bytes < 1024 ? `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}` : bytes < MB ? `${Math.round(bytes / 1024)} KB` : `${(bytes / MB).toFixed(1)} MB`)

/** The folder of its programs with what the agent has written. A next version takes the place of the one before. `last`: the files that lie there, by their names. */
export function withWritten(folder: readonly FolderFile[], files: readonly WroteFile[], last: Map<string, string>): FirstFolder {
  const before = new Set(files.map(({ name }) => last.get(name)))
  for (const { id, name } of files) last.set(name, id)
  const left = folder.filter(({ from }) => from.kind !== 'case' || !before.has(from.id))
  return withCaseFiles(left, files.map(({ id, name, size, digest, isTold }) => ({ id, name, bytes: size, digest, isTold })))
}
