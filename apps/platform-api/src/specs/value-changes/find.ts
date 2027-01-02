/**
 * SOU-3: every place of a project that still has the old value, the old name or the rule that is gone: its pages and their names, test
 * cases and test data, open work items, terms, open comments, drawings, the lines of code that requirements rest on, and the newest
 * release. No model is asked (`@nexgile/spec-model/value-places`, `name-places`). PostgreSQL picks the texts that may have it, and only
 * those are read.
 *
 * What nobody may change is found too: finished work, approved and signed pages, a released version, and the files of Knowledge (`stays`).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES, testCaseKey, VALUE_CHANGE_LIMITS, workItemKey, type TestDataPlan, type ValuePlaceFoundOn } from '@nexgile/platform-client'
import { betweenPattern, namePattern, valuePattern } from '@nexgile/spec-model/value-search'
import { placesOfName, placesOfRule } from '@nexgile/spec-model/name-places'
import { exampleSays, isBetweenAt, likeness, piecesWith, placeSays, placesBetween, placesOfValue, refsOf, stemsIn, textPieces, valueLanguageOf, type Place, type TextPiece, type ValueFit } from '@nexgile/spec-model/value-places'
import { goneWords, nearRule, tellingWords, type NearRule } from '@nexgile/spec-model/decided-rules'
import { splitRuleRef } from '@nexgile/spec-model/feature-rules'
import { turnedFacts } from '@nexgile/spec-model/what-changed'
import type { ValueLanguage } from '@nexgile/spec-model/written-values'
import { ofProject } from '../../knowledge/shared/rule.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'
import type { WorkItemRow } from '../work-items/records.ts'
import { hasTaskLine } from '../work-items/records.ts'
import { LOOKED_AT } from './notice.ts'
import { isExample, isForPeople, type Facts, type FoundPlace } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const L = VALUE_CHANGE_LIMITS
const SENTENCE = 1200
const NAME = 400
/** Texts of one kind that are read: more of them have the old value than anybody could look at. */
const TEXTS = 2000

export interface Hit extends Place {
  nowText: string | null
  isGrammar: boolean
  fit: ValueFit
}

/** Finds the places of a text; `isTest`: the edges of a limit count too. */
export type Finder = (pieces: readonly TextPiece[], options?: { isTest?: boolean; language?: ValueLanguage | null }) => Hit[]

/**
 * `withExamples`: of a value also the sentences with one between the old and the new one, which is on the other side of the limit now: "an invoice of
 * 6,000 euros needs two approvals". Nothing in them says the old value; only an agent can tell whether the limit decides what they say (`isExample`).
 */
export function finderOf(facts: Facts, { withExamples = false }: { withExamples?: boolean } = {}): Finder {
  if (facts.kind === 'value') {
    return (pieces, { isTest = false, language = null } = {}) => [
      ...placesOfValue(pieces, facts.was, { isTest }).map((p) => {
        const says = placeSays(p, facts.was, facts.now, language)
        return { ...p, nowText: says?.text ?? null, isGrammar: says?.grammar ?? false }
      }),
      ...(withExamples ? placesBetween(pieces, facts.was, facts.now).filter((p) => isBetweenAt(p.sentence, p.at, facts.was, facts.now)).map((p) => {
        const says = exampleSays(p, facts.was, facts.now, language)
        return { ...p, nowText: says?.text ?? null, isGrammar: says?.grammar ?? false, fit: 'like' as const }
      }) : []),
    ]
  }
  if (facts.kind === 'name') return (pieces, { language } = {}) => placesOfName(pieces, facts, language ?? facts.language).map(({ text, ...p }) => ({ ...p, nowText: text, isGrammar: false, fit: 'same' }))
  // something new has no old words that a page could still have
  if (facts.now === facts.text) return () => []
  // a sentence that says it again goes, or says what was decided when it is the same one; one that only names it is a person's to write
  const now = (written: string): string | null => {
    if (facts.now === undefined) return ''
    const { lead, rest } = splitRuleRef(written)
    // a long one was cut when it was kept
    return rest === facts.text && !facts.now.endsWith('…') ? lead + facts.now : null
  }
  // the page that was changed says what was decided, and often in almost the same words
  const [before, after] = [stemsIn(facts.text), facts.now === undefined ? null : stemsIn(facts.now)]
  const isNew = (written: string): boolean => {
    const said = stemsIn(splitRuleRef(written).rest)
    return after !== null && likeness(said, after) >= likeness(said, before)
  }
  return (pieces) => placesOfRule(pieces, facts).filter((p) => p.how !== 'says' || !isNew(p.written)).map(({ how, ...p }) => ({ ...p, nowText: how === 'says' ? now(p.written) : null, isGrammar: false, fit: how === 'says' ? 'like' : 'same' }))
}

