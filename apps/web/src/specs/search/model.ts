/**
 * Search in Specs, the web app's side (SPC-14 step 6), without React: what the box and the page share.
 *
 * - A snippet is plain text with the `[start, end)` ranges of the matched words (`marks`, from the server).
 *   `snippetParts` cuts it into text and marked parts, which the components draw as React text and `<mark>`: a
 *   document's words are never read as HTML, and what Markdown writes beside the words (bold, code, the sign of a heading, the
 *   address of a link) is left out. Ranges that overlap, run backwards or past the text are dropped.
 * - `fromFirstMark` is the snippet for the box's two lines: it begins shortly before the first marked word.
 * - `markedWords` are the words a result's snippet marks, which the editor highlights when the result opens.
 * - The query in the box is also where the filters are (`in:comments`, `project:NEX`, ...): the page's filter chips
 *   add and remove those words (`toggleFilter`), so the address (`?q=`) always holds the whole search.
 * - `searchErrorKey`: a search stopped at 3 s (503 with `details.reason` `search_timeout`) says
 *   `specs.search.errors.timeout`; every other failure is SPC-16's sentence (`specsProblem`), PostgreSQL down
 *   included (`specs.project.errors.unavailable`).
 */
import { parseSpecsSearchQuery, type SearchEverywhereItem, type SpecsSearchFilters, type SpecsSearchNamed, type SpecsSearchNamedKind, type SpecsSearchObjectType, type SpecsSearchResult, type SpecsSearchSnippet } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { formatDate, formatDateTime } from '../../format'
import { reasonOf, statusOf } from '../../shell/errors'
import { nameAndTell, tellTwins } from '../by-name'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

/** The box searches this long after the last key press. */
export const SEARCH_DEBOUNCE_MS = 200
/** The box shows the first five results; Enter opens the page with the rest. */
export const BOX_RESULTS = 5
/** Of the things found by their name the box shows three beside the results, and the page three until somebody asks for all. */
export const BOX_NAMED = 3
export const PAGE_NAMED = 3
/** The page reads 50 results at a time (the API's largest page). */
export const PAGE_RESULTS = 50
/** The API's own limit on the query, in characters (code points). */
export const QUERY_MAX_CHARS = 200

export interface SnippetPart {
  text: string
  marked: boolean
}

/**
 * What Markdown writes beside the words, which a document does not show and a line of its text does not either: bold and code, the sign
 * of a heading, the line under the head of a table, and the brackets and the address of a link. A snippet is one or two pieces of a text, and a piece can begin or end inside
 * a link. A bracket right behind a word is code (`handlers[name](event)`), and stays.
 */
