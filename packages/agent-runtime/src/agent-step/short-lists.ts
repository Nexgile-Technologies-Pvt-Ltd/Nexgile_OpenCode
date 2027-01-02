/**
 * Long lists in a short form for the model (STP-4, docs/agents/short-lists.md). The step keeps every message as it was: JSON, as the record, the
 * quotes and the sources know it. Only what leaves for the model is written shorter, and only after the content checks have looked at it: they find
 * a value by the name of its field beside it, so what they hide in the JSON is hidden in the short form as well.
 */
import { aboutTokens } from '@nexgile/agent-spec/always-read'
import { type ListForm, type ListPlace, listFormAt, type Lists } from '@nexgile/agent-spec/schema'
import { columnsOf, NoShortForm, writeShort } from '@nexgile/agent-spec/short-table'
import { signsIn } from '../content-checks/signs.ts'
import type { Json, ModelRequest } from '../contracts/index.ts'
import { MAX_TOOL_TEXT, markAsData, shorten } from './data-text.ts'
import type { KnowledgeEntry } from './prompt.ts'

/** With `itself`, a list has to have more entries than this. */
export const FEW_ROWS = 10

/** So many names of fields are kept of one text. */
const MOST_NAMES = 100

/** A text with a list in it, as it went to a model. There is no value of the list in it. */
export interface SentList {
  place: Exclude<ListPlace, 'answer'>
  /** What it is, as its mark says it: `input`, `read list-invoices`, or `rule approval-limit` of the package. */
  source: string
  /** What the agent says about lists at this place: where it wants JSON, nothing is looked at. */
  setting: Exclude<ListForm, 'json'>
  /** Of its longest list. */
  rows: number
  form: 'json' | 'table'
  /** Of the text that went out, and of the same as JSON. Counted here, and not by the vendor. */
  tokens: number
  asJson: number
  /** The names of its fields as they came, because the record keeps values in another order. */
  names: string[]
}

export interface SentRequest {
  request: ModelRequest
  lists: SentList[]
}

/** Whether anything that this agent reads can be in the short form. */
export const readsShort = (lists: Lists | undefined): boolean => (['input', 'tools', 'knowledge'] as const).some((place) => listFormAt(lists, place) !== 'json')

/** What a step says that it gets, in the words of `markAsData`. A file, a page of the web and what a program printed stay as they are, whatever stands in them. */
const OF_THE_STEP = /^(?:input|memory|values for .+|(?:read|action|helper|rule) .+)$/
const BLOCK = /<(data-[0-9a-f]{16}) source="([^"]*)">\n([\s\S]*?)\n<\/\1>/g

/** Writes the lists of one step as its agent wants them. */
export class ShortLists {
  /** What came of each text in the last call: every call sends all of them again. */
  private known = new Map<string, Other | null>()

  /** `knowledge`: what the instructions hold of the package. */
  constructor(
    private readonly lists: Lists,
    private readonly knowledge: readonly Pick<KnowledgeEntry, 'kind' | 'id' | 'title'>[] = [],
  ) {}

  /** The request with its lists as the agent wants them. Its other texts stay as they are, and so do all that hold no list. */
  sent(request: ModelRequest): SentRequest {
    const sent: SentList[] = []
    const now = new Map<string, Other | null>()
    const shortOfThis = (text: string, form: SentList['setting']): Other | null => {
      const key = `${form} ${text}`
      const other = this.known.has(key) ? this.known.get(key)! : shortOf(text, form)
      now.set(key, other)
      return other
    }
    const messages = request.messages.map((message) => {
      if (message.role === 'assistant') return message
      const place = message.role === 'tool' ? 'tools' : 'input'
      const form = listFormAt(this.lists, place)
      const text = form === 'json' ? message.text : inBlocks(message.text, (source, inside) => {
        const other = shortOfThis(inside, form)
        if (other) sent.push({ place, source, setting: form, ...other.about })
        return other
      })
      return text === message.text ? message : { ...message, text }
    })
    const form = listFormAt(this.lists, 'knowledge')
    const { instructions: given, shared } = request
    // the entries of the package stand in what is the same for every question
    const same = form === 'json' ? given.slice(0, shared) : this.inInstructions(given.slice(0, shared), (source, entry) => {
      const other = shortOfThis(entry, form)
      if (other) sent.push({ place: 'knowledge', source, setting: form, ...other.about })
      return other
    })
    this.known = now
    return { request: { ...request, instructions: `${same}${shared === undefined ? '' : given.slice(shared)}`, ...(shared !== undefined && { shared: same.length }), messages }, lists: sent }
  }