/** What `textPieces` takes to read only what may have it; undefined: everything. */
export const piecesOf = (facts: Facts, { withExamples = false }: { withExamples?: boolean } = {}): RegExp | undefined => (facts.kind === 'value' ? piecesWith(facts.was, withExamples ? facts.now : undefined) : facts.kind === 'name' ? new RegExp(namePattern(facts.was), 'iu') : undefined)

const ESCAPE = /[.*+?^${}()|[\]\\]/g
/** Whether a text of the database may have it. */
function mayHave(tx: OrgTx, facts: Facts, { isNear = false, withExamples = false }: { isNear?: boolean; withExamples?: boolean } = {}): (text: SqlFragment) => SqlFragment {
  if (facts.kind === 'rule' && isNear) {
    const words = tellingWords(facts)
    const least = Math.max(1, Math.min(2, words.length))
    const has = (text: SqlFragment, some: readonly string[]) => tx.fragment`(select count(*) from unnest(string_to_array(${some.join(' ')}, ' ')) telling_word where telling_word <> '' and ${text} ~* telling_word)`
    // each word is asked for alone, and those that are there are counted; one that only the old rule has is enough
    return (text) => tx.fragment`(${has(text, words)} >= ${least} or ${has(text, goneWords(facts))} > 0)`
  }
  if (facts.kind !== 'rule') {
    const examples = facts.kind === 'value' && withExamples ? betweenPattern(facts.was, facts.now) : null
    const pattern = facts.kind === 'value' ? [valuePattern(facts.was), ...(examples ? [examples] : [])].join('|') : namePattern(facts.was)
    return (text) => tx.fragment`${text} ~* ${pattern}`
  }
  const ref = facts.ref === null ? null : facts.ref.replace(ESCAPE, '\\$&')
  // whoever says it again uses most of its long words
  const [a = null, b = null, c = null, d = null] = [...new Set(stemsIn(facts.text))].toSorted((x, y) => y.length - x.length).slice(0, 4)
  const has = (text: SqlFragment, word: string | null) => tx.fragment`coalesce((${text} ~* ${word === null ? null : word.replace(ESCAPE, '\\$&')}::text)::int, 0)`
  return (text) => tx.fragment`(coalesce(${text} ~* ${ref}::text, false) or ${has(text, a)} + ${has(text, b)} + ${has(text, c)} + ${has(text, d)} >= 2)`
}

const short = (text: string, max: number): string => {
  const signs = [...text]
  return signs.length <= max ? text : `${signs.slice(0, max - 1).join('')}…`
}
/** A sentence that is too long to keep is cut on both sides of what was found. */
function cutAround(sentence: string, at: number, written: string): { sentence: string; at: number } {
  if (sentence.length <= SENTENCE) return { sentence, at }
  const from = Math.max(0, Math.min(at - 500, sentence.length - SENTENCE + 4))
  const piece = sentence.slice(from, from + SENTENCE - 4).replace(/^[\udc00-\udfff]/, ' ').replace(/[\ud800-\udbff]$/, '')
  return { sentence: `${from > 0 ? '…' : ''}${piece}${from + SENTENCE - 4 < sentence.length ? '…' : ''}`, at: Math.min(at - from + (from > 0 ? 1 : 0), SENTENCE - Math.min(written.length, SENTENCE)) }
}
/** The lines of a text that is written as it is: a field of a work item, a step of a test. */
export const linesOf = (text: string, kind: TextPiece['kind'] = 'text', from = 1): TextPiece[] => text.split('\n').flatMap((line, i) => (line.trim() === '' ? [] : [{ kind, text: line, line: from + i, endLine: from + i, headings: [] }]))

