/**
 * EAS-5 (#2279): one search over every kind: the passages of Search in Specs with the messages of Feedback (passages.ts), those of the files of
 * Knowledge (knowledge/everywhere.ts), and what has the words as its name (named.ts). `searchEverywhere` answers the page with the tabs, the
 * quick field at the top and the agent's `search_specs`, so all three find the same.
 *
 * - **Rights first.** Only the projects that the viewer can view are searched, Knowledge, Feedback and names only in those that they see as a
 *   whole. A guest with a role on a project (SGN-10) has its Knowledge and some of the names, and no Feedback, whose pages they are refused. What they may not open is neither found nor counted: both indexes ask for it before they count.
 * - **The words** are read once and asked of both indexes the same way as before: all of them, then with the last one as a beginning, and
 *   with `partly` those that have the most of them. The next way is tried only when no kind has anything.
 * - **The order** of a tab is its index's: the key or name that was typed, what holds today, the exact words, titles, the rank. "All" puts the
 *   best of each kind first (order.ts), because the ranks of two indexes say nothing about each other.
 * - **An index that does not answer** (its statement was too slow, or failed) leaves the others as they are: its kinds are `missing`. When
 *   both fail the search fails, as it did before.
 * - A filter of the box other than `project:`, and a place, speak of documents, comments and items: the other kinds have nothing then.
 */
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import {
  encodeSpecsSearchCursor,
  feedbackKey,
  parseSpecsSearchQuery,
  plainPassage,
  SEARCH_EVERYWHERE_LIMITS,
  SEARCH_TABS,
  SPECS_SEARCH_LIMITS,
  type SearchEverywhereItem,
  type SearchFeedback,
  type SearchTab,
  type SpecsSearchCursor,
  type SpecsSearchFilters,
  type SpecsSearchNamedKind,
  type SpecsSearchObjectType,
  type SpecsSearchSnippet,
} from '@nexgile/platform-client'
import { nearInMeaning, NOTHING_FOUND, searchKnowledgeEverywhere, type EverywhereAsked, type EverywhereFound, type EverywhereHit } from '../../../knowledge/everywhere.ts'
import type { KnowledgeCaller } from '../../../knowledge/authz.ts'
import type { KnowledgeRetriever } from '../../../knowledge/retrieve.ts'
import { snippetOf } from '../../../knowledge/snippet.ts'
import { begunQueries, exactWords, markWords, questionQueries, someWords, type QuestionQueries } from '../../../text-search/store.ts'
import { readQuestion, someWordsQuestion, type Question } from '../../../text-search/words.ts'
import { markedSnippet } from '../../../text-search/highlight.ts'
import { corrected, titlesOf, wordsOfTitles } from '../instead.ts'
import { MARK_END, MARK_START, snippetMarks } from '../marks.ts'
import { thingsNamed } from '../named.ts'
import {
  criterionPlaces,
  criterionTyped,
  documentKindsOf,
  documentsNamed,
  isReadWhole,
  ITEM_KEY,
  keyTyped,
  PROGRAMME_LEAD,
  programmeDocuments,
  programmesNamed,
  readUnmarked,
  resultsByRow,
  resultsOf,
  searchedProjects,
  searchTypes,
  SOME_WORDS_MS,
  SPEC_SLUG,
  texts,
  uuids,
  withPlace,
  type HitRow,
  type ProjectRow,
  type SpecsSearchViewer,
} from '../query.ts'
import { passagesAround, type PassageSource } from './around.ts'
import { criteriaOf } from './criteria.ts'
import { bestOfEach, TAB_OF_NAMED, titleHasWords, wordsApart, type Weight } from './order.ts'
import { NO_PASSAGES, PASSAGE_TABS, searchByTab, type PassageRow, type PassagesAsked, type PassagesFound } from './passages.ts'

