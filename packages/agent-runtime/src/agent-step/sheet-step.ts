/**
 * The tools with which an agent puts something beside a chat (TLK-1, docs/agents/sheets.md): "show-sheet" makes a sheet or its next version, "read-sheet"
 * gives what stands in one. The numbers of a table and of a chart are taken by a program out of what the run has read, so no model writes one down. A sheet
 * belongs to the conversation and changes nothing outside, so like a file it does not go through the gateway; the stops, the checks of the content and the
 * record hold for it here.
 */
import { figuresNotIn } from '@nexgile/agent-spec/claims'
import { startOf } from '@nexgile/agent-spec/cut'
import {
  CHART_FORMS, type Chart, type ChartForm, coloursOf, type DataOrder, hasText, linesOf, PERIODS, SHEET_COLOURS, SHEET_LIMITS, type SheetColour, type SheetContent, type SheetData, type SheetKind, takeData, textOfSheet, together, type TypedTable, typedData, viewOf, WAYS_OF_COUNTING,
} from '@nexgile/agent-spec/sheets'
import { noteEvent, saysSomething } from '../content-checks/note.ts'
import { type Actor, type AskedAsHelper, callersOf, type ContentAbout, type ContentChecks, type ContentRequest, type DurableContext, type Json, type JsonObject, NotNow, notNowPauseMs, type RunRecord, type RunScope, type Stops } from '../contracts/index.ts'
import { aboutData, isTooLargeSheet, textsOfSheet, whyNoChart, withChecked } from '../sheets/content.ts'
import { drawDiagram, type DrawsDiagrams } from '../sheets/diagram.ts'
import { cleanPage, saysSomething as showsSomething } from '../sheets/page.ts'
import type { KeptVersion, OpenSheet, SheetThere, TalkSheets } from '../sheets/types.ts'
import { untilContinued } from '../stops/waiting.ts'
import { whyAnswerHeld } from './content-step.ts'
import { markAsData, MAX_TOOL_TEXT, wholeCharacters } from './data-text.ts'
import type { Source } from './sources.ts'
import { TOOL_OPTIONS } from './steps.ts'
import type { ToolOutcome } from './tool-step.ts'

export const SHOW_SHEET = 'show-sheet'
export const READ_SHEET = 'read-sheet'

const IS: Readonly<Record<SheetKind, string>> = {
  page: 'a page in HTML with its own styles, and without scripts, forms, links to the outside and pictures from the outside',
  chart: 'a chart of numbers that you have read',
  table: 'a table that people sort and filter',
  document: 'a text as Markdown, such as a report or a letter',
  diagram: 'a diagram, written as Mermaid: graph, sequenceDiagram, stateDiagram-v2, classDiagram or erDiagram',
  picture: 'a picture that lies with this conversation',
  code: 'a text of code, or of a file such as JSON',
}
const TEXTS = (kinds: readonly SheetKind[]): SheetKind[] => kinds.filter(hasText)
const DATA = (kinds: readonly SheetKind[]): SheetKind[] => kinds.filter((kind) => kind === 'chart' || kind === 'table')
const orOf = (kinds: readonly string[]): string => kinds.map((kind) => `"${kind}"`).join(' or ')
const MOST_PARTS = 12

const title = { type: 'string', minLength: 1, maxLength: SHEET_LIMITS.title, pattern: '\\S' }
const field = { type: 'string', minLength: 1, maxLength: 200 }