  /** Each object and rule of the package stands behind a heading of its own. */
  private inInstructions(text: string, write: Write): string {
    let said = text
    for (const { kind, id, title } of this.knowledge) {
      const heading = `\n\n## ${title} (${id})\n\n`
      const at = said.lastIndexOf(heading)
      if (at < 0) continue
      const from = at + heading.length
      const end = endOfEntry(said, from)
      const other = end === null ? null : write(`${kind} ${id}`, said.slice(from, end))
      if (other) said = said.slice(0, from) + other.text + said.slice(end!)
    }
    return said
  }
}

type Write = (source: string, text: string) => Other | null

function inBlocks(text: string, write: Write): string {
  // a block inside of another one is a part of that text
  return text.replace(BLOCK, (whole, _tag: string, source: string, inside: string) => {
    if (!OF_THE_STEP.test(source)) return whole
    const other = write(source, inside)
    // it was kept whole because its short form was short enough (`fitsShort`), and now it cannot have it
    const isWhole = other?.about.form !== 'table' && inside.length > MAX_TOOL_TEXT && readWritten(inside) !== undefined
    const said = isWhole ? shorten(inside).text : (other?.text ?? inside)
    return said === inside ? whole : markAsData(source, said)
  })
}

/** Whether a long answer of a tool goes to the model whole, because it is short enough in its short form. */
export function fitsShort(output: Json, lists: Lists | undefined): boolean {
  const form = listFormAt(lists, 'tools')
  const other = form === 'json' ? null : shortOf(JSON.stringify(output, null, 2), form)
  return other !== null && other.about.form === 'table' && other.text.length <= MAX_TOOL_TEXT
}

/** JSON of ours with two spaces for each level ends at the first line that has only its last bracket. */
function endOfEntry(text: string, from: number): number | null {
  const last = text[from] === '{' ? '\n}' : text[from] === '[' ? '\n]' : null
  const at = last === null ? -1 : text.indexOf(last, from)
  return at < 0 ? null : at + 2
}

interface Other {
  text: string
  about: Pick<SentList, 'rows' | 'form' | 'tokens' | 'asJson' | 'names'>
}

/** Null: there is no list in it that could stand in a table, or it is no JSON that this program has written. */
function shortOf(text: string, form: ListForm): Other | null {
  const value = readWritten(text)
  const rows = value === undefined ? 0 : longestTable(value)
  if (rows === 0) return null
  let short: string
  try {
    short = writeShort(value!)
  } catch (error) {
    if (error instanceof NoShortForm) return null
    throw error
  }
  const [asJson, tokens] = [aboutTokens(text), aboutTokens(short)]
  const isShort = form === 'table' || (rows > FEW_ROWS && tokens < asJson && short.length < text.length)
  return { text: isShort ? short : text, about: { rows, form: isShort ? 'table' : 'json', tokens: isShort ? tokens : asJson, asJson, names: namesIn(value!) } }
}

function namesIn(value: Json): string[] {
  const names = new Set<string>()
  const walk = (at: Json): void => {
    if (typeof at !== 'object' || at === null) return
    for (const [name, inside] of Object.entries(at)) {
      if (!Array.isArray(at) && names.size < MOST_NAMES && name.length <= 200) names.add(name)
      walk(inside)
    }
  }
  walk(value)
  return [...names]
}

/** So many entries has the longest list that can stand in a table. 0: there is none. */
function longestTable(value: Json): number {
  if (typeof value !== 'object' || value === null) return 0
  const inside = Object.values(value).reduce<number>((most, one) => Math.max(most, longestTable(one)), 0)
  return Array.isArray(value) && value.length > inside && columnsOf(value) !== null ? value.length : inside
}

/**
 * JSON that this program has written, and nothing else: read and written again, it has to be the same text. So nothing gets lost, such as the digits
 * of a long number in a text from outside. A number that the content checks have hidden stands there as a sign without quotes, and gets them.
 */
function readWritten(text: string): Json | undefined {
  if (!/^[[{]/.test(text)) return undefined
  const quoted = withQuotedSigns(text)
  try {
    const value = JSON.parse(quoted) as Json
    return JSON.stringify(value, null, 2) === quoted || JSON.stringify(value) === quoted ? value : undefined
  } catch {
    return undefined
  }
}

function withQuotedSigns(text: string): string {
  const signs = signsIn(text)
  if (signs.length === 0) return text
  let said = ''
  let at = 0
  let isInside = false
  for (const { start, end } of signs) {
    for (; at < start; at++) {
      if (text[at] === '"') isInside = !isInside
      else if (text[at] === '\\' && isInside) said += text[at++]
      said += text[at] ?? ''
    }
    const sign = text.slice(start, end)
    said += isInside ? sign : JSON.stringify(sign)
    at = end
  }
  return said + text.slice(at)
}