type Where = Pick<FoundPlace, 'foundOn' | 'name'> & Partial<Pick<FoundPlace, 'documentId' | 'specId' | 'objectId' | 'pageKind' | 'field' | 'path' | 'stays'>>
function placeFrom(where: Where, hit: Hit, more: Partial<Pick<FoundPlace, 'ref' | 'heading' | 'line'>> = {}): FoundPlace | null {
  // a sentence of the size of a page is nothing that a program exchanges
  if (hit.written.length > SENTENCE || hit.written === '' || (hit.nowText?.length ?? 0) > SENTENCE) return null
  // the number of a rule is said beside its sentence
  const lead = splitRuleRef(hit.sentence).lead.length
  const own = lead <= hit.at ? lead : 0
  return {
    documentId: null,
    specId: null,
    objectId: null,
    pageKind: null,
    field: null,
    path: null,
    stays: null,
    ref: null,
    line: null,
    ...where,
    name: short(where.name, NAME),
    ...more,
    heading: more.heading ? short(more.heading, 300) : null,
    ...cutAround(hit.sentence.slice(own), hit.at - own, hit.written),
    written: hit.written,
    mark: hit.mark,
    nowText: hit.nowText,
    isGrammar: hit.isGrammar,
    fit: hit.fit,
    ...(hit.before === undefined ? {} : { before: hit.before }),
  }
}

export interface PageRow {
  id: string
  specId: string | null
  kind: string
  title: string
  specTitle: string | null
  markdown: string
  stays: FoundPlace['stays']
}
/** The sentences of a page that an agent named before, as far as they stand there still. */
export function placesStillThere(page: PageRow, facts: RuleFacts, written: ReadonlySet<string>): FoundPlace[] {
  const near = nearRule(facts)
  return placesOnPage(page, facts, (pieces) => near.find(pieces).filter((p) => written.has(p.written)).map((p) => ({ ...p, nowText: null, isGrammar: false, fit: 'like' as const })))
}
const EXAMPLES = { withExamples: true } as const
/** The places of one page. */
export function placesOnPage(page: PageRow, facts: Facts, find: Finder = finderOf(facts, EXAMPLES), only = piecesOf(facts, EXAMPLES)): FoundPlace[] {
  const pieces = textPieces(page.markdown, only)
  if (pieces.length === 0) return []
  const hits = find(pieces, { language: valueLanguageOf(page.markdown.slice(0, 20_000)) })
  if (hits.length === 0) return []
  const refOf = refsOf(page.markdown, page.kind)
  const where: Where = { foundOn: 'page', name: page.specTitle ?? page.title, documentId: page.id, specId: page.specId, pageKind: page.kind, stays: page.stays }
  return hits.flatMap((h) => placeFrom({ ...where, field: h.piece.kind === 'code' || h.piece.kind === 'drawing' ? 'code' : null }, h, { ref: refOf(h.piece.line), heading: h.piece.headings.at(-1) ?? null, line: h.piece.line }) ?? [])
}
const titlePiece = (text: string): TextPiece[] => [{ kind: 'heading', text, line: 1, endLine: 1, headings: [] }]
/** The name of a page, and of a change, which is the name of its pages. */
function placesInTitle(page: Omit<PageRow, 'markdown'>, find: Finder): FoundPlace[] {
  if (page.specId !== null) return []
  return find(titlePiece(page.title), { language: valueLanguageOf(page.title) }).flatMap((h) => placeFrom({ foundOn: 'title', name: page.title, documentId: page.id, pageKind: page.kind, stays: page.stays }, h) ?? [])
}

/** Why nobody may change a page now. */
const STAYS = (tx: OrgTx) => tx.fragment`
  case when s.finished_at is not null then 'finished'
    when d.lock = 'approved' and exists (select 1 from approval_signatures g where g.org_id = d.org_id and g.document_id = d.id) then 'signed'
    when d.lock = 'approved' then 'approved' end`
/** Pages in the order in which people think of them: what the product does before how it is built. */
const PAGE_ORDER = ['feature', 'requirements', 'bugfix', 'product', 'steering', 'design', 'system_design', 'contract', 'tasks']