/** The tool that puts something beside the chat. */
export function showTool(kinds: readonly SheetKind[]): { description: string; input: JsonObject } {
  const [texts, data] = [TEXTS(kinds), DATA(kinds)]
  const properties: JsonObject = {
    sheet: { type: 'integer', minimum: 1, description: 'The number of a sheet that is there, to make its next version. Leave it out for a new sheet.' },
    version: { type: 'integer', minimum: 1, description: 'The version from which the next one is made. Leave it out for the one that the person has open.' },
    kind: { type: 'string', enum: [...kinds], description: `For a new sheet: ${kinds.map((kind) => `"${kind}" is ${IS[kind]}`).join('; ')}.` },
    title: { ...title, description: 'What stands above it: a few words that say what is to be seen.' },
    ...(texts.length > 0 && {
      text: { type: 'string', minLength: 1, maxLength: SHEET_LIMITS.bytes, pattern: '\\S', description: `The whole text of ${orOf(texts)}.` },
      edits: {
        type: 'array', minItems: 1, maxItems: 100, description: `Changes in the text of ${orOf(texts)} that is there, in place of the whole text.`,
        items: { type: 'object', properties: { find: { type: 'string', minLength: 1, description: 'A part of the text, letter by letter. It has to be there exactly once.' }, replace: { type: 'string', description: 'What stands there now.' } }, required: ['find', 'replace'], additionalProperties: false },
      },
    }),
    ...(kinds.includes('code') && { language: { type: 'string', maxLength: 40, description: 'Of "code": in which language it is, such as "json".' } }),
    ...(kinds.includes('picture') && { file: { type: 'string', minLength: 1, maxLength: 200, description: 'Of "picture": the number of the file.' }, shows: { type: 'string', minLength: 1, maxLength: 1_000, description: 'Of "picture": what is to be seen on it, for somebody who cannot see it.' } }),
    ...(data.length > 0 && {
      data: {
        type: 'array', minItems: 1, maxItems: MOST_PARTS,
        description: `Of ${orOf(data)}: where the numbers come from. A program takes them from there. Several parts with the same columns become one table. Leave it out to keep the numbers that are there.`,
        items: {
          type: 'object',
          properties: {
            source: { type: 'integer', minimum: 1, description: 'The number of the source that you have read: 3 for [source 3].' },
            rows: { ...field, description: 'The way to the list in the answer, such as "result.items". Only when the answer has several lists.' },
            columns: {
              type: 'array', minItems: 1, maxItems: SHEET_LIMITS.columns,
              items: {
                type: 'object',
                properties: {
                  title: { ...title, description: 'What stands above the column.' },
                  field: { ...field, description: 'The name of the field in an entry: "amount", or "customer.name". In rows of a workbook: the name of the column in the first row that was read.' },
                  by: { type: 'string', enum: [...PERIODS], description: 'Puts days and moments together.' },
                  how: { type: 'string', enum: [...WAYS_OF_COUNTING], description: 'What a program works out of all entries that have the same in the other columns. "count" needs no field.' },
                  unit: { type: 'string', maxLength: 40, description: 'Such as EUR, kg or %.' },
                },
                required: ['title'], additionalProperties: false,
              },
            },
            split: { ...field, description: 'A field: each of its values gets a column of its own, such as one for each product. Needs a column with "how".' },
            only: { type: 'array', minItems: 1, maxItems: 10, description: 'Only entries that have one of these values.', items: { type: 'object', properties: { field, is: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'string', maxLength: 200 } } }, required: ['field', 'is'], additionalProperties: false } },
            sort: { type: 'object', properties: { column: { ...title, description: 'The title of a column.' }, down: { type: 'boolean', description: 'The largest first.' } }, required: ['column'], additionalProperties: false },
            first: { type: 'integer', minimum: 1, maximum: SHEET_LIMITS.rows, description: 'Only so many lines.' },
            values: {
              type: 'array', maxItems: 500, items: { type: 'array', maxItems: SHEET_LIMITS.columns, items: { type: ['string', 'number', 'null'] } },
              description: 'Only when the numbers stand in a text and in no list: the lines themselves, with a cell for each column, in place of "source" and "field". Each number is compared with what you have read.',
            },
          },
          required: ['columns'], additionalProperties: false,
        },
      },
      add: { type: 'boolean', description: 'True: the lines of "data" go to those that are there, and one with the same names takes the place of the old one.' },
    }),
    ...(kinds.includes('chart') && {
      chart: {
        type: 'object', description: 'How a "chart" looks. For a next version, only what changes.',
        properties: {
          form: { type: 'string', enum: [...CHART_FORMS], description: '"columns" to compare months, "bars" for long names, "line" or "area" for many days, "pie" for the parts of one whole, "points" for two numbers against each other.' },
          along: { ...title, description: 'The column along the axis. Left out: the first one without numbers.' },
          show: { type: 'array', minItems: 1, maxItems: SHEET_LIMITS.lines, items: title, description: 'The columns that are drawn. Left out: all with numbers.' },
          stacked: { type: 'boolean' },
          numbers: { type: 'boolean', description: 'Whether each number is written at its place.' },
          colours: { type: 'object', description: 'A colour for a column, or in a pie for a piece: {"Lamps": "blue"}. What was there before keeps its colour by itself.', additionalProperties: { type: 'string', enum: [...SHEET_COLOURS] } },
        },
        additionalProperties: false,
      },
    }),
  }
  return {
    description: `Puts a sheet beside the chat, where the person sees it at once, or makes its next version: ${kinds.map((kind) => `"${kind}"`).join(', ')}. The versions before stay. It changes nothing in any business system.`,
    input: { type: 'object', properties, additionalProperties: false },
  }
}