const PIECE = String.raw`(?:^| … )…?\s*`
const PIECE_END = String.raw`(?=…?$| … )`
const SIGNS: readonly RegExp[] = [
  /\*\*|`/g,
  /(?<=^|\s)\|(?:\s*:?-{3,}:?\s*\|)+\s*/g,
  new RegExp(String.raw`${PIECE}(#{1,6}\s+)|(?<=\s)(#{2,6}\s+)`, 'g'),
  new RegExp(String.raw`(?<![\p{L}\p{N}_)\]])(!?\[)[^\[\]]+(\]\([^()\s…]*(?:\)|${PIECE_END}))`, 'gu'),
  // a piece that begins in the words of a link, and one that begins in its address
  new RegExp(String.raw`${PIECE}[^\[\]()]*(\]\([^()\s…]*(?:\)|${PIECE_END}))`, 'g'),
  new RegExp(String.raw`${PIECE}([^\s()\[\]]*\.md(?:#[^\s()\[\]]*)?\))`, 'g'),
]

const CODE = /(?<!\\)`[^`]+`/g
/** A backslash before a sign says that the sign is a character of the text; one at the end of a piece was cut off from its sign. */
const ESCAPED = new RegExp(String.raw`(\\)(?:([!-/:-@[-\u0060{-~])|${PIECE_END})`, 'g')
/**
 * `*` and `_` around words that stand slanted: both of a pair, or the one that is left where a piece begins or ends between them. What is no
 * pair of signs is a character: `snake_case`, `_id`, `*.ts`, 2 * 3.
 */
const SLANTED: readonly RegExp[] = ['_', String.raw`\*`].flatMap((sign) => {
  const [before, behind] = [String.raw`(?<![\p{L}\p{N}_*\\])`, String.raw`(?![\p{L}\p{N}_*])`]
  return [
    new RegExp(String.raw`${before}(${sign})(?=[^\s_*])[^_*]*[^\s_*](${sign})${behind}`, 'gu'),
    new RegExp(String.raw`${before}(${sign})(?=["“(]?\p{Lu})`, 'gu'),
    new RegExp(String.raw`(?<=\p{L}[.!?]["”)]?)(${sign})${behind}`, 'gu'),
  ]
})

/**
 * The snippet without the signs of Markdown; the marks stay on their words, and one inside an address goes with it. `escapes`: false of a
 * text whose backslashes are its own (a file of Knowledge comes without those of Markdown, and a message is no Markdown).
 */
function plainSnippet({ text, marks }: SpecsSearchSnippet, escapes = true): SpecsSearchSnippet {
  const gone = new Uint8Array(text.length)
  /** Characters of the text itself, which are no signs. */
  const kept = new Uint8Array(text.length)
  const inCode = new Uint8Array(text.length)
  for (const code of text.matchAll(CODE)) inCode.fill(1, code.index, code.index + code[0].length)
  if (escapes) {
    for (const found of text.matchAll(ESCAPED)) {
      if (inCode[found.index]) continue
      gone[found.index] = 1
      if (found[2] !== undefined) kept[found.index + 1] = 1
    }
  }
  const take = (sign: RegExp, isCodeKept: boolean) => {
    for (const found of text.matchAll(sign)) {
      // the groups are what goes, in the order they stand in; without a group it is all of it
      const parts = found.length > 1 ? found.slice(1).filter((part) => part !== undefined) : [found[0]]
      let from = found.index
      const places = parts.map((part): [number, number] => {
        const start = text.indexOf(part, from)
        from = start + part.length
        return [start, from]
      })
      if (places.some(([start]) => kept[start] || (isCodeKept && inCode[start]))) continue
      for (const [start, end] of places) gone.fill(1, start, end)
    }
  }
  for (const sign of SIGNS) take(sign, false)
  for (const sign of SLANTED) take(sign, true)
  if (!gone.includes(1)) return { text, marks }
  // where each place of the text is without the signs
  const to = new Array<number>(text.length + 1)
  let plain = ''
  for (let at = 0; at < text.length; at++) {
    to[at] = plain.length
    if (gone[at] === 0) plain += text[at]!
  }
  to[text.length] = plain.length
  return { text: plain, marks: marks.flatMap(([start, end]): Array<[number, number]> => (to[start] !== undefined && to[end] !== undefined && to[end] > to[start] ? [[to[start], to[end]]] : [])) }
}

/**
 * The snippet as text and marked parts, in order; the parts joined are the snippet's text without the signs of Markdown. `asWritten`: with every
 * sign, of code and of what is plain already; `escapes`: see `plainSnippet`.
 */
export function snippetParts(snippet: SpecsSearchSnippet, { asWritten = false, escapes = true }: { asWritten?: boolean; escapes?: boolean } = {}): SnippetPart[] {
  const right = { text: snippet.text, marks: snippet.marks.filter(([start, end]) => Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= snippet.text.length) }
  const { text, marks } = asWritten ? right : plainSnippet(right, escapes)
  const parts: SnippetPart[] = []
  let at = 0
  for (const [start, end] of marks) {
    if (start < at) continue
    if (start > at) parts.push({ text: text.slice(at, start), marked: false })
    parts.push({ text: text.slice(start, end), marked: true })
    at = end
  }
  if (at < text.length) parts.push({ text: text.slice(at), marked: false })
  return parts
}

/** In the box's two lines, at most this many characters stand before the first marked word. */
export const BOX_CHARS_BEFORE_MARK = 40

/**
 * The snippet from shortly before its first marked word on, with "…" for what is left out: the box shows two lines
 * of a snippet, and a match behind a long sentence or a long path would not be seen. It starts at a word where one
 * begins near enough, else between two characters (never inside an emoji). `marks` move with the text. It is plain text: draw it `asWritten`.
 */
export function fromFirstMark(whole: SpecsSearchSnippet, { before = BOX_CHARS_BEFORE_MARK, escapes = true }: { before?: number; escapes?: boolean } = {}): SpecsSearchSnippet {
  // without the signs first: cut in the middle of a link, its address would be read as words
  const snippet = plainSnippet(whole, escapes)
  const first = snippet.marks[0]?.[0]
  if (first === undefined || !Number.isInteger(first) || first <= before || first > snippet.text.length) return snippet.text === whole.text ? whole : snippet
  const near = snippet.text.slice(first - before, first)
  const word = near.search(/\s\S/)
  let from = first - before + (word === -1 ? 0 : word + 1)
  if (/[\uDC00-\uDFFF]/.test(snippet.text.charAt(from))) from++
  return { text: `…${snippet.text.slice(from)}`, marks: snippet.marks.map(([start, end]) => [start - from + 1, end - from + 1]) }
}

/** The words a snippet marks, each once (compared without case), in the order they first appear. */
export function markedWords(snippet: SpecsSearchSnippet): string[] {
  const seen = new Set<string>()
  const words: string[] = []
  for (const part of snippetParts(snippet)) {
    const word = part.text.trim()
    if (!part.marked || word === '' || seen.has(word.toLowerCase())) continue
    seen.add(word.toLowerCase())
    words.push(word)
  }
  return words.slice(0, 20)
}

/** The query as the API takes it: trimmed, and cut at its limit (the API refuses a longer one). */
export function searchableQuery(raw: string): string {
  const trimmed = raw.trim()
  const points = [...trimmed]
  return points.length > QUERY_MAX_CHARS ? points.slice(0, QUERY_MAX_CHARS).join('').trim() : trimmed
}

/** Whether a query holds filters and no word: such a search finds nothing, whatever there is. */
export const hasOnlyFilters = (query: string): boolean => query.trim() !== '' && parseSpecsSearchQuery(query).text === ''

/** The sentence of a failed search. */
export function searchProblem(error: unknown): SpecsProblem {
  if (statusOf(error) === 503 && reasonOf(error) === 'search_timeout') return { key: 'specs.search.errors.timeout', retryable: true }
  return specsProblem(error)
}

export type SearchGroups = Record<SpecsSearchObjectType, SpecsSearchResult[]>

/** The results by kind (documents, comments, work items, test cases, open points), each kind in the order the search ranked them. */
export function groupResults(items: readonly SpecsSearchResult[]): SearchGroups {
  const groups: SearchGroups = { document: [], comment: [], work_item: [], test_case: [], open_point: [] }
  for (const item of items) groups[item.objectType].push(item)
  return groups
}

/** The kinds in the order the page shows their groups. */
export const SEARCH_KINDS: readonly SpecsSearchObjectType[] = ['document', 'comment', 'work_item', 'test_case', 'open_point']

/** Each kind's name on a result, and its group's heading on the page. */
export const KIND_KEYS: Readonly<Record<SpecsSearchObjectType, string>> = {
  document: 'specs.search.kinds.document',
  comment: 'specs.search.kinds.comment',
  work_item: 'specs.search.kinds.workItem',
  test_case: 'specs.search.kinds.testCase',
  open_point: 'specs.search.kinds.openPoint',
}

export const GROUP_KEYS: Readonly<Record<SpecsSearchObjectType, string>> = {
  document: 'specs.search.groups.documents',
  comment: 'specs.search.groups.comments',
  work_item: 'specs.search.groups.items',
  test_case: 'specs.search.groups.tests',
  open_point: 'specs.search.groups.openPoints',
}

/** What a thing found by its name is. */
export const NAMED_KEYS: Readonly<Record<SpecsSearchNamedKind, string>> = {
  project: 'specs.search.named.kind.project',
  release: 'specs.search.named.kind.release',
  phase: 'specs.search.named.kind.phase',
  theme: 'specs.search.named.kind.theme',
  feedback: 'specs.search.named.kind.feedback',
  change_request: 'specs.search.named.kind.changeRequest',
  test_run: 'specs.search.named.kind.testRun',
  test_bug: 'specs.search.named.kind.testBug',
  knowledge: 'specs.search.named.kind.knowledge',
  drawing: 'specs.search.named.kind.drawing',
  question_set: 'specs.search.named.kind.questionSet',
  automation: 'specs.search.named.kind.automation',
  project_request: 'specs.search.named.kind.projectRequest',
  urgent_fix: 'specs.search.named.kind.urgentFix',
  difference: 'specs.search.named.kind.difference',
}

/** One line of the box: a result, a thing found by its name, or, with nothing found, the search that a mistyped one was meant to be. */
export type BoxEntry =
  | { result: SpecsSearchResult; named?: never; found?: never; instead?: never }
  | { named: SpecsSearchNamed; result?: never; found?: never; instead?: never }
  | { found: SearchEverywhereItem; result?: never; named?: never; instead?: never }
  | { instead: string; result?: never; named?: never; found?: never }

/** The lines of the box: what is called just as typed first, then the first results, then what else has the words in its name. */
export function boxEntries({ items, named, instead, found = [] }: { items: readonly SpecsSearchResult[]; named: readonly SpecsSearchNamed[]; instead: string | null; found?: readonly SearchEverywhereItem[] }): BoxEntry[] {
  if (found.length > 0) return found.map(item => ({ found: item }))
  if (items.length === 0 && named.length === 0) return instead === null ? [] : [{ instead }]
  const things = named.slice(0, BOX_NAMED)
  const lines = (exact: boolean): BoxEntry[] => things.filter(thing => thing.exact === exact).map(thing => ({ named: thing }))
  return [...lines(true), ...items.slice(0, BOX_RESULTS).map(result => ({ result })), ...lines(false)]
}

/** The project that a search is only for, or null: with one, a search that finds nothing leads on to the searches of its places. */
export function onlyProject(query: string): string | null {
  const keys = parseSpecsSearchQuery(query).filters.projectKeys
  return keys?.length === 1 ? keys[0]! : null
}

/** The filter words of `words` whose kind of result is there: `in:tests` and `in:points` go with their switches. */
export function wordsOf<T extends string | { token: string }>(words: readonly T[], on: { tests: boolean; openPoints: boolean }): T[] {
  const off = new Set([...(on.tests ? [] : ['in:tests']), ...(on.openPoints ? [] : ['in:points'])])
  return words.filter(word => !off.has(typeof word === 'string' ? word : word.token))
}

/** Ctrl+Shift+F (Cmd+Shift+F on macOS): the cursor to the search box from anywhere in Specs. */
export function isSearchShortcut(event: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>, mac: boolean): boolean {
  const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  return primary && event.shiftKey && !event.altKey && (event.code === 'KeyF' || event.key.toLowerCase() === 'f')
}

/** The shortcut as the box shows it. */
export function searchShortcutLabel(mac: boolean): string {
  return mac ? '⌘⇧F' : `${ctrlKeyName()}+Shift+F`
}

// ---- filter chips ----

/** The filter words the page's help shows: syntax, the same in every language. `wordsOf` leaves out those that are switched off. */
export const FILTER_SYNTAX = ['in:documents', 'in:comments', 'in:items', 'in:tests', 'in:points', 'project:KEY', 'spec:name', 'kind:design', 'status:in_progress', 'assignee:me', 'is:open', 'is:resolved'] as const

/** The chips the page always offers, each one filter word (those of `wordsOf`). */
export const FILTER_CHIPS = [
  { token: 'in:documents', key: 'specs.search.filters.inDocuments' },
  { token: 'in:comments', key: 'specs.search.filters.inComments' },
  { token: 'in:items', key: 'specs.search.filters.inItems' },
  { token: 'in:tests', key: 'specs.search.filters.inTests' },
  { token: 'in:points', key: 'specs.search.filters.inPoints' },
  { token: 'is:open', key: 'specs.search.filters.isOpen' },
  { token: 'is:resolved', key: 'specs.search.filters.isResolved' },
  { token: 'assignee:me', key: 'specs.search.filters.assigneeMe' },
] as const

/** The words of a query, split as the API splits them (at white space outside double quotes). */
export function queryWords(q: string): string[] {
  const words: string[] = []
  let current = ''
  let quoted = false
  for (const ch of q) {
    if (ch === '"') quoted = !quoted
    if (!quoted && /\s/u.test(ch)) {
      if (current) words.push(current)
      current = ''
    } else current += ch
  }
  if (current) words.push(current)
  return words
}

/** The filter one word is, as the API reads it (`in:docs` is `in:documents`), or null when it is a word to search. */
function filterOf(word: string): string | null {
  if (word.includes('"')) return null
  const { filters } = parseSpecsSearchQuery(word)
  const list = filterTokens(filters)
  return list.length === 1 ? list[0]! : null
}

/** The filters of a query as canonical words: `in:documents`, `project:NEX`, `status:in_progress`, ... */
export function filterTokens(filters: SpecsSearchFilters): string[] {
  const IN: Record<SpecsSearchObjectType, string> = { document: 'in:documents', comment: 'in:comments', work_item: 'in:items', test_case: 'in:tests', open_point: 'in:points' }
  return [
    ...(filters.types ?? []).map(type => IN[type]),
    ...(filters.projectKeys ?? []).map(key => `project:${key}`),
    ...(filters.specSlugs ?? []).map(slug => `spec:${slug}`),
    ...(filters.kinds ?? []).map(kind => `kind:${kind}`),
    ...(filters.statuses ?? []).map(status => `status:${status}`),
    ...(filters.assigneeMe ? ['assignee:me'] : []),
    ...(filters.threadStates ?? []).map(state => `is:${state}`),
  ]
}

/** The filters a query holds, each once, as canonical words (the page's chips). */
export function queryFilters(q: string): string[] {
  return filterTokens(parseSpecsSearchQuery(q).filters)
}

/** The query with the filter word added, or removed when it is there (in any spelling the API reads as it). */
export function toggleFilter(q: string, token: string): string {
  const words = queryWords(q)
  const kept = words.filter(word => filterOf(word) !== token)
  if (kept.length !== words.length) return kept.join(' ')
  return [...words, token].join(' ')
}

/** What a result is called: a document of a spec with the spec's name in front, since most specs have a "Requirements". */
export function resultTitle(t: TFunction, result: SpecsSearchResult, tell?: string): string {
  const title = nameAndTell(result.specTitle ? t('specs.agent.drawer.specDocument', { spec: result.specTitle, document: result.title }) : result.title, tell)
  return result.objectType === 'comment' ? t('specs.search.result.commentOn', { title }) : title
}

/** What tells the found documents of one project and one name apart: the short name of the spec, or their own. */
export const resultTells = (results: readonly SpecsSearchResult[]): ReadonlyMap<SpecsSearchResult, string> =>
  tellTwins(
    results.filter(result => result.documentId),
    result => [result.projectKey, result.documentKind, result.specTitle, result.title].join(' '),
    [result => result.specSlug ?? result.documentName ?? ''],
    result => result.documentId,
  )

/** What tells two things of one kind and one name apart that have no key: the day they were last changed. A project has its key beside it. */
export const namedTells = (things: readonly SpecsSearchNamed[], t: TFunction): ReadonlyMap<SpecsSearchNamed, string> =>
  tellTwins(
    things.filter(thing => thing.key === null && thing.kind !== 'project'),
    thing => [thing.kind, thing.projectKey, thing.title].join(' '),
    [formatDate, formatDateTime].map(format => (thing: SpecsSearchNamed) => t('specs.sameName.changed', { date: format(thing.updatedAt) })),
    thing => thing.objectId,
  )

/** Where a result is, below its title: the key of an item, a test case or an open point, else a section's heading path. */
export function resultPlace(result: SpecsSearchResult): string {
  if (result.objectType !== 'document' && result.objectType !== 'comment') return result.anchor.key ?? ''
  return (result.objectType === 'document' && result.headingPath) || ''
}
