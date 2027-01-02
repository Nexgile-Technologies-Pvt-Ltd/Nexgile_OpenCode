/**
 * arXiv: papers, their text and what is new in a subject. https://info.arxiv.org/help/api/user-manual.html
 *
 * It knows nobody and asks for one thing: one call at a time, and three seconds between two of them, from all machines together (`pace` of the
 * description). So a question here is as few calls as possible. Its answers are Atom, also when it says no, and at times it says how many papers there
 * are and gives none of them. That must never become "there is nothing".
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotReady } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { isText, mostOf, squeezed } from './common.ts'
import type { AppFunctions, AskedAnswer, ChoiceReaders, FunctionParts } from './index.ts'

type Asks = Pick<FunctionParts, 'ask'>
const DAY = 86_400_000
/** "Slices of at most 2000 at a time", and nothing behind the first 30,000. https://info.arxiv.org/help/api/user-manual.html#3112-start-and-max_results-paging */
const [MOST_AT_ONCE, MOST_IN_ALL] = [2_000, 30_000]
/** So many papers come when nobody says how many. */
const USUAL = 100
/** Some have several thousand. */
const MOST_AUTHORS = 30
const MOST_BYTES = 50 * 1024 * 1024

const half = () => new TypeError('There is only half an answer from arXiv.')
/** XML does not say whether something is a list of one. */
const many = (value: Json | undefined): Json[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value])
const textAt = (value: Json | undefined): string | undefined => (isText(value) ? squeezed(value) : isObject(value) && isText(value._text) ? squeezed(value._text) : undefined)
const some = (name: string, value: Json | undefined): JsonObject => (value === undefined ? {} : { [name]: value })

// ── What a paper is called ──────────────────────────────────────────