export const READ_TOOL: { description: string; input: JsonObject } = {
  description: 'Gives what stands in a sheet beside the chat: its whole text, or the lines of its table, with what people have changed by hand. It changes nothing.',
  input: {
    type: 'object',
    properties: {
      sheet: { type: 'integer', minimum: 1, description: 'The number of the sheet.' },
      version: { type: 'integer', minimum: 1, description: 'Left out: the one that the person has open, or else the newest one.' },
      seen: { type: 'boolean', description: 'True: of a table, only the lines that the person sees now, in their order.' },
      from: { type: 'integer', minimum: 1, description: 'For a long one: the line with which to go on. The answer before says which one.' },
    },
    required: ['sheet'], additionalProperties: false,
  },
}

/** What the instructions say to an agent that has these tools. */
export function sheetRules({ shows, reads }: { shows: string; reads: string }, kinds: readonly SheetKind[]): string {
  const data = DATA(kinds)
  return [
    `# Beside the chat\n\nBeside the chat there is room for sheets that the person sees next to your answer. "${shows}" puts one there, and "${reads}" tells you what stands in one.`,
    [
      `- Use a sheet for what people want to look at, change or take along: ${kinds.map((kind) => IS[kind].replace(/^an? /, '').replace(/,.*$/, '')).join(', ')}. A short answer needs none.`,
      '- Say in your answer in one or two sentences what is to be seen there. Do not repeat what stands in it, and write no link to it.',
      `- When somebody wants something changed, make the next version of the same sheet: "${shows}" with its number, and only with what changes. A new sheet is for something new.`,
      ...(data.length > 0 ? [`- Never write numbers into ${data.map((kind) => `a ${kind}`).join(' or ')} yourself: name the source and its fields, and a program takes them. Read first what is missing, such as one more month.`] : []),
      '- People can change a sheet by hand. You are told so, and what they have written stays, unless they ask for something else.',
      '- When something could not be shown, say so. Never say that something stands beside the chat when no tool has said so.',
    ].join('\n'),
  ].join('\n\n')
}

/** What stands beside the chat when a message comes, for the model: behind the words of the person, as data. */
export function tellSheets({ there, open }: Pick<TalkSheets, 'there' | 'open'>): string {
  const lines = there.map((one) => `${one.sheet}. ${nameOf(one.title)}: ${one.kind}${one.form ? ` (${one.form})` : ''}, version ${one.version}${one.by === 'person' ? ', which the person has made by hand' : ''}${one.lines === undefined ? '' : `, ${one.lines} ${one.lines === 1 ? 'line' : 'lines'}`}`)
  const now = open === undefined ? '' : `\n\nThe person has sheet ${open.sheet} open now, version ${open.version}.${open.about === '' ? '' : `\n${open.about}`}`
  return `These sheets stand beside the chat:\n\n${markAsData('sheets beside the chat', `${lines.join('\n')}${now}`)}`
}
const nameOf = (name: string | null): string => (name === null ? 'without a title' : `"${name}"`)

export interface ShowInput {
  sheet?: number
  version?: number
  kind?: SheetKind
  title?: string
  text?: string
  edits?: Array<{ find: string; replace: string }>
  language?: string
  file?: string
  shows?: string
  data?: DataPart[]
  add?: boolean
  chart?: { form?: ChartForm; along?: string; show?: string[]; stacked?: boolean; numbers?: boolean; colours?: Record<string, SheetColour> }
}
type DataPart = Omit<DataOrder, 'columns'> & { source?: number; columns: Array<DataOrder['columns'][number]>; values?: TypedTable['rows'] }

/** What a source of the answer is, and where it was read, as people call it. */
export type SheetSourceOf = (number: number) => (Pick<Source, 'title' | 'receipt' | 'tool'> & { place: string | null }) | null

export interface ShowCall extends AskedAsHelper {
  ctx: DurableContext
  sheets: TalkSheets
  kinds: readonly SheetKind[]
  content: ContentChecks
  record: RunRecord
  stops: Stops
  scope: RunScope
  actor: Actor
  workflowId: string
  agentId: string
  step: string
  /** Unique in the run, and the key of the durable steps. */
  key: string
  input: JsonObject
  /** The versions that this answer has made already: they are newer than what the person has open. */
  made: ReadonlyMap<number, number>
  sourceOf: SheetSourceOf
  /** All that the agent was told: a number that it types itself has to stand there. */
  told: readonly string[]
  /** A diagram of this answer could not be drawn before: this one is shown with its text, whatever becomes of it. */
  hasFailed: boolean
  timeZone: string
  forChecks: { about: ContentAbout } & Pick<ContentRequest, 'modelLabels'>
  /** What was read for it: an answer that rests on the sheet rests on it too. */
  rests: readonly string[]
  until: Date | null
  draw?: DrawsDiagrams
}