export async function pageRows(tx: OrgTx, projectId: string, where: SqlFragment): Promise<PageRow[]> {
  return tx.named('specs.value_changes.pages')<PageRow>`
    select d.id, d.spec_id as "specId", d.kind, d.title, s.title as "specTitle", d.markdown, ${STAYS(tx)} as stays
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.retired_at is null and s.deleted_at is null and ${where}
    order by ${nameOrder(tx, tx.fragment`coalesce(s.title, d.title)`)}, d.kind, d.id limit ${TEXTS}`
}

interface CaseRow {
  id: string
  number: number
  title: string
  description: string
  preconditions: string
  steps: Array<{ action: string; expected: string }>
}
interface ItemRow extends Pick<WorkItemRow, 'taskRef' | 'detachedAt' | 'status'> {
  id: string
  number: number
  title: string
  purpose: string
  acceptance: string[]
  outOfScope: string
}

/** The texts of a test case by the names of their fields, in the order in which they are read. */
export const caseFields = (c: Pick<CaseRow, 'title' | 'description' | 'preconditions' | 'steps'>): Array<[string, string]> => [
  ['title', c.title],
  ['description', c.description],
  ['preconditions', c.preconditions],
  ...c.steps.flatMap((s, i): Array<[string, string]> => [
    [`steps.${i}.action`, s.action],
    [`steps.${i}.expected`, s.expected],
  ]),
]
export const itemFields = (i: Pick<ItemRow, 'title' | 'purpose' | 'acceptance' | 'outOfScope'>, isTitleOwn: boolean): Array<[string, string]> => [
  ...(isTitleOwn ? ([['title', i.title]] as Array<[string, string]>) : []),
  ['purpose', i.purpose],
  ...i.acceptance.map((text, n): [string, string] => [`acceptance.${n}`, text]),
  ['outOfScope', i.outOfScope],
]

const STYLE = /<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)|<!--[\s\S]*?(?:-->|$)/gi
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', pound: '£', yen: '¥' }
/** What a drawing says to who looks at it: the words between its marks. */
export function wordsOfDrawing(html: string): string {
  const shown = html.replace(STYLE, '\n')
  // behind the last `>` no mark ends any more, and nothing is to be looked for from each `<`
  const end = shown.lastIndexOf('>') + 1
  const words = shown
    .slice(0, end)
    .replace(/<\/?(?:b|i|em|strong|span|a|small|u|mark|sup|sub)\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, '\n')
  return `${words}${shown.slice(end)}`.replace(/&(?:#(\d{1,6})|([a-z]{1,40}));/gi, (all, code: string | undefined, name: string | undefined) =>
    code ? String.fromCodePoint(Math.min(Number(code), 0x10ffff)) : (ENTITIES[name!.toLowerCase()] ?? all),
  )
}

/** Other requests are answered between two texts. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

export interface FoundPlaces {
  places: FoundPlace[]
  /** Those beyond the most that are kept. */
  more: number
}

/** Examples beside the old limit that an agent is asked about: each one is a guess, and a wide change has hundreds. */
const EXAMPLES_MOST = 60
/** Passages of files that are named: nobody reads more of them beside a page. */
const FILE_PLACES = 20

/**
 * Every place of the project, the page where it changed first and what nobody may change last. `inFiles`: also the files of Knowledge that still
 * say the old value, but the one in which it was decided (`decidedIn`), which names both.
 */
export async function findPlaces(tx: OrgTx, projectId: string, facts: Facts, origin: { documentId: string }, inFiles?: { decidedIn: string | null }): Promise<FoundPlaces> {
  const search: Search = { facts, may: mayHave(tx, facts), find: finderOf(facts), only: piecesOf(facts), isNear: false }
  // an example is for who writes the pages, the tests and the work: a comment, a drawing, a line of code and a release only say the old value
  const texts: Search = { ...search, may: mayHave(tx, facts, EXAMPLES), find: finderOf(facts, EXAMPLES), only: piecesOf(facts, EXAMPLES) }
  const inTexts = await placesInTexts(tx, projectId, texts, origin)
  // read after everything that has the old value; where nobody can write, an example says what was true then
  const examples = inTexts.filter((p) => isExample(p, facts) && isForPeople(p)).slice(0, EXAMPLES_MOST)
  const out = [...inTexts.filter((p) => !isExample(p, facts)), ...(await placesInTheRest(tx, projectId, search)), ...examples]
  // the list is about what somebody can change: for a file alone nobody is asked to look at one
  if (inFiles && facts.kind === 'value' && out.some(isForPeople)) out.push(...(await placesInFiles(tx, projectId, search, inFiles.decidedIn)))
  const places = [...out.filter((p) => p.stays === null), ...out.filter((p) => p.stays !== null)]
  return { places: places.slice(0, L.places), more: Math.max(0, places.length - L.places) }
}