/** "2612.48948", "hep-th/9901001" and "math.GT/0309136", each with or without its version. https://info.arxiv.org/help/arxiv_identifier.html */
const NUMBER = String.raw`(\d{4}\.\d{4,5}|[a-z][a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v(\d{1,3}))?`
const PAPER = new RegExp(String.raw`^(?:arxiv:\s*|(?:https?:\/\/)?(?:(?:www|export)\.)?arxiv\.org\/(?:abs|pdf|html|ps|format)\/|(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/)?10\.48550\/arxiv\.)?${NUMBER}(?:\.pdf)?(?:[?#]\S*)?$`, 'i')
export function paperIn(value: Json | undefined): { paper: string; version: number | null } {
  const [, paper, version] = PAPER.exec(String(value ?? '').trim()) ?? []
  if (paper === undefined) throw new BadInput('A paper is named by its number at arXiv, such as 2612.48948 or hep-th/9901001, or by its address there.')
  // the older ones name the archive in small letters and its part in large ones: math.GT/0309136
  return { paper: paper.replace(/^([a-z-]+)(\.[a-z]{2})?\//i, (_, archive: string, of = '') => `${archive.toLowerCase()}${of.toUpperCase()}/`), version: version === undefined ? null : Number(version) }
}
const linkOf = (paper: string): string => `https://arxiv.org/abs/${paper}`

// ── A question ────────────────────────────────────────────────────

/** What means something in a question of arXiv, and nothing in words. */
const MEANS_SOMETHING = /["()[\]{}:^~\\/]+/g
const quoted = (words: string): string => `"${squeezed(words.replace(MEANS_SOMETHING, ' '))}"`
/** Every word has to be there, `"two together"` as they stand, and one with a minus before it must not be there. */
function wordsAsked(words: string): { wanted: string[]; unwanted: string[] } {
  const [wanted, unwanted]: [string[], string[]] = [[], []]
  // one quote too many is no reason to take the rest for one long name
  for (const [, minus, phrase, word] of words.matchAll(/(?<!\S)(-?)(?:"([^"]*)"|(\S+))/g)) {
    const text = quoted(phrase ?? word ?? '')
    if (/[\p{L}\p{N}]/u.test(text)) (minus === '-' ? unwanted : wanted).push(`all:${text}`)
  }
  return { wanted, unwanted }
}
/** "cs.AI" is a subject, and "cs" everything in computer science. */
function subjectsAsked(value: Json | undefined): string[] {
  const all = [...new Set(many(value).filter(isText).map((one) => one.trim()))]
  if (all.length === 0) return []
  const wrong = all.find((one) => !/^[a-z][a-z-]*(?:\.[a-z-]{2,10})?$/i.test(one))
  if (wrong !== undefined) throw new BadInput(`"${startOf(wrong, 60)}" is no subject of arXiv. They are named as cs.AI or hep-th. "List subjects" gives all of them.`)
  const asked = all.map((one) => (one.includes('.') || ALONE.has(one.toLowerCase()) ? `cat:${one}` : `(cat:${one} OR cat:${one}.*)`))
  return [asked.length === 1 ? asked[0]! : `(${asked.join(' OR ')})`]
}
/** Archives without parts. */
const ALONE = new Set(['gr-qc', 'hep-ex', 'hep-lat', 'hep-ph', 'hep-th', 'math-ph', 'nucl-ex', 'nucl-th', 'quant-ph'])
/** `202612280930`, in the time of Greenwich. */
const minuteOf = (at: number): string => new Date(at).toISOString().replace(/[-:T]/g, '').slice(0, 12)
function timesAsked({ since, until }: JsonObject, now: Date): string[] {
  if (!isText(since) && !isText(until)) return []
  const [from, to] = [isText(since) ? Date.parse(since) : Date.UTC(1991, 0), isText(until) ? Date.parse(until) : now.getTime() + DAY]
  if (from > to) throw new BadInput('"until" is before "since".')
  return [`submittedDate:[${minuteOf(from)} TO ${minuteOf(to)}]`]
}

type Order = 'relevance' | 'submittedDate' | 'lastUpdatedDate'
async function feedOf({ ask }: Asks, query: Record<string, string | number>): Promise<{ entries: JsonObject[]; total: number }> {
  const names = Object.keys(query)
  const { status, value } = await ask({ method: 'GET', path: '/query', query: Object.fromEntries(names.map((name) => [name, `\${input.${name}}`])) }, query, { asXml: true, takes: [400] })
  if (!isObject(value)) throw half()
  const entries = many(value.entry).filter(isObject)
  const [first] = entries
  // arXiv says a no as a paper with the name "Error"
  if (status === 400 || (first && !String(textAt(first.id)).includes('/abs/'))) throw new BadInput(`This question is none for arXiv: ${textAt(first?.summary) ?? 'it does not say why'}.`)
  const total = Number(textAt(value.totalResults))
  if (!Number.isSafeInteger(total)) throw half()
  return { entries, total }
}
/** So often the same place is asked when it is empty and must not be. */
const LOOKS = 3
async function papersOf(parts: Pick<FunctionParts, 'ask' | 'input' | 'limit' | 'note'>, search: string, order: Order): Promise<JsonObject> {
  const papers = new Map<string, JsonObject>()
  const most = Math.min(mostOf(parts, USUAL), MOST_IN_ALL)
  let isMore = false
  for (let [start, empty] = [0, 0]; start < most; ) {
    const { entries, total } = await feedOf(parts, { search_query: search, sortBy: order, sortOrder: 'descending', start, max_results: Math.min(most - start, MOST_AT_ONCE) })
    if (entries.length === 0 && start < Math.min(total, most)) {
      if (++empty === LOOKS) throw new NotReady(`There are ${total.toLocaleString('en-US')} such papers, says arXiv, and gives an empty page. It does so at times, and gives them a little later.`)
      continue
    }
    empty = 0
    for (const paper of entries.map(paperFrom)) papers.set(String(paper.paper), paper)
    start += entries.length
    isMore = start < total
    if (!isMore) break
  }
  if (isMore && most === MOST_IN_ALL) parts.note(`Of a question, arXiv gives the first ${MOST_IN_ALL.toLocaleString('en-US')} papers. There are more.`)
  return { found: [...papers.values()], ...(isMore && { more: true }) }
}

/** "This paper has been withdrawn by the authors", and not "may be withdrawn later". */
const WITHDRAWN = /^\W*withdrawn\b|\b(?:ha(?:s|ve) been|was|were|is|are)(?: now| temporarily)? withdrawn\b/i
function paperFrom(entry: JsonObject): JsonObject {
  const [id, title, summary, publishedAt] = [textAt(entry.id), textAt(entry.title), textAt(entry.summary), textAt(entry.published)]
  if (id === undefined || title === undefined || publishedAt === undefined) throw half()
  const { paper, version } = paperIn(id)
  const authors = many(entry.author).flatMap((one) => (isObject(one) ? (textAt(one.name) ?? []) : []))
  const subjects = many(entry.category).flatMap((one) => (isObject(one) && isText(one._term) ? [one._term] : []))
  const main = isObject(entry.primary_category) ? entry.primary_category._term : undefined
  const comment = textAt(entry.comment)
  const pages = /(\d{1,4})\s*(?:pages?|pp?\b)/i.exec(comment ?? '')?.[1]
  return {
    paper, version: version ?? 1, title, authors: authors.slice(0, MOST_AUTHORS), ...(authors.length > MOST_AUTHORS && { allAuthors: authors.length }), summary: summary ?? '',
    subject: isText(main) ? main : (subjects[0] ?? ''), subjects,
    publishedAt: new Date(publishedAt).toISOString(), changedAt: new Date(textAt(entry.updated) ?? publishedAt).toISOString(),
    ...some('comment', comment), ...(pages !== undefined && { pages: Number(pages) }), ...some('journal', textAt(entry.journal_ref)), ...some('doi', textAt(entry.doi)),
    // it has no field for it: whoever withdraws a paper says it in the comment
    ...(WITHDRAWN.test(comment ?? '') && { isWithdrawn: true }), link: linkOf(paper),
  }
}
async function factsOf(parts: Asks, value: Json | undefined): Promise<JsonObject> {
  const { paper, version } = paperIn(value)
  for (let look = 1; ; look++) {
    const { entries, total } = await feedOf(parts, { id_list: version === null ? paper : `${paper}v${version}`, max_results: 1 })
    if (entries[0]) return paperFrom(entries[0])
    if (total === 0) throw new BadInput(`There is no paper ${paper}${version === null ? '' : ` with a version ${version}`} at arXiv.`)
    if (look === LOOKS) throw new NotReady(`The paper ${paper} is there, says arXiv, and gives an empty page. It does so at times, and gives it a little later.`)
  }
}

// ── Subjects ─────────────────────────────────────────────────────

/** `cs:cs:AI` is "cs.AI", and `physics:hep-th` is "hep-th". What stands for a whole archive with parts is one of them no more. https://info.arxiv.org/help/oa/index.html */
async function subjectsIn({ ask }: Asks): Promise<Array<{ subject: string; name: string; field: string }>> {
  const { value }: Pick<AskedAnswer, 'value'> = await ask({ at: 'subjects', method: 'GET', path: '/oai', query: { verb: 'ListSets' } }, {}, { asXml: true })
  const sets = isObject(value) && isObject(value.ListSets) ? many(value.ListSets.set).filter(isObject).map(({ setSpec, setName }) => ({ at: (textAt(setSpec) ?? '').split(':'), name: textAt(setName) ?? '' })) : []
  const fields = new Map(sets.filter(({ at }) => at.length === 1).map(({ at, name }) => [at[0]!, name]))
  const hasParts = new Set(sets.filter(({ at }) => at.length === 3).map(({ at }) => at[1]!))
  const subjects = new Map(sets.flatMap(({ at: [field, archive, part], name }) => (archive === undefined || (part === undefined && hasParts.has(archive)) ? [] : [[part === undefined ? archive : `${archive}.${part}`, { name, field: fields.get(field!) ?? field! }] as const])))
  if (subjects.size === 0) throw half()
  return [...subjects].map(([subject, more]) => ({ subject, ...more })).sort((a, b) => (a.subject < b.subject ? -1 : 1))
}

const ORDERS: Readonly<Record<string, Order>> = { best_match: 'relevance', newest: 'submittedDate', last_changed: 'lastUpdatedDate' }

export const RUN: AppFunctions[string] = {
  find: async (parts) => {
    const { input, now } = parts
    const { wanted, unwanted } = wordsAsked(isText(input.words) ? input.words : '')
    const named = (sign: string, value: Json | undefined): string[] => many(value).filter(isText).map((one) => `${sign}:${quoted(one)}`)
    const all = [...wanted, ...named('ti', input.title), ...named('au', input.authors), ...named('abs', input.summary), ...subjectsAsked(input.subjects), ...timesAsked(input, now())]
    if (all.length === 0) throw new BadInput(unwanted.length > 0 ? 'Only words that must not be there are said. Say also what has to be there.' : 'Say what to look for: words, a title, authors, subjects or a time.')
    return papersOf(parts, [all.join(' AND '), ...unwanted].join(' ANDNOT '), ORDERS[String(input.order ?? 'best_match')] ?? 'relevance')
  },
  newest: async (parts) => {
    const { input, now } = parts
    const subjects = subjectsAsked(input.subjects)
    if (subjects.length === 0) throw new BadInput('Say at least one subject, such as cs.AI.')
    return papersOf(parts, [...subjects, ...timesAsked(input, now())].join(' AND '), 'submittedDate')
  },
  facts: ({ ask, input }) => factsOf({ ask }, input.paper),
  read: async ({ ask, input, keep }) => {
    const facts = await factsOf({ ask }, input.paper)
    const { paper, version, title } = facts
    // the older numbers have the name of the archive before a "/"
    const [number, archive] = `${String(paper)}v${String(version)}`.split('/').reverse()
    const { file, status } = await ask({ at: 'papers', method: 'GET', path: archive === undefined ? '/pdf/{number}' : '/pdf/{archive}/{number}' }, { number: number!, archive: archive ?? null }, { asFile: MOST_BYTES, takes: [404] })
    if (status === 404) throw new BadInput(`There is no PDF of version ${String(version)} of this paper at arXiv.${facts.isWithdrawn === true ? ' Its authors have withdrawn it. An earlier version may still be there: name it, such as ' + `${String(paper)}v1.` : ''}`)
    if (!file || !isPdf(file.bytes)) throw new NotReady('The PDF is not ready yet. For some papers, arXiv makes it when somebody asks, and has it a little later.')
    return { paper: paper!, version: version!, title: title!, authors: facts.authors!, ...some('pages', facts.pages), ...some('isWithdrawn', facts.isWithdrawn), link: facts.link!, content: keep({ name: `${String(paper).replace('/', '-')}v${String(version)}.pdf`, type: 'application/pdf', bytes: file.bytes }) }
  },
  subjects: async (parts) => {
    const words = isText(parts.input.words) ? parts.input.words.toLowerCase().split(/\s+/).filter(Boolean) : []
    return { found: (await subjectsIn(parts)).filter(({ subject, name, field }) => words.every((word) => `${subject} ${name} ${field}`.toLowerCase().includes(word))) }
  },
}
const isPdf = (bytes: Uint8Array): boolean => new TextDecoder('latin1').decode(bytes.subarray(0, 1_024)).includes('%PDF-')

export const CHOICES: ChoiceReaders[string] = {
  subject: async (parts) => (await subjectsIn(parts)).map(({ subject, name, field }) => ({ value: subject, title: name, about: `${subject}, ${field}` })),
}