type Place = { sheet: number; version: number }
export interface Shown {
  outcome: ToolOutcome
  /** Null: nothing new is there. */
  made: Place | null
  /** It was a diagram, and it could not be drawn. */
  isUndrawn: boolean
}
type Tried = { is: 'over'; text: string; isError: boolean; made: Shown['made']; /** What the person looks at now. */ sheet: Place | null; title: string | null; isUndrawn?: true; ms: number } | { is: 'stopped'; stopId: string } | { is: 'away'; message: string }

const LONGEST_AWAY_MS = 300_000

export async function showSheet(call: ShowCall): Promise<Shown> {
  const { ctx, key, until } = call
  const not = (why: string): Shown => ({ outcome: { kind: 'told', text: `Nothing was put beside the chat. ${why}`, isError: true, receipt: null, ms: 0 }, made: null, isUndrawn: false })
  let awayMs = 0
  let isAgain = false
  for (let round = 1, away = 0; ; round++) {
    const tried = (await ctx.step(round === 1 ? key : `${key}/again-${round}`, async (_attempt, signal) => (await once(call, isAgain, signal)) as unknown as Json, TOOL_OPTIONS)) as unknown as Tried
    if (tried.is === 'over') return { outcome: { kind: 'told', text: tried.text, isError: tried.isError, receipt: null, ms: tried.ms, ...(tried.title !== null && { title: tried.title }), ...(tried.sheet !== null && { sheet: tried.sheet }) }, made: tried.made, isUndrawn: tried.isUndrawn === true }
    isAgain = tried.is === 'stopped'
    if (tried.is === 'stopped') await untilContinued(ctx, tried.stopId, key, until)
    else {
      if (awayMs >= LONGEST_AWAY_MS) return not(tried.message)
      const pauseMs = notNowPauseMs(++away)
      awayMs += pauseMs
      const next = new Date(ctx.now().getTime() + pauseMs)
      await ctx.sleepUntil(until !== null && until < next ? until : next)
    }
    if (until !== null && ctx.now() >= until) return not('The time of the run was over.')
  }
}

/** All of it is one durable step: the same call makes the same version, so nothing is there twice after a restart. */
async function once(call: ShowCall, isAgain: boolean, signal: AbortSignal): Promise<Tried> {
  const { sheets, content: checks, record, stops, scope, actor, workflowId, agentId, step, key, forChecks, rests, hasFailed, draw = drawDiagram } = call
  const input = call.input as ShowInput
  const started = performance.now()
  const over = (text: string, more: Partial<Extract<Tried, { is: 'over' }>> = {}): Tried => ({ is: 'over', text, isError: false, made: null, sheet: null, title: null, ms: Math.round(performance.now() - started), ...more })
  const not = (why: string, more: Partial<Extract<Tried, { is: 'over' }>> = {}): Tried => over(`Nothing was put beside the chat. ${why}`, { isError: true, ...more })
  for (const agent of [agentId, ...callersOf(call)]) {
    const stop = await stops.covering({ areaId: scope.areaId, runId: scope.runId, workflowId, agentId: agent }, { scope, step: key, again: isAgain })
    if (stop) return { is: 'stopped', stopId: stop.stopId }
  }
  try {
    const base = await baseOf(call, input)
    if ('why' in base) return not(base.why)
    const wanted = await contentOf(call, input, base.from)
    if ('why' in wanted) return not(wanted.why)
    const title = input.title?.trim() || (base.from?.title ?? null)
    const large = isTooLargeSheet(wanted.content)
    if (large !== null) return not(large)
    // a person reads it, so all that stands in it is looked at as an answer to a person is
    const given = textsOfSheet(title, wanted.content)
    const { value: checked, ...note } = await checks.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'to_system', value: given, forPerson: true, ...forChecks }, signal)
    if (saysSomething(note)) await record.append({ scope, actor, ...noteEvent(key, 'to_system', note) })
    const held = whyAnswerHeld(note, 'file')
    if (held !== null) return not(`${held.replace(/^The file/, 'The sheet')} Make it without that.`)
    const clean = withChecked(title, wanted.content, given, checked)
    if (clean === null) return not('Something that the area hides stands in the page in pieces. Write it in one piece, or leave it out.')
    let { content } = clean
    let undrawn: string | null = null
    if (content.kind === 'diagram') {
      const drawn = await draw(content.text, signal)
      if ('problem' in drawn) {
        undrawn = drawn.problem
        if (!hasFailed) return not(`The diagram could not be drawn. ${undrawn} Repair its text and try once more.`, { isUndrawn: true })
      }
      content = 'problem' in drawn ? { ...content, drawn: null, problem: drawn.problem } : { ...content, drawn: drawn.drawn, problem: null }
    }
    if (content.kind === 'chart') {
      const why = whyNoChart(content)
      if (why !== null) return not(why)
    }
    if (base.from && base.from.title === clean.title && Bun.deepEquals(base.from.content, content)) return over(`Sheet ${base.from.sheet} looks like that already in version ${base.from.version}, so there is no new one.`, { title: clean.title, sheet: { sheet: base.from.sheet, version: base.from.version } })
    const kept = await sheets.keep({ sheet: base.from?.sheet ?? null, basedOn: base.from?.version ?? null, title: clean.title, content, key, rests })
    if (kept.kind === 'refused') return not(kept.message)
    const { sheet, version, digest, size } = kept
    await record.append({ scope, eventKey: `sheet.made:${key}`, actor, event: { type: 'sheet.made', v: 1, step: step.replace(/\/attempt-\d+$/, ''), sheet, version, kind: content.kind, basedOn: base.from?.version ?? null, size, digest } })
    return over(tellMade(sheet, version, base.from, clean.title, content, undrawn), { made: { sheet, version }, sheet: { sheet, version }, title: clean.title, ...(undrawn !== null && { isUndrawn: true }) })
  } catch (error) {
    if (NotNow.is(error)) return { is: 'away', message: (error as Error).message }
    throw error
  }
}