/** The sentences that speak of the same things as the rule that `near` knows, those that have most of it first: an agent reads which of them still tell the old one. */
export async function findNearPlaces(tx: OrgTx, projectId: string, facts: RuleFacts, near: NearRule, origin: { documentId: string }, max: number): Promise<FoundPlace[]> {
  const find: Finder = (pieces) => near.find(pieces).map((p) => ({ ...p, nowText: null, isGrammar: false, fit: 'like' }))
  const out = await placesInTexts(tx, projectId, { facts, may: mayHave(tx, facts, { isNear: true }), find, only: undefined, isNear: true }, origin)
  return out
    .filter((p) => isForPeople(p) && (near.isNear(p.written) || near.goesOn(p)) && !near.saysNew(p.written))
    .map((p, i) => ({ p, i, weight: Math.max(near.weigh(p.written), near.goesOn(p) ? near.weigh(p.before!) : 0) }))
    .sort((a, b) => b.weight - a.weight || a.i - b.i)
    .slice(0, max)
    .map(({ p }) => p)
}

type RuleFacts = Extract<Facts, { kind: 'rule' }>
interface Search {
  facts: Facts
  may: (text: SqlFragment) => SqlFragment
  find: Finder
  only: RegExp | undefined
  isNear: boolean
}

/** What people read and change: pages, names, tests, work items and terms. */
async function placesInTexts(tx: OrgTx, projectId: string, { facts, may, find, only, isNear }: Search, origin: { documentId: string }): Promise<FoundPlace[]> {
  const out: FoundPlace[] = []
  let read = 0
  const pause = async () => void (++read % 25 === 0 && (await breathe()))

  const pages = await pageRows(tx, projectId, tx.fragment`d.kind = any(string_to_array(${LOOKED_AT.join(',')}, ',')) and (${may(tx.fragment`d.markdown`)} or ${may(tx.fragment`d.title`)})`)
  pages.sort((a, b) => Number(b.id === origin.documentId) - Number(a.id === origin.documentId) || PAGE_ORDER.indexOf(a.kind) - PAGE_ORDER.indexOf(b.kind))
  for (const page of pages) {
    await pause()
    out.push(...placesInTitle(page, find), ...placesOnPage(page, facts, find, only))
  }
  const specs = await tx.named('specs.value_changes.spec_titles')<{ id: string; title: string; finished: boolean; documentId: string | null }>`
    select s.id, s.title, s.finished_at is not null as finished, (select d.id from spec_documents d where d.org_id = s.org_id and d.spec_id = s.id and d.deleted_at is null order by d.kind in ('requirements', 'bugfix') desc, d.created_at limit 1) as "documentId"
    from specs s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null and ${may(tx.fragment`s.title`)} order by ${nameOrder(tx, tx.fragment`s.title`)}, s.id limit ${TEXTS}`
  for (const s of specs) out.push(...find(titlePiece(s.title)).flatMap((h) => placeFrom({ foundOn: 'title', name: s.title, documentId: s.documentId, specId: s.id, stays: s.finished ? 'finished' : null }, h) ?? []))

  const cases = await tx.named('specs.value_changes.cases')<CaseRow>`
    select c.id, c.number, c.title, c.description, c.preconditions, c.steps from test_cases c
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.deleted_at is null and c.status <> 'deprecated' and ${may(tx.fragment`concat_ws(E'\\n', c.title, c.description, c.preconditions, c.steps::text)`)}
    order by c.number limit ${TEXTS}`
  for (const c of cases) {
    await pause()
    const language = valueLanguageOf(caseFields(c).map(([, text]) => text).join('\n').slice(0, 5000))
    for (const [field, text] of caseFields(c)) out.push(...find(linesOf(text), { isTest: true, language }).flatMap((h) => placeFrom({ foundOn: 'test', name: short(`${testCaseKey(c.number)} ${c.title}`, NAME), objectId: c.id, field }, h) ?? []))
  }
  // the rows are made from their plan, which is no sentence
  const sets = isNear ? [] : await tx.named('specs.value_changes.test_data')<{ id: string; name: string; plan: TestDataPlan }>`
    select id, name, plan from test_data_sets where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('draft', 'ready') and plan is not null and (keep_until is null or keep_until >= current_date)
      and ${may(tx.fragment`(plan -> 'rules')::text`)} order by ${nameOrder(tx, tx.fragment`name`)}, id limit ${TEXTS}`
  for (const set of sets) {
    await pause()
    // the rows are made from its plan: a person says what the rule is, and they are made again
    for (const [n, rule] of (set.plan.rules ?? []).entries()) out.push(...find(linesOf(rule.text), { isTest: true }).flatMap((h) => placeFrom({ foundOn: 'data', name: set.name, objectId: set.id, field: `rules.${n}` }, { ...h, nowText: null }, { ref: rule.ref ?? null }) ?? []))
  }
  const items = await tx.named('specs.value_changes.items')<ItemRow & { projectKey: string }>`
    select w.id, w.number, w.title, w.purpose, w.acceptance, w.out_of_scope as "outOfScope", w.status, w.task_ref as "taskRef", w.detached_at as "detachedAt", p.key as "projectKey"
    from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.status not in ('done', 'canceled') and ${may(tx.fragment`concat_ws(E'\\n', w.title, w.purpose, w.acceptance::text, w.out_of_scope)`)}
    order by w.number limit ${TEXTS}`
  for (const item of items) {
    await pause()
    // the name of an item that stands in the tasks of a change is that line, which is found as a place of its page
    for (const [field, text] of itemFields(item, !hasTaskLine(item))) out.push(...find(linesOf(text)).flatMap((h) => placeFrom({ foundOn: 'item', name: short(`${workItemKey(item.projectKey, item.number)} ${item.title}`, NAME), objectId: item.id, field }, h) ?? []))
  }
  const terms = await tx.named('specs.value_changes.terms')<{ id: string; term: string; meaning: string }>`
    select id, term, meaning from spec_terms where org_id = ${tx.orgId} and project_id = ${projectId} and ${may(tx.fragment`meaning`)} order by term, id limit ${TEXTS}`
  for (const t of terms) out.push(...find(linesOf(t.meaning)).flatMap((h) => placeFrom({ foundOn: 'term', name: t.term, objectId: t.id, field: 'meaning' }, h) ?? []))
  return out
}