/** What this person's search has at all. */
export interface EverywhereReach {
  /** Object types whose own switch is off (`hiddenSearchTypes`). */
  without: readonly SpecsSearchObjectType[]
  /** Kinds of what is found by its name that have no page now (`thingsOff`); null: nothing is looked for by its name (a token). */
  withoutNamed: readonly SpecsSearchNamedKind[] | null
  /** Messages of Feedback. */
  feedback: boolean
  /** Whose files of Knowledge are searched, and by what; null: none. */
  knowledge: { viewerId: string | KnowledgeCaller; retriever: KnowledgeRetriever } | null
  /** The kill switch `specs.search_languages`. */
  languages: boolean
}

export interface EverywhereInput {
  q: string
  projectId?: string
  placeId?: string
  /** One kind alone; null: the best of each. */
  tab: Exclude<SearchTab, 'code'> | null
  /** Documents, comments, items, tests or open points alone: the agent's `type`. */
  type?: SpecsSearchObjectType
  since?: Date | null
  cursor?: SpecsSearchCursor | null
  /** Results of a page; without a tab, those of all kinds together. */
  limit?: number
  /** Without a tab: of one kind, at most (`SEARCH_EVERYWHERE_LIMITS.ofKind`). */
  ofKind?: number
  partly?: boolean
  /** Each result with the passage it stands in (`around`): for the page, not for an agent. */
  around?: boolean
}

/** A result with what it was weighed by, and where its passage is read. */
export type WeighedItem = SearchEverywhereItem & { weight: Weight; passageAt?: PassageSource }

export interface EverywhereAnswer {
  total: number
  tabs: Array<{ tab: SearchTab; count: number }>
  items: SearchEverywhereItem[]
  missing: SearchTab[]
  notChecked: string[]
  /** SRC-15: files that match and that their label keeps from the model that reads. */
  kept: string[]
  instead?: string
  partly?: true
  nextCursor: string | null
  skipped?: 'no_words' | 'no_scope'
}

/** Characters of a passage of Knowledge that a hit shows. */
const KNOWLEDGE_SNIPPET_CHARS = 320

/** What one way to ask the words found. */
interface Found {
  passages: PassagesFound
  knowledge: EverywhereFound
  near: EverywhereHit[]
  missing: SearchTab[]
}

const enc = encodeURIComponent
const isEmpty = (found: Found): boolean => Object.keys(found.passages.counts).length === 0 && found.knowledge.count === 0 && found.near.length === 0

/** `read` with the time of a search, undone when it fails: the others go on in this transaction. Null: it gave no answer. */
async function inTime<T>(tx: OrgTx, read: () => Promise<T>, failed: (err: unknown) => void): Promise<T | null> {
  await tx.named('specs.search.timeout')`select set_config('statement_timeout', ${String(SPECS_SEARCH_LIMITS.timeoutMs)}, true)`
  await tx.named('specs.search.index_begin')`savepoint search_index`
  try {
    const answer = await read()
    await tx.named('specs.search.index_end')`release savepoint search_index`
    return answer
  } catch (err) {
    if (!isIndexFailure(err)) throw err
    await tx.named('specs.search.index_undo')`rollback to savepoint search_index`
    failed(err)
    return null
  }
}

/** The statement of an index was too slow or broke: not the database that is away, and not an answer meant for the person (a source to be asked). */
const isIndexFailure = (err: unknown): boolean => (isDbUnavailable(err) ? err.reason === 'statement_timeout' : err instanceof Error && typeof (err as { errno?: unknown }).errno === 'string')