function tellMade(sheet: number, version: number, from: KeptVersion | null, title: string | null, content: SheetContent, undrawn: string | null): string {
  const about = content.kind === 'chart' || content.kind === 'table' ? aboutData(content.data, undefined) : content.kind === 'page' && content.refused.length > 0 ? tellRefused(content.refused) : ''
  return [
    `Sheet ${sheet} stands beside the chat now, in version ${version}${from ? `, made from version ${from.version}` : ''}.${title === null ? '' : ' The person sees its title.'}`,
    ...(undrawn === null ? [] : [`It could not be drawn, so the person sees its text and why: ${undrawn}`]),
    ...(about === '' ? [] : [content.kind === 'page' ? about : markAsData(`sheet ${sheet}`, about)]),
  ].join('\n')
}
const tellRefused = (refused: Extract<SheetContent, { kind: 'page' }>['refused']): string =>
  `A page beside the chat is closed: it runs nothing and gets nothing from outside. This was taken out of it:\n${markAsData('taken out of the page', refused.slice(0, 20).map(({ what, text, times }) => `${what}: ${text}${times > 1 ? ` (${times} times)` : ''}`).join('\n'))}`

/** The version from which the next one is made: the one that is asked for, the one that this answer has just made, the one that the person has open, or the newest. */
async function baseOf({ sheets, made }: Pick<ShowCall, 'sheets' | 'made'>, { sheet, version }: ShowInput): Promise<{ from: KeptVersion | null } | { why: string }> {
  if (sheet === undefined) return version === undefined ? { from: null } : { why: 'Say in "sheet" which sheet has this version.' }
  const at = version ?? made.get(sheet) ?? (sheets.open?.sheet === sheet ? sheets.open.version : undefined)
  const from = await sheets.read(sheet, at)
  return from ? { from } : { why: `There is no sheet ${sheet}${at === undefined ? '' : ` with a version ${at}`}.${thereOf(sheets.there)}` }
}
const thereOf = (there: readonly SheetThere[]): string => (there.length === 0 ? ' No sheet is there yet: leave out "sheet" to make the first one.' : ` There are: ${there.map(({ sheet, version }) => `${sheet} (up to version ${version})`).join(', ')}.`)