/** What is written elsewhere: comments, drawings, the lines of code that requirements rest on, and the newest release. */
async function placesInTheRest(tx: OrgTx, projectId: string, { facts, may, find, only }: Search): Promise<FoundPlace[]> {
  let read = 0
  const pause = async () => void (++read % 25 === 0 && (await breathe()))
  const out = await placesInComments(tx, projectId, facts, may, find)
  const drawings = await tx.named('specs.value_changes.drawings')<{ id: string; title: string; html: string; documentId: string | null; stays: 'finished' | null }>`
    select w.id, w.title, v.html, d.id as "documentId", case when s.finished_at is not null then 'finished' end as stays
    from spec_drawings w join lateral (select html from spec_drawing_versions v where v.org_id = w.org_id and v.drawing_id = w.id and v.kept_at is not null order by v.number desc limit 1) v on true
      left join spec_documents d on d.org_id = w.org_id and d.id = w.document_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and d.deleted_at is null and s.deleted_at is null and ${may(tx.fragment`v.html`)} order by ${nameOrder(tx, tx.fragment`w.title`)}, w.id limit ${TEXTS}`
  for (const w of drawings) {
    await pause()
    out.push(...find(linesOf(wordsOfDrawing(w.html))).flatMap((h) => placeFrom({ foundOn: 'drawing', name: w.title, documentId: w.documentId, objectId: w.id, stays: w.stays }, { ...h, nowText: null }) ?? []))
  }
  const code = await tx.named('specs.value_changes.code')<{ repositoryId: string | null; repository: string; path: string; line: number; lines: string }>`
    select distinct on (c.repository, coalesce(c.now_path, c.path), coalesce(c.now_line_from, c.line_from)) c.repository_id as "repositoryId", c.repository, coalesce(c.now_path, c.path) as path, coalesce(c.now_line_from, c.line_from) as line, coalesce(c.now_lines, c.lines) as lines
    from requirement_source_code c join requirement_sources r on r.org_id = c.org_id and r.id = c.source_id and r.removed_at is null and r.activated_at is not null
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.state <> 'gone' and coalesce(c.now_lines, c.lines) is not null and ${may(tx.fragment`coalesce(c.now_lines, c.lines)`)}
    order by c.repository, coalesce(c.now_path, c.path), coalesce(c.now_line_from, c.line_from) limit ${TEXTS}`
  out.push(...codePlaces(code, find))
  const released = await tx.named('specs.value_changes.releases')<{ releaseId: string; release: string; documentId: string; kind: string; title: string; markdown: string }>`
    with newest as (select id, name, created_at from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and frozen_at is not null and deleted_at is null order by frozen_at desc, id desc limit 1)
    select n.id as "releaseId", n.name as release, r.document_id as "documentId", r.kind, coalesce(r.spec_title, r.title) as title, v.markdown
    from newest n join spec_release_documents r on r.org_id = ${tx.orgId} and r.release_id = n.id join spec_document_versions v on v.org_id = r.org_id and v.id = r.version_id join spec_documents d on d.org_id = r.org_id and d.id = r.document_id
    where r.kind = any(string_to_array(${LOOKED_AT.join(',')}, ',')) and ${may(tx.fragment`v.markdown`)} order by ${nameOrder(tx, tx.fragment`coalesce(r.spec_title, r.title)`)}, r.document_id limit ${TEXTS}`
  for (const r of released) {
    await pause()
    // one line for each page of a release: nobody goes through what cannot change
    const [first] = placesOnPage({ id: r.documentId, specId: null, kind: r.kind, title: r.title, specTitle: null, markdown: r.markdown, stays: 'released' }, facts, find, only)
    if (first) out.push({ ...first, foundOn: 'release', objectId: r.releaseId, name: short(`${r.release}: ${r.title}`, NAME), nowText: null })
  }
  return out
}