/** The words on the page of `input`, as `viewer` may see them, in `tx` (a `withOrg` transaction). */
export async function searchEverywhere(tx: OrgTx, viewer: SpecsSearchViewer, input: EverywhereInput, reach: EverywhereReach, again = false): Promise<EverywhereAnswer> {
  const limit = Math.max(1, Math.min(SPECS_SEARCH_LIMITS.pageMax, Math.trunc(input.limit ?? SPECS_SEARCH_LIMITS.pageDefault)))
  const { tab } = input
  const page = tab === null ? 1 : (input.cursor?.page ?? 1)
  const offset = tab === null ? 0 : (input.cursor?.offset ?? 0)
  const isFirst = page === 1 && offset === 0
  const { text: words, filters } = parseSpecsSearchQuery(input.q)
  const { projects, scope } = await searchedProjects(tx, viewer, input, filters)
  // `project:INV` in the words is a search in that project alone, as the choice beside the tabs is
  const [only] = scope
  if (only && scope.length === 1 && filters.projectKeys?.length === 1) input = { ...input, projectId: only.id }
  const text = words.trim()
  const known = new Map(projects.map((p) => [p.id, p]))
  /** Nothing but words, and perhaps projects: every kind is asked. */
  const isWide = input.placeId === undefined && input.type === undefined && Object.keys(filters).every((key) => key === 'projectKeys')
  const whole = scope.filter((p) => p.whole)
  const read = scope.filter(isReadWhole)
  const types: PassagesAsked['types'] = [...searchTypes(input.type, filters).filter((t) => !reach.without.includes(t)), ...(isWide && reach.feedback ? (['feedback'] as const) : [])]
  const offered = SEARCH_TABS.filter((t) => t !== 'code' && (t !== 'knowledge' || reach.knowledge) && (t !== 'feedback' || (reach.feedback && !projects.some((p) => p.guest))) && (t !== 'tests' || !reach.without.includes('test_case')))
  const nothing = (skipped: NonNullable<EverywhereAnswer['skipped']>): EverywhereAnswer => ({ total: 0, tabs: offered.map((t) => ({ tab: t, count: 0 })), items: [], missing: [], notChecked: [], kept: [], nextCursor: null, skipped })
  if (!text) return nothing('no_words')
  if (scope.length === 0) return nothing('no_scope')
  if (filters.assigneeMe && !viewer.userId) return nothing('no_scope')
  const projectIds = scope.map((p) => p.id)

  // what has the words as its name comes first in its tab, whether its text says them or not
  const things = isWide && reach.withoutNamed && viewer.userId ? await namedThings(tx, viewer.userId, read, text, { withoutNamed: reach.withoutNamed, inProjects: input.projectId !== undefined || filters.projectKeys !== undefined }) : []
  const withDocuments = types.includes('document')
  const ofProgrammes = withDocuments && !filters.kinds && !filters.specSlugs ? await programmeDocuments(tx, programmesNamed(scope, text), PROGRAMME_LEAD) : []
  const ofName = withDocuments && !filters.specSlugs ? await documentsNamed(tx, projectIds, text, filters.kinds ? documentKindsOf(filters.kinds) : null) : []
  const lead = [...new Map([...ofProgrammes, ...ofName].map((h) => [h.objectId, h])).values()]

  const key = keyTyped(text, scope.map((p) => p.key)) ?? keyOfFeedback(text)
  const question = readQuestion(key && !ITEM_KEY.test(text) ? `${text} or ${key}` : text)
  const specIds = filters.specSlugs ? (await tx.named('specs.search.spec_filter')<{ id: string }>`
    select id from specs where org_id = ${tx.orgId} and project_id = any(${uuids(projectIds)}::uuid[]) and slug = any(${texts(filters.specSlugs)}::text[]) and deleted_at is null`).map((r) => r.id) : null
  if (specIds?.length === 0) return nothing('no_scope')
  const slugs = SPEC_SLUG.test(text.toLowerCase()) ? await tx.named('specs.search.slug_boost')<{ id: string }>`
    select id from specs where org_id = ${tx.orgId} and project_id = any(${uuids(projectIds)}::uuid[]) and slug = ${text.toLowerCase()} and deleted_at is null` : []
  const exact = await exactWords(tx, text)
  const since = input.since ?? null
  const ofKind = Math.min(input.ofKind ?? SEARCH_EVERYWHERE_LIMITS.ofKind, limit)

  const asPassages = (questions: QuestionQueries): PassagesAsked => ({
    questions,
    exact: exact?.weighted ?? null,
    languages: reach.languages,
    runs: question.marks.runs.length > 0,
    projectIds,
    feedbackIds: whole.map((p) => p.id),
    types,
    filters,
    specIds,
    assignee: filters.assigneeMe ? viewer.userId : null,
    key,
    slugSpecs: slugs.length > 0 ? slugs.map((s) => s.id) : null,
    since,
    named: [...lead.map((h) => h.objectId), ...things.map((t) => t.hit.objectId)],
    tab: tab === null || tab === 'knowledge' ? null : tab,
    limit: tab === null ? ofKind : tab === 'knowledge' ? 0 : limit,
    offset: tab === null || tab === 'knowledge' ? 0 : offset,
  })
  const asKnowledge = (viewerId: EverywhereAsked['viewerId'], questions: QuestionQueries, query: string): EverywhereAsked => ({
    viewerId,
    projectIds: read.map((p) => p.id),
    inProject: input.projectId !== undefined,
    query,
    questions,
    exact: exact?.query ?? null,
    languages: reach.languages,
    since,
    named: things.filter((t) => t.hit.kind === 'knowledge').map((t) => t.hit.objectId),
    limit: tab === null ? ofKind : tab === 'knowledge' ? limit : 0,
    offset: tab === 'knowledge' ? offset : 0,
    snippetChars: input.around ? SEARCH_EVERYWHERE_LIMITS.aroundChars : KNOWLEDGE_SNIPPET_CHARS,
  })

  /** Both indexes with the same words. */
  const ask = async (asked: Asked, withMeaning: boolean): Promise<Found> => {
    const failures: unknown[] = []
    const missing: SearchTab[] = []
    const passages = asked.specs === null ? NO_PASSAGES : await inTime(tx, () => searchByTab(tx, asPassages(asked.specs!)), (err) => {
      failures.push(err)
      missing.push(...PASSAGE_TABS.filter((t) => offered.includes(t)))
    })
    let knowledge: EverywhereFound | null = NOTHING_FOUND
    let near: EverywhereHit[] = []
    // of a project that they see a part of, no file
    const files = input.projectId !== undefined && read.length === 0 ? null : reach.knowledge
    if (files && isWide && asked.knowledge) {
      const of = asKnowledge(files.viewerId, asked.knowledge, asked.text)
      knowledge = await inTime(tx, () => searchKnowledgeEverywhere(tx, of), (err) => {
        failures.push(err)
        missing.push('knowledge')
      })
      if (knowledge && withMeaning) near = (await inTime(tx, () => nearInMeaning(tx, files.retriever, of, knowledge!), () => undefined)) ?? []
    }
    if (failures.length > 0 && (passages === null || asked.specs === null) && (knowledge === null || !files || !isWide)) throw failures[0]
    return { passages: passages ?? NO_PASSAGES, knowledge: knowledge ?? NOTHING_FOUND, near, missing }
  }
  /** The questions of one way to ask; null when no index can find a word of it. */
  const asking = async (asText: string, asQuestion: Question): Promise<Asked | null> => {
    const specs = types.length > 0 ? await questionQueries(tx, asQuestion, { asWritten: true }) : null
    const knowledge = reach.knowledge && isWide ? await questionQueries(tx, asQuestion, { asWritten: false }) : null
    return specs || knowledge ? { specs, knowledge, text: asText } : null
  }

  const page1 = { tx, input, known, question, exact, lead, things, offered, limit, ofKind, page, offset, isFirst }
  const asked = await asking(text, question)
  if (!asked) {
    // no word that an index can find, and yet the name of something
    const answer = await answerOf(page1, { passages: NO_PASSAGES, knowledge: NOTHING_FOUND, near: [], missing: [] }, null)
    return answer.items.length > 0 ? answer : { ...answer, skipped: 'no_words' }
  }
  const askSome = async (count: number, of: NonNullable<Awaited<ReturnType<typeof someWords>>>): Promise<{ found: Found; asked: Asked } | null> => {
    const less = someWordsQuestion(of.words, count, of.kept)
    const part = await asking(less, readQuestion(less))
    return part ? { found: await ask(part, false), asked: part } : null
  }
  if (input.cursor?.words !== undefined && tab !== null) {
    const of = await someWords(tx, text)
    const some = of ? await askSome(Math.min(input.cursor.words, of.words.length), of) : null
    return answerOf(page1, some?.found ?? { passages: NO_PASSAGES, knowledge: NOTHING_FOUND, near: [], missing: [] }, some?.asked ?? asked, input.cursor.words)
  }

  // DPH-1: the number of a criterion typed alone. No text says it: it is counted
  const criterion = withDocuments ? criterionTyped(text) : null
  if (criterion && asked.specs) {
    const of = await questionQueries(tx, readQuestion(`"${criterion.requirementId}"`), { asWritten: true })
    if (of) {
      const { hits } = await searchByTab(tx, { ...asPassages(of), tab: null, limit: ofKind, offset: 0 })
      lead.unshift(...(await criterionPlaces(tx, hits.filter(isPassage), criterion.id)))
    }
  }

  let used = asked
  let found = await ask(asked, true)
  if (isEmpty(found)) {
    // the last word may still be half typed
    const [specs, knowledge] = [asked.specs ? await begunQueries(tx, text) : null, asked.knowledge ? await begunQueries(tx, text) : null]
    if (specs || knowledge) {
      const begun = { specs, knowledge, text }
      const more = await ask(begun, false)
      if (!isEmpty(more)) [used, found] = [begun, more]
    }
  }
  const answer = await answerOf(page1, found, used)
  if (answer.total > 0 || !isFirst || key || again) return answer

  if (viewer.userId) {
    const instead = corrected(input.q, wordsOfTitles(await titlesOf(tx, projectIds)), { keepsUnknown: true })
    if (instead !== null && [...instead].length <= SPECS_SEARCH_LIMITS.queryChars && (await searchEverywhere(tx, viewer, { ...input, q: instead, tab: null, cursor: null, limit: 1 }, reach, true)).total > 0) return { ...answer, instead }
  }
  if (!input.partly) return answer
  const less = await someWords(tx, text)
  const until = performance.now() + SOME_WORDS_MS
  for (let count = less?.most ?? 0; less && count >= less.least && performance.now() < until; count--) {
    const some = await askSome(count, less)
    if (some && !isEmpty(some.found)) return { ...(await answerOf({ ...page1, exact: null }, some.found, some.asked, count)), partly: true }
  }
  return answer
}