async function contentOf(call: ShowCall, input: ShowInput, from: KeptVersion | null): Promise<{ content: SheetContent } | { why: string }> {
  const { kinds, sheets } = call
  const kind = input.kind ?? from?.kind
  if (kind === undefined) return { why: 'Say in "kind" what the new sheet is.' }
  if (!kinds.includes(kind)) return { why: `You may show ${kinds.map((one) => `"${one}"`).join(', ')}.` }
  const before = from && (from.kind === kind || (isData(from.kind) && isData(kind))) ? from.content : null
  if (hasText(kind)) {
    if (input.data || input.chart) return { why: `A sheet of the kind "${kind}" has a "text", and neither "data" nor "chart".` }
    const text = newText(input, before && textOfSheet(before), kind)
    if (typeof text === 'object') return text
    if (kind === 'page') {
      const { html, refused } = cleanPage(text)
      if (!showsSomething(html)) return { why: 'Nothing of this page can be seen. It needs text, a table, a drawing or a picture as data.' }
      return { content: { kind, html, refused } }
    }
    if (kind === 'diagram') return text.length > SHEET_LIMITS.diagram ? { why: `The text of a diagram has at most ${SHEET_LIMITS.diagram} letters.` } : { content: { kind, text, drawn: null, problem: null } }
    if (kind === 'code') return { content: { kind, text, language: input.language?.trim() || (before?.kind === 'code' ? before.language : null) } }
    return { content: { kind, text } }
  }
  if (input.text !== undefined || input.edits) return { why: `A sheet of the kind "${kind}" has no "text".` }
  if (kind === 'picture') {
    const old = before?.kind === 'picture' ? before : null
    const file = input.file ?? old?.file
    if (file === undefined) return { why: 'Say in "file" which picture it is.' }
    const found = await sheets.picture(file)
    if (!found) return { why: `No picture with the number ${JSON.stringify(file)} lies with this conversation. The number stands in the answer of the tool that brought or made it.` }
    return { content: { kind, file, name: found.name, media: found.media, shows: input.shows?.trim() || old?.shows || found.name } }
  }
  const old = before && 'data' in before ? before : null
  const data = await dataOf(call, input, old?.data ?? null)
  if ('why' in data) return data
  if (kind === 'table') return { content: { kind, data: data.data } }
  const chart = chartOf(input.chart ?? {}, old?.kind === 'chart' ? old : null, data.data)
  return 'why' in chart ? chart : { content: { kind, data: data.data, chart } }
}
const isData = (kind: SheetKind): boolean => kind === 'chart' || kind === 'table'

function newText({ text, edits }: ShowInput, before: string | null, kind: SheetKind): string | { why: string } {
  if (text !== undefined && edits) return { why: 'Give the whole "text", or "edits" of the one that is there, and not both.' }
  if (text !== undefined) return text
  if (before === null) return { why: `A new sheet of the kind "${kind}" needs its "text".` }
  let now = before
  for (const [at, { find, replace }] of (edits ?? []).entries()) {
    const first = now.indexOf(find)
    if (first < 0) return { why: `The text of edit ${at + 1} does not stand in the sheet: ${JSON.stringify(startOf(find, 120))}. Read the sheet, and copy the part letter by letter.` }
    if (now.indexOf(find, first + 1) >= 0) return { why: `The text of edit ${at + 1} stands in the sheet several times: ${JSON.stringify(startOf(find, 120))}. Take a longer part.` }
    now = now.slice(0, first) + replace + now.slice(first + find.length)
  }
  return now.trim() === '' ? { why: 'Nothing would be left of the text.' } : now
}