/** What only says how a line of a file is shown: a sign of a list or a heading, and the edges of a row of a table. */
const LINE_SIGNS = /^[ \t]*(?:[-*+•][ \t]+|#{1,6}[ \t]+|\|[ \t]*)|[ \t]*\|[ \t]*$/gm
/**
 * What people wrote before it was decided otherwise: the brief, a handbook, a table. Only what counts now and everybody of the project may open: a
 * private file is nobody's business here. What was said in a meeting is no rule of the product, so transcripts and recordings are left out.
 */
async function placesInFiles(tx: OrgTx, projectId: string, { may, find }: Search, decidedIn: string | null): Promise<FoundPlace[]> {
  const rows = await tx.named('specs.value_changes.files')<{ fileId: string; name: string; chunkId: string; headingPath: string[]; text: string }>`
    select f.id as "fileId", f.name, c.id::text as "chunkId", c.heading_path as "headingPath", c.text
    from knowledge_files f join knowledge_chunks c on c.org_id = f.org_id and c.file_id = f.id and c.version = f.current_version
      join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and ${ofProject(tx, projectId)} and f.status = 'ready' and f.document_id is null and f.superseded_by is null and f.withdrawn_at is null
      and (f.valid_to is null or f.valid_to >= current_date) and f.id is distinct from ${decidedIn}::uuid
      and v.content_type <> all (string_to_array(${KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES.join(',')}, ','))
      and not exists (select 1 from knowledge_recordings k where k.org_id = f.org_id and k.file_id = f.id) and ${may(tx.fragment`c.text`)}
    order by ${nameOrder(tx, tx.fragment`f.name`)}, f.id, c.ordinal limit ${TEXTS}`
  if (rows.length === 0) return []
  const closed = new Set((await restrictedAmong(tx, projectId, await peopleOf(tx, projectId), rows.map((r) => r.fileId))).map((f) => f.id))
  const seen = new Set<string>()
  const out: FoundPlace[] = []
  for (const [n, r] of rows.entries()) {
    if (n % 25 === 24) await breathe()
    if (closed.has(r.fileId)) continue
    const found = find(linesOf(r.text.replace(LINE_SIGNS, '')), { language: valueLanguageOf(r.text.slice(0, 5000)) })
    for (const h of found) {
      // a value just beside the old one belongs to a test; and two passages of a file repeat a piece of each other
      const key = JSON.stringify([r.fileId, h.sentence, h.at])
      if (h.fit === 'near' || seen.has(key)) continue
      seen.add(key)
      const place = placeFrom({ foundOn: 'file', name: r.name, objectId: r.fileId, field: r.chunkId, stays: 'file' }, { ...h, nowText: null }, { heading: r.headingPath.at(-1) ?? null })
      if (place) out.push(place)
      if (out.length === FILE_PLACES) return out
    }
  }
  return out
}

/** What to look for in an index of code, which knows a number however its thousands are written. */
export function codeQuery({ facts }: { facts: Facts }): string | null {
  if (facts.kind === 'name') return facts.was
  // the number of a rule that says something else names it still
  if (facts.kind === 'rule') return facts.now === undefined ? facts.ref : null
  const { was } = facts
  // a small number stands everywhere, and a date or a time is hardly ever a line of code
  const count = Number((was.amount / was.times).toPrecision(12))
  if (was.unit === 'date' || was.unit === 'day' || was.unit === 'clock' || count < 10) return null
  return [...new Set([String(count), String(count).replace(/\B(?=(\d{3})+$)/g, '_'), ...(count === was.amount ? [] : [String(was.amount)])])].join(' ')
}

/** Whether the project has code that a runner can look through. */
export async function hasCode(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.value_changes.has_code')<{ has: boolean }>`
    select exists (select 1 from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and r.removed_at is null where c.org_id = ${tx.orgId} and c.project_id = ${projectId}) as has`
  return row?.has === true
}

/** Lines of code, each said once. */
export function codePlaces(rows: ReadonlyArray<{ repositoryId: string | null; repository: string; path: string; line: number; lines: string }>, find: Finder): FoundPlace[] {
  const seen = new Set<string>()
  return rows.flatMap((c) =>
    find(linesOf(c.lines, 'code', c.line)).flatMap((h) => {
      const key = JSON.stringify([c.repository.toLowerCase(), c.path, h.piece.line, h.from])
      if (seen.has(key)) return []
      seen.add(key)
      return placeFrom({ foundOn: 'code', name: c.repository, objectId: c.repositoryId, path: c.path }, { ...h, nowText: null }, { line: h.piece.line }) ?? []
    }),
  )
}

/** Open comments that quote it: the newest word of each. One that says the new one too is about the change itself. */
async function placesInComments(tx: OrgTx, projectId: string, facts: Facts, may: (text: SqlFragment) => SqlFragment, find: Finder): Promise<FoundPlace[]> {
  const rows = await tx.named('specs.value_changes.comments')<{ id: string; threadId: string; documentId: string; kind: string; title: string; body: string }>`
    select distinct on (t.id) c.id, t.id as "threadId", t.document_id as "documentId", d.kind, coalesce(s.title, d.title) as title, c.body
    from spec_comment_threads t join spec_comments c on c.org_id = t.org_id and c.thread_id = t.id and c.deleted_at is null
      join spec_documents d on d.org_id = t.org_id and d.id = t.document_id and d.deleted_at is null and d.retired_at is null left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'open' and (t.kind is null or not exists (select 1 from value_change_places f where f.org_id = t.org_id and f.flag_id = t.id)) and s.deleted_at is null and s.finished_at is null and ${may(tx.fragment`c.body`)}
    order by t.id, c.seq desc limit ${TEXTS}`
  const next = finderOf(turned(facts))
  return rows.flatMap((c) => {
    if (facts.kind !== 'rule' && next(linesOf(c.body)).some((h) => h.fit === 'same' || h.fit === 'bare')) return []
    const [hit] = find(linesOf(c.body))
    return hit ? (placeFrom({ foundOn: 'comment' satisfies ValuePlaceFoundOn, name: c.title, documentId: c.documentId, pageKind: c.kind, objectId: c.threadId, field: c.id }, hit) ?? []) : []
  })
}
/** The other way round: from the new one back to the old one. */
export const turned = (facts: Facts): Facts => turnedFacts(facts) ?? facts