/** One way to ask the words, in the forms that each index takes; null: no word that it can find. */
interface Asked {
  specs: QuestionQueries | null
  knowledge: QuestionQueries | null
  text: string
}

type NamedItem = Extract<SearchEverywhereItem, { kind: 'named' }>

const isPassage = (h: PassageRow): h is PassageRow & HitRow => h.objectType !== 'feedback'

/** `fb 12` and `FB-12`: the key of a message. */
function keyOfFeedback(text: string): string | null {
  const m = /^fb[\s-]?([1-9]\d{0,8})$/i.exec(text)
  return m ? feedbackKey(Number(m[1])) : null
}

async function orgSlugOf(tx: OrgTx): Promise<string> {
  const [org] = await tx.named('specs.search.org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  return org?.slug ?? ''
}

async function namedThings(tx: OrgTx, userId: string, read: readonly ProjectRow[], text: string, of: { withoutNamed: readonly SpecsSearchNamedKind[]; inProjects: boolean }): Promise<NamedItem[]> {
  const found = await thingsNamed(tx, read, text, { userId, orgSlug: await orgSlugOf(tx), without: of.withoutNamed, inProjects: of.inProjects })
  return found.map((hit) => ({ kind: 'named', tab: TAB_OF_NAMED[hit.kind], hit }))
}

interface PageOf {
  tx: OrgTx
  input: EverywhereInput
  known: ReadonlyMap<string, ProjectRow>
  question: Question
  exact: { words: number } | null
  /** The documents that were named: their first passage. */
  lead: readonly HitRow[]
  things: readonly NamedItem[]
  offered: readonly SearchTab[]
  limit: number
  ofKind: number
  page: number
  offset: number
  isFirst: boolean
}

/** The page of what was found: the counts of each tab, and its results in their order. */
async function answerOf(of: PageOf, found: Found, asked: Asked | null, words?: number): Promise<EverywhereAnswer> {
  const { tx, input, limit, isFirst } = of
  const { tab } = input
  const counts = new Map<SearchTab, number>(of.offered.map((t) => [t, 0]))
  const add = (t: SearchTab, n: number) => counts.set(t, (counts.get(t) ?? 0) + n)
  for (const [t, n] of Object.entries(found.passages.counts)) if (n) add(t as SearchTab, n)
  if (found.knowledge.count + found.near.length > 0) add('knowledge', found.knowledge.count + found.near.length)

  // what was named and has no passage with the words is one more of its kind
  const passed = new Set([...found.passages.named, ...found.knowledge.named, ...found.near.map((h) => h.hit.fileId)])
  const things = of.things.filter((t) => !passed.has(t.hit.objectId))
  for (const t of things) if (t.tab) add(t.tab, 1)
  const lead = await leadOf(of, passed)
  for (const l of lead) add(l.tab, 1)

  const asking = Math.max(of.exact?.words ?? 1, 1)
  const lists = new Map<SearchTab | null, WeighedItem[]>()
  const put = (t: SearchTab | null, item: WeighedItem) => {
    if (tab === null || tab === t) lists.set(t, [...(lists.get(t) ?? []), item])
  }
  if (isFirst) {
    for (const t of things) put(t.tab, { ...t, weight: { isNamed: t.hit.exact, isPast: false, isExact: true, inTitle: true, apart: 0 } })
    for (const l of lead) put(l.tab, l)
  }
  for (const item of await passageItems(of, found.passages.hits, asking)) put(item.tab, item)
  for (const item of await knowledgeItems(of, isFirst ? [...found.knowledge.hits, ...found.near] : found.knowledge.hits, asked, asking)) put(item.tab, item)

  const shown = async (items: readonly WeighedItem[]): Promise<SearchEverywhereItem[]> => {
    const around = input.around ? await passagesAround(tx, items.map((i) => i.passageAt ?? null), asked?.specs ?? asked?.knowledge ?? null, of.question.marks) : []
    return items.map(({ weight: _, passageAt: __, ...item }, i) => (around[i] ? { ...item, around: around[i] } : item) as SearchEverywhereItem)
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0) + things.filter((t) => t.tab === null).length
  const base = {
    total,
    tabs: SEARCH_TABS.filter((t) => t !== 'code' && (of.offered.includes(t) || (counts.get(t) ?? 0) > 0 || t === tab)).map((t) => ({ tab: t, count: counts.get(t) ?? 0 })),
    missing: found.missing,
    notChecked: found.knowledge.notChecked,
    kept: found.knowledge.kept,
  }
  if (tab === null) {
    const inOrder = [null, ...SEARCH_TABS].map((t) => (lists.get(t) ?? []).slice(0, of.ofKind))
    return { ...base, items: await shown(bestOfEach(inOrder, limit)), nextCursor: null }
  }
  const read = tab === 'knowledge' ? found.knowledge.count : (found.passages.counts[tab] ?? 0)
  const more = of.offset + limit < read && of.page < SPECS_SEARCH_LIMITS.pages
  return {
    ...base,
    items: await shown((lists.get(tab) ?? []).slice(0, SPECS_SEARCH_LIMITS.pageMax)),
    nextCursor: more ? encodeSpecsSearchCursor({ page: of.page + 1, offset: of.offset + limit, ...(words === undefined ? {} : { words }) }) : null,
    ...(words === undefined ? {} : { partly: true as const }),
  }
}

/** The documents that were named and have no passage with the words, or whose criterion was: by their first passage. */
async function leadOf(of: PageOf, passed: ReadonlySet<string>): Promise<Array<WeighedItem & { kind: 'passage' }>> {
  const rows = of.lead.filter((h) => h.place !== undefined || !passed.has(h.objectId))
  const results = await withPlaces(of, await resultsOf(of.tx, [...rows], of.known, of.question.marks))
  return results.map((hit) => ({
    kind: 'passage',
    tab: tabOfDocument(hit.documentKind),
    hit,
    ...(rows.find((r) => r.objectId === hit.objectId)?.place ? { criterion: rows.find((r) => r.objectId === hit.objectId)!.place! } : {}),
    weight: { isNamed: true, isPast: false, isExact: true, inTitle: true, apart: 0 },
    passageAt: sourceOf(rows.find((r) => r.objectId === hit.objectId)),
  }))
}

/** Where the passage of a row is read; a criterion that was named has its own words alone. */
const sourceOf = (row: HitRow | undefined): PassageSource => (row && !row.id.startsWith('criterion ') ? { chunk: row.id } : { text: row?.snippet ?? '' })

/** The tab of a document, as `spec_search_everywhere` has it. */
function tabOfDocument(kind: string | undefined): SearchTab {
  if (kind === 'design' || kind === 'system_design' || kind === 'contract') return 'designs'
  if (kind === 'tasks') return 'work'
  return kind === 'skill' ? 'skills' : 'requirements'
}

const withPlaces = async ({ tx, input }: PageOf, items: Awaited<ReturnType<typeof resultsOf>>) => (input.placeId === undefined ? items : withPlace(tx, items, input.placeId))

/** Search passages as results: at the criterion that has the words, where the passage is one of a page of requirements. */
async function passageItems(of: PageOf, rows: PassageRow[], asking: number): Promise<WeighedItem[]> {
  const { tx, question } = of
  const wanted = of.input.tab === null ? rows : rows.filter((r) => r.tab === of.input.tab)
  await readUnmarked(tx, wanted as HitRow[], question.marks)
  const passages = wanted.filter(isPassage)
  const criteria = await criteriaOf(tx, passages, question.marks)
  for (const row of passages) {
    const criterion = criteria.get(row.id)
    if (criterion) row.place = criterion
  }
  const results = await resultsByRow(tx, passages, of.known, question.marks)
  const placed = new Map((await withPlaces(of, [...results.values()])).map((hit, i) => [[...results.keys()][i]!, hit]))
  const messages = await feedbackItems(of, wanted.filter((r) => !isPassage(r)), asking)
  return wanted.flatMap((row): WeighedItem[] => {
    const message = messages.get(row.id)
    if (message) return [message]
    const hit = placed.get(row.id)
    if (!hit) return []
    const criterion = criteria.get(row.id)
    return [{ kind: 'passage', tab: row.tab, hit, ...(criterion ? { criterion } : {}), ...(row.isPast ? { past: true as const } : {}), weight: weightOf(row, hit.snippet, asking), passageAt: { chunk: row.id } }]
  })
}

const weightOf = (row: Pick<PassageRow, 'isNamed' | 'isPast' | 'exactHit' | 'titleHit'>, snippet: SpecsSearchSnippet, asking: number): Weight => ({
  isNamed: row.isNamed,
  isPast: row.isPast,
  isExact: row.exactHit,
  inTitle: row.titleHit,
  apart: wordsApart(snippet, asking),
})

/** Messages of Feedback as results, by the id of their passage; one that went meanwhile is left out. */
async function feedbackItems(of: PageOf, rows: readonly PassageRow[], asking: number): Promise<Map<string, WeighedItem>> {
  if (rows.length === 0) return new Map()
  const { tx, question } = of
  const items = await tx.named('specs.search.feedback_items')<{ id: string; number: number; title: string; source: SearchFeedback['source']; status: SearchFeedback['status']; sentAt: Date }>`
    select id, number, title, source, status, coalesce(last_at, created_at) as "sentAt" from feedback_items where org_id = ${tx.orgId} and id = any(${uuids(rows.map((r) => r.objectId))}::uuid[])`
  const byId = new Map(items.map((i) => [i.id, i]))
  const org = await orgSlugOf(tx)
  return new Map(
    rows.flatMap((row): Array<[string, WeighedItem]> => {
      const item = byId.get(row.objectId)
      const project = of.known.get(row.projectId)
      if (!item || !project) return []
      const key = feedbackKey(item.number)
      const headline = row.snippet ?? ''
      const snippet = snippetMarks(row.whole ? markedSnippet(headline, question.marks, MARK_START, MARK_END) : headline, SPECS_SEARCH_LIMITS.snippetChars)
      const url = `/o/${enc(org)}/specs/${enc(project.key)}/feedback/${key}`
      const { title, source, status } = item
      return [[row.id, { kind: 'feedback', tab: 'feedback', id: item.id, projectId: project.id, projectKey: project.key, key, title, source, status, snippet, url, sentAt: new Date(item.sentAt).toISOString(), ...(row.isPast ? { past: true as const } : {}), weight: weightOf(row, snippet, asking), passageAt: { chunk: row.id } }]]
    }),
  )
}

/** Passages of Knowledge as results, with the words marked in every form that their language has. */
async function knowledgeItems(of: PageOf, hits: readonly EverywhereHit[], asked: Asked | null, asking: number): Promise<WeighedItem[]> {
  if (hits.length === 0) return []
  const { tx, question } = of
  const shown = hits.map(({ hit }) => plainPassage(hit.name, of.input.around ? snippetOf(hit.snippet, KNOWLEDGE_SNIPPET_CHARS, asked?.text ?? '') : hit.snippet).replace(/\s+/g, ' ').trim())
  const marks = asked?.knowledge ? await markWords(tx, shown, asked.knowledge, question.marks) : shown.map(() => [])
  const org = await orgSlugOf(tx)
  return hits.map(({ hit: { snippet: whole, score: _, ...hit }, changedAt, passages, isPast, isExact, isNamed }, i) => {
    const snippet = { text: shown[i]!, marks: marks[i]!.slice(0, MARKS_MAX) }
    // a file in somebody's private area is a file of the project to them
    // a private page is one of the project that was searched, and so is a file that another project shares with it
    const searched = of.known.get(of.input.projectId ?? '')
    const project = hit.projectId === null ? null : hit.private ? searched : (of.known.get(hit.projectId) ?? searched)
    const place = project ? `/o/${enc(org)}/specs/${enc(project.key)}/knowledge/${hit.fileId}` : `/o/${enc(org)}/specs/knowledge/file/${hit.fileId}`
    const weight = { isNamed, isPast, isExact, inTitle: titleHasWords([hit.name, ...hit.headingPath].join(' '), snippet), apart: wordsApart(snippet, asking) }
    return {
      kind: 'knowledge', tab: 'knowledge', hit: hit.private ? { ...hit, projectId: searched?.id ?? null } : hit, projectKey: project?.key ?? null, snippet, url: `${place}${hit.passage ? `?passage=${hit.passage}` : ''}`,
      changedAt: changedAt.toISOString(), passages, ...(isPast ? { past: true as const } : {}), weight, passageAt: { text: plainPassage(hit.name, whole) },
    }
  })
}

/** Marks that one snippet can hold. */
const MARKS_MAX = 200