async function dataOf({ sheets, sourceOf, told, timeZone }: ShowCall, { data: parts, add }: ShowInput, before: SheetData | null): Promise<{ data: SheetData } | { why: string }> {
  if (!parts) return before ? { data: before } : { why: 'Say in "data" where the numbers come from.' }
  if (add && !before) return { why: 'There are no lines yet to which these could go. Leave out "add".' }
  const all: { table: Pick<SheetData, 'columns' | 'rows' | 'leftOut'>; sources: SheetData['sources']; isTyped: boolean } = { table: before && add ? before : { columns: [], rows: [] }, sources: before && add ? [...before.sources] : [], isTyped: (add && before?.isTyped) || false }
  const numbers = [...new Set(parts.flatMap(({ source }) => (source === undefined ? [] : [source])))]
  const known = new Map(numbers.map((number) => [number, sourceOf(number)]))
  const lost = numbers.find((number) => known.get(number) == null)
  if (lost !== undefined) return { why: `There is no source ${lost}. The number stands behind the answer of each tool that you have used: [source 1].` }
  const answers = new Map(numbers.length === 0 ? [] : (await sheets.answers(numbers.map((number) => known.get(number)!.receipt))).map((answer, at) => [numbers[at]!, answer]))
  for (const [index, { source, values, columns, ...order }] of parts.entries()) {
    const which = parts.length === 1 ? '' : `Part ${index + 1} of the data: `
    let taken: ReturnType<typeof takeData>
    if (values) {
      taken = typedData({ columns: columns.map(({ title, unit }) => ({ title, unit })), rows: values })
      if (taken.ok) {
        const unread = figuresNotIn(taken.data.rows.map((row) => row.filter((_, at) => taken.ok && taken.data.columns[at]!.kind === 'number').join('\n')).join('\n'), told)
        if (unread.length > 0) return { why: `${which}nothing that you have read says ${unread.slice(0, 5).join(' or ')}. Take the numbers from a source, let a program work out what is missing, or leave it out.` }
        all.isTyped = true
      }
    } else {
      if (source === undefined) return { why: `${which}say in "source" what the numbers are taken from.` }
      const answer = answers.get(source)
      if (!answer) return { why: `${which}what source ${source} has said is not kept any more. Read it once more.` }
      taken = takeData(answer.output, { ...order, columns }, { timeZone })
    }
    if (!taken.ok) return { why: `${which}${taken.message}` }
    if (all.table.columns.length === 0) all.table = taken.data
    else {
      const both = together(all.table, taken.data)
      if (!both.ok) return { why: `${which}${both.message}` }
      const leftOut = (all.table.leftOut ?? 0) + (taken.data.leftOut ?? 0)
      all.table = { ...both.data, ...(leftOut > 0 && { leftOut }) }
    }
    if (source !== undefined) {
      const { title, receipt, place } = known.get(source)!
      if (!all.sources.some((one) => one.receipt === receipt)) all.sources.push({ title, place, at: answers.get(source)?.at ?? '', receipt, number: null })
    }
  }
  const { columns, rows, leftOut } = all.table
  const next: SheetData = { columns, rows, sources: all.sources.slice(-20), ...(leftOut && { leftOut }), ...(all.isTyped && { isTyped: true }) }
  // what a person has written into a cell stays, as long as the cell is there
  const hand = before?.byHand ? keptByHand(before.byHand, next) : []
  return { data: { ...next, ...(hand.length > 0 && { byHand: hand }) } }
}

function keptByHand(byHand: NonNullable<SheetData['byHand']>, next: SheetData): NonNullable<SheetData['byHand']> {
  const { byHand: there } = linesOf({ ...next, byHand })
  return [...there].map(([place, cell]) => {
    const [line, column] = place.split(':').map(Number) as [number, number]
    return { ...cell, was: next.rows[line]![column]! }
  })
}

function chartOf({ form, along, show, stacked, numbers, colours = {} }: NonNullable<ShowInput['chart']>, old: Extract<SheetContent, { kind: 'chart' }> | null, data: SheetData): Chart | { why: string } {
  const { columns } = data
  const before = old?.chart ?? null
  if (form === undefined && before === null) return { why: 'Say in "chart" which "form" it has.' }
  const has = (title: string): boolean => columns.some((column) => column.title === title)
  // with other numbers, what the version before said of its columns may mean nothing any more
  const [oldAlong, oldShow] = [before?.along, before?.show?.filter(has)]
  const [isStacked, withNumbers] = [stacked ?? before?.isStacked, numbers ?? before?.withNumbers]
  const axis = along ?? (oldAlong !== undefined && has(oldAlong) ? oldAlong : undefined)
  const shown = show ?? (oldShow?.length ? oldShow : undefined)
  const look: Chart = { form: form ?? before!.form, ...(axis !== undefined && { along: axis }), ...(shown && { show: shown }), ...(isStacked && { isStacked: true }), ...(withNumbers !== undefined && { withNumbers }) }
  const withColours = (all: Record<string, SheetColour>): Chart => ({ ...look, ...(Object.keys(all).length > 0 && { colours: all }) })
  if (!old) return withColours(colours)
  // a colour that somebody has chosen stays as long as its column or its piece is there
  const isThere = (name: string): boolean => has(name) || Object.hasOwn(coloursOf(data, look), name)
  const chosen: Record<string, SheetColour> = { ...Object.fromEntries(Object.entries(before!.colours ?? {}).filter(([name]) => isThere(name))), ...colours }
  // and nobody looks for the bulbs in another colour because the lamps are gone: what was there before keeps the one that it had
  const [taken, now] = [new Set(Object.values(colours)), coloursOf(data, withColours(chosen))]
  const same = Object.entries(coloursOf(old.data, old.chart)).filter(([name, colour]) => Object.hasOwn(now, name) && !Object.hasOwn(chosen, name) && !taken.has(colour))
  return withColours(same.some(([name, colour]) => now[name] !== colour) ? { ...Object.fromEntries(same), ...chosen } : chosen)
}

