/**
 * What the searches of a run have found in documents that name customers, orders or products of the company map (USE-11, docs/agents/knowledge-facts.md, "Things of the company map"), out of the events
 * of the run. Who may not read the values of the run gets none of it: the events have them not. Pure.
 */
import type { Json, JsonObject, RunEvent } from '@nexgile/agent-runtime/contracts'
import type { RunEventView } from './types.ts'

/** A record of a source, as the answer of the search named it. */
export interface NamedRecord {
  /** What it is, in the words of the map: "Customer". */
  title: string
  /** Null: agents may not show the number. */
  key: string | null
  name: string | null
}
export interface PaperFound {
  title: string
  /** Where it stands. Empty: nobody knows. */
  address: string
  /** Where in it something was found, with a few of its own words. */
  places: Array<{ place: string; quote: string }>
  names: NamedRecord[]
  /** Names in it that fit several records, by what these are. */
  open: string[]
}
export interface PapersSearch {
  /** The number of the event with the answer. */
  event: number
  at: string
  /** The read of the package. */
  read: string
  /** The ids of the bases in which it searched. */
  bases: string[]
  /** Whose documents were asked for. Empty: no one's. */
  askedFor: NamedRecord[]
  papers: PaperFound[]
}

type Done = Extract<RunEvent, { type: 'action.done' }>
const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: Json | undefined): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)
const sameRecord = (a: NamedRecord, b: NamedRecord): boolean => a.title === b.title && a.key === b.key && a.name === b.name
function add(all: NamedRecord[], one: NamedRecord): void {
  if (!all.some((other) => sameRecord(one, other))) all.push(one)
}

/** So much of a part says what it is about, and nobody reads more in a line. */
const MOST_QUOTED = 90
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []
/** The sentence of a part that has most of the words that were searched, and of several the first one. */
export function quoteOf(text: string, asked: string): string {
  const wanted = new Set(wordsOf(asked))
  let best = ''
  let most = -1
  for (const one of text.split(/(?<=[.!?:;])\s+|\n+/u)) {
    const sentence = one.replaceAll(/^[\s#>*|-]+|\s+$/g, '')
    if (sentence === '') continue
    const hits = new Set(wordsOf(sentence).filter((word) => wanted.has(word))).size
    if (hits > most) [best, most] = [sentence, hits]
  }
  const said = best.replaceAll(/\s+/g, ' ')
  if (said.length <= MOST_QUOTED) return said.replace(/[.;:]$/, '')
  return `${said.slice(0, said.lastIndexOf(' ', MOST_QUOTED) > 40 ? said.lastIndexOf(' ', MOST_QUOTED) : MOST_QUOTED)} …`
}

/** Every text that the search was given, which can be a question and the number of a customer. */
const textsIn = (input: Json | undefined): string => (isObject(input) ? Object.values(input).flatMap((value) => textOf(value) ?? []).join(' ') : '')

export function papersOf(events: readonly RunEventView[]): PapersSearch[] {
  const asked = new Map<string, string>()
  const all: PapersSearch[] = []
  const reads = new Map<string, string>()
  for (const { number, at, event } of events) {
    if (event.type === 'action.asked') {
      asked.set(event.requestKey, textsIn(event.input))
      reads.set(event.requestKey, event.tool.id)
    } else if (event.type === 'action.done' && 'documents' in event && Array.isArray(event.output)) {
      const one = searchOf(event, event.output, asked.get(event.requestKey) ?? '')
      if (one) all.push({ ...one, event: number, at, read: reads.get(event.requestKey) ?? '' })
    }
  }
  return all
}

/** `knowledge/contracts/paper-001.md` is a document of the base "contracts". */
const baseOf = (page: string): string[] => /^knowledge\/([^/]+)\//.exec(page)?.slice(1, 2) ?? []

function searchOf({ documents }: Extract<Done, { documents: unknown }>, output: readonly Json[], question: string): Pick<PapersSearch, 'bases' | 'askedFor' | 'papers'> | null {
  const askedFor: NamedRecord[] = []
  const papers = new Map<string, PaperFound>()
  let hasNames = false
  for (const row of output) {
    if (!isObject(row) || !Array.isArray(row['about'])) continue
    const address = textOf(row['address']) ?? ''
    const title = textOf(row['title']) ?? documents.find((one) => one.address === address)?.title ?? ''
    const id = `${address}\n${title}`
    const paper = papers.get(id) ?? { title, address, places: [], names: [], open: [] }
    papers.set(id, paper)
    const text = textOf(row['text'])
    if (text !== null) paper.places.push({ place: textOf(row['place']) ?? '', quote: quoteOf(text, question) })
    for (const about of row['about']) {
      const what = isObject(about) ? textOf(about['title']) : null
      if (!isObject(about) || what === null) continue
      hasNames = true
      if (Array.isArray(about['may_be'])) {
        if (!paper.open.includes(what)) paper.open.push(what)
        continue
      }
      const record = { title: what, key: textOf(about['key']), name: textOf(about['name']) }
      add(paper.names, record)
      if (about['is_asked'] === true) add(askedFor, record)
    }
  }
  return hasNames ? { bases: [...new Set(documents.flatMap(({ page }) => baseOf(page)))], askedFor, papers: [...papers.values()] } : null
}