export interface ReadSheetCall {
  ctx: DurableContext
  sheets: TalkSheets
  key: string
  input: JsonObject
  made: ReadonlyMap<number, number>
}

const LINES_AT_ONCE = 500
/** What stands in a version. The checks of the content look at it on its way to the model, as at everything. */
export async function readSheet({ ctx, sheets, key, input, made }: ReadSheetCall): Promise<ToolOutcome> {
  const { sheet, version, seen = false, from = 1 } = input as { sheet: number; version?: number; seen?: boolean; from?: number }
  return (await ctx.step(key, async (): Promise<Json> => {
    const started = performance.now()
    const told = (text: string, isError = false, title: string | null = null, rests: readonly string[] = [], at?: Place): Json => ({ kind: 'told', text, isError, receipt: null, ms: Math.round(performance.now() - started), ...(at && { sheet: { ...at } }), ...(title !== null && { title }), ...(rests.length > 0 && { rests: [...rests] }) })
    const { open, there } = sheets
    const at = version ?? made.get(sheet) ?? (open?.sheet === sheet ? open.version : undefined)
    const found = await sheets.read(sheet, at)
    if (!found) return told(`There is no sheet ${sheet}${at === undefined ? '' : ` with a version ${at}`}.${thereOf(there)}`, true)
    const { content, title, rests } = found
    const name = `sheet ${sheet}, version ${found.version}`
    const view = seen && open?.sheet === sheet && open.version === found.version ? open : undefined
    if (seen && !view?.view && content.kind === 'table') return told(`The person has not filtered or sorted version ${found.version} of sheet ${sheet}: they see all of it. Leave out "seen".`, true, title)
    const text = textIn(content, { from, looks: view })
    return told(text === null ? `Sheet ${sheet} ends before line ${from}.` : markAsData(name, `${title === null ? '' : `Title: ${title}\n`}${text}`), text === null, title, rests, { sheet, version: found.version })
  }, TOOL_OPTIONS)) as unknown as ToolOutcome
}

function textIn(content: SheetContent, { from, looks }: { from: number; looks: Pick<OpenSheet, 'view' | 'lines'> | undefined }): string | null {
  if (content.kind === 'picture') return `A picture: the file ${content.file}, "${content.name}". It shows: ${content.shows}`
  if (content.kind === 'chart' || content.kind === 'table') {
    const { data } = content
    const { rows } = linesOf(data)
    const { view } = looks ?? {}
    const lines = looks?.lines ?? (view ? viewOf(data, view) : rows.map((_, at) => at))
    if (from > Math.max(1, lines.length)) return null
    const some = lines.slice(from - 1, from - 1 + LINES_AT_ONCE)
    const written: string[] = []
    let size = 0
    for (const line of some) {
      const text = JSON.stringify(rows[line])
      size += text.length + 1
      if (size > MAX_TOOL_TEXT && written.length > 0) break
      written.push(text)
    }
    const next = from + written.length
    return [
      aboutData(data, view, looks?.lines), ...(content.kind === 'chart' ? [`It is drawn as: ${JSON.stringify(content.chart)}`] : []),
      ...(data.sources.length > 0 ? [`Its numbers come from: ${data.sources.map((source) => `${source.title}${source.place ? ` in ${source.place}` : ''}, read at ${source.at}`).join('; ')}.`] : []),
      `Lines ${lines.length === 0 ? 0 : from} to ${next - 1} of ${lines.length}:`, JSON.stringify(data.columns.map(({ title }) => title)), ...written, ...(next <= lines.length ? [`[More lines are there. Go on with "from": ${next}.]`] : []),
    ].join('\n')
  }
  const lines = textOfSheet(content)!.split('\n')
  if (from > lines.length) return null
  let text = ''
  let next = from
  for (; next <= lines.length; next++) {
    const line = lines[next - 1]!
    if (text !== '' && text.length + line.length + 1 > MAX_TOOL_TEXT) break
    text += `${text === '' ? '' : '\n'}${line}`
  }
  // a page can be one line of a megabyte
  const isCut = text.length > MAX_TOOL_TEXT
  return `${isCut ? wholeCharacters(text.slice(0, MAX_TOOL_TEXT), 'end') : text}${isCut ? '\n[This line is longer, and the rest of it is not shown here.]' : ''}${next <= lines.length ? `\n[There is more. Go on with "from": ${next}.]` : ''}${content.kind === 'diagram' && content.problem !== null ? `\n[It could not be drawn: ${content.problem}]` : ''}`
}
