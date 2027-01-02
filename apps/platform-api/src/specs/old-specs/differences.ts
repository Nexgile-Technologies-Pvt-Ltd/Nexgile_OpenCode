/**
 * OLD-4: where the code and the old files of a plan differ, by kind (docs/specs/old-specs.md). One list of them, read once: the
 * numbers of the panel, its lists and the card of the step in "Old system" all come from {@link differencesOf}.
 *
 * - Every difference counts, also one in a file that the person may not read: they see its kind and what holds today, and neither
 *   the file nor a word of it. So the rows are read as the platform, and everything of an old file as the person.
 * - What is counted: a statement that a document of today says otherwise, or that the code decides otherwise; a statement that neither has
 *   (what the code does and no document says is a gap of the documents, and is listed as such by the findings of the plan); and
 *   the rules of the code that no old file speaks of (`old_spec_rules`).
 * - Near-copies that say the same are one difference.
 */
import type { OrgTx } from '@nexgile/db'
import {
  OLD_SPEC_DIFFERENCE_KINDS,
  OLD_SPEC_DIFFERENCE_LIMITS,
  type ListOldSpecDifferencesQuery,
  type OldSpecDecision,
  type OldSpecDifference,
  type OldSpecDifferenceKind,
  type OldSpecDifferences,
  type OldSpecDifferenceState,
  type OldSpecHandbookSide,
  type OpenPointKind,
  type OpenPointState,
  type RuleVerdict,
} from '@nexgile/platform-client'
import { testBugKey } from '@nexgile/platform-client/schemas/specs-tests'
import { sentencesTouched } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { folded, foldedIn } from '../../text-search/looked-for.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { calledOutdated, type QuotedSide } from '../open-points/alike.ts'
import { peopleOf } from '../parity/reads.ts'
import { textArray } from '../requirement-sources.ts'
import { CODE_OF_RULES, RULES, wordingKey } from '../rule-certainty.ts'
import { codeLinesUrl, type CodeRepositoryAddress } from '../rule-evidence/rows.ts'
import { decidingLines, rulesWithCode } from '../rule-verdicts/evidence.ts'
import { uuidArray } from '../work-items/rules.ts'
import { addressesOf, NOWHERE } from './addresses.ts'
import { bySentence, standOf, type Decided, type ExpertAnswer, type NowSide, type PointOfDifference, type Sides } from './known.ts'
import type { CodePlace, PlanRow } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

const L = OLD_SPEC_DIFFERENCE_LIMITS

export const sha256 = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')
/** The sentences that these words touch, as the sides of an open point keep them. */
export const sentenceKeys = (words: string, passages?: Parameters<typeof sentencesTouched>[1]): string[] => {
  const sentences = sentencesTouched(words, passages)
  return (sentences.length > 0 ? sentences : ['']).slice(0, 200).map(sha256)
}

export interface DecisionRow extends Decided {
  id: string
  kind: OldSpecDifferenceKind
  reason: string | null
  nowText: string | null
  ruleId: string | null
  documentId: string | null
  pointId: string | null
  pointNumber: number | null
  bug: { id: string; number: number } | null
  expertId: string | null
  by: string | null
  at: Date
}

/** A difference as it is counted: no word of either side. */
export interface Difference extends Sides {
  /** What the findings of near-copies share, or the id of the rule's row. */
  id: string
  kind: OldSpecDifferenceKind
  state: OldSpecDifferenceState
  amount: number | null
  /** The files that say it; empty: none does. */
  fileIds: string[]
  ruleId: string | null
  documentId: string | null
  point: (PointOfDifference & { id: string; number: number; kind: OpenPointKind; verdict: RuleVerdict | null; /** Its decision says what an old file says. */ followsOld: boolean }) | null
  decision: DecisionRow | null
}

interface FindingLight {
  sameId: string
  kind: 'differs' | 'only_old'
  codeState: 'otherwise' | 'not_found' | 'not_looked' | null
  difference: 'value' | 'condition' | 'period' | null
  amount: number | null
  oldKeys: string[]
  nowKeys: string[]
  /** Of a row of before OLD-4, which has no keys: its words. */
  quote: string | null
  documentQuote: string | null
  fileId: string
  ruleId: string | null
  documentId: string | null
  pointId: string | null
}

const kindOf = (f: Pick<FindingLight, 'kind' | 'codeState' | 'difference'>): OldSpecDifferenceKind => (f.kind === 'differs' || f.codeState === 'otherwise' ? (f.difference ?? 'condition') : 'only_handbook')
const sideOf = (f: Pick<FindingLight, 'kind' | 'codeState'>): NowSide => (f.kind === 'differs' ? 'said' : f.codeState === 'otherwise' ? 'code' : 'none')

/** What was decided about differences in the project, the newest first. `answer`: of the expert who was asked, or of whom the rule was passed on to. */
export async function decisionsOf(tx: OrgTx, projectId: string): Promise<DecisionRow[]> {
  const rows = await tx.named('specs.old_specs.decisions')<Omit<DecisionRow, 'bug'> & { bugId: string | null; bugNumber: number | null }>`
    select x.id, x.kind, x.outcome, x.reason, x.old_keys as "oldKeys", x.now_keys as "nowKeys", x.now_side as "nowSide", x.now_text as "nowText", x.rule_id as "ruleId", x.document_id as "documentId", x.point_id as "pointId",
      p.number as "pointNumber", p.state as point, coalesce(p.decided_at > x.decided_at, false) as "isOverruled", b.id as "bugId", b.number as "bugNumber", x.expert_user_id as "expertId", x.decided_by as by, x.decided_at as at,
      (select c.state from rule_checks c where x.outcome = 'expert' and c.org_id = x.org_id and c.rule_id = x.rule_id and c.wording_key = any(x.now_keys)
        order by (c.expert_user_id is not distinct from x.expert_user_id) desc, (c.state = 'waiting') desc, c.updated_at desc, c.id limit 1) as answer
    from old_spec_decisions x left join open_points p on p.org_id = x.org_id and p.id = x.point_id left join test_bugs b on b.org_id = x.org_id and b.id = x.bug_id and b.deleted_at is null
    where x.org_id = ${tx.orgId} and x.project_id = ${projectId} order by x.decided_at desc, x.id desc`
  return rows.map(({ bugId, bugNumber, ...r }) => ({ ...r, bug: bugId === null ? null : { id: bugId, number: bugNumber! } }))
}

/** The open points of differences, with the sentences that their sides stand on. */
async function pointsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, NonNullable<Difference['point']>>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.old_specs.points')<{ id: string; number: number; kind: OpenPointKind; state: OpenPointState; verdict: RuleVerdict | null; followsOld: boolean }>`
    select p.id, p.number, p.kind, p.state, p.verdict, p.verdict = 'fix' or exists (select 1 from open_point_sides s where s.org_id = p.org_id and s.id = p.chosen_side and s.kind = 'knowledge') as "followsOld"
    from open_points p where p.org_id = ${tx.orgId} and p.id = any(${uuidArray([...ids])}::uuid[])`
  const sides = await tx.named('specs.old_specs.point_sentences')<{ pointId: string; keys: string[] }>`
    select point_id as "pointId", passage_keys as keys from open_point_sides where org_id = ${tx.orgId} and point_id = any(${uuidArray([...ids])}::uuid[])`
  const keys = Map.groupBy(sides, (s) => s.pointId)
  return new Map(rows.map((r) => [r.id, { ...r, keys: new Set((keys.get(r.id) ?? []).flatMap((s) => s.keys)) }]))
}

/** Every difference between the code and the old files of a plan, whoever may read the files, those with the largest amounts of money first; and how many rules the files have too. `at` null: the rules as they were read last. */
export async function differencesOf(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId'>, at: Date | null): Promise<{ all: Difference[]; same: number }> {
  if (at) await syncProjectRules(tx, plan.projectId, at)
  // the words of old rows are read for their keys and go nowhere
  const findings = await tx.readFilesAs('platform', () => tx.named('specs.old_specs.differences')<FindingLight>`
    select x.same_id as "sameId", x.kind, x.code_state as "codeState", x.difference, x.amount::float8 as amount, x.old_keys as "oldKeys", x.now_keys as "nowKeys",
      case when cardinality(x.old_keys) = 0 then x.quote end as quote, case when cardinality(x.now_keys) = 0 then x.document_quote end as "documentQuote",
      o.file_id as "fileId", x.rule_id as "ruleId", x.document_id as "documentId", x.point_id as "pointId"
    from old_spec_findings x join old_spec_files o on o.org_id = x.org_id and o.id = x.plan_file_id join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'
    where x.org_id = ${tx.orgId} and x.plan_id = ${plan.id} and x.code_state is distinct from 'found' order by x.id`)
  // read one after the other: PostgreSQL knows nothing yet of rows that were just written, and joins them rule by rule
  const documents = await tx.named('specs.old_specs.features')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${plan.projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null`
  const now = new Map((await tx.named('specs.old_specs.rules_now')<{ id: string; documentId: string; textKey: string }>`
    select id, document_id as "documentId", text_key as "textKey" from feature_rules where org_id = ${tx.orgId} and document_id = any(${uuidArray(documents.map((d) => d.id))}::uuid[]) and gone_at is null`).map((r) => [r.id, r]))
  const known = await tx.named('specs.old_specs.rules_known')<{ id: string; ruleId: string; textKey: string; state: 'same' | 'only_code'; amount: number | null }>`
    select id, rule_id as "ruleId", text_key as "textKey", state, amount::float8 as amount from old_spec_rules where org_id = ${tx.orgId} and plan_id = ${plan.id} and state in ('same', 'only_code') order by id`
  // what was said of a rule holds for the words it had
  const rules = known.flatMap((k) => (now.get(k.ruleId)?.textKey === k.textKey ? [{ ...k, documentId: now.get(k.ruleId)!.documentId }] : []))
  const points = await pointsOf(tx, [...new Set(findings.flatMap((f) => f.pointId ?? []))])
  const decisions = bySentence(await decisionsOf(tx, plan.projectId))
  const stands = (d: Omit<Difference, 'state' | 'decision'>): Difference => {
    const { state, by } = standOf(d, d.point, decisions(d))
    return { ...d, state, decision: by }
  }
  const all = [
    ...[...Map.groupBy(findings, (f) => f.sameId)].map(([id, alike]) => {
      const f = alike[0]!
      const point = alike.map((a) => a.pointId).find((p) => p !== null)
      return stands({
        id,
        kind: kindOf(f),
        amount: f.amount,
        oldKeys: f.oldKeys.length > 0 ? f.oldKeys : sentenceKeys(f.quote ?? ''),
        nowSide: sideOf(f),
        nowKeys: f.nowKeys.length > 0 || f.kind === 'only_old' ? f.nowKeys : f.ruleId ? [wordingKey(f.documentQuote ?? '')] : sentenceKeys(f.documentQuote ?? ''),
        fileIds: [...new Set(alike.map((a) => a.fileId))],
        ruleId: f.ruleId,
        documentId: f.documentId,
        point: (point && points.get(point)) || null,
      })
    }),
    ...rules.flatMap((r) => (r.state === 'only_code' ? [stands({ id: r.id, kind: 'only_code', amount: r.amount, oldKeys: [], nowSide: 'said', nowKeys: [r.textKey], fileIds: [], ruleId: r.ruleId, documentId: r.documentId, point: null })] : [])),
  ]
  return { all: all.toSorted(byAmount), same: rules.filter((r) => r.state === 'same').length }
}

/** Without the amounts of those whose old files the reader of the transaction may not open: a number from there says something of its text, also by its place in a list. */
async function withoutHiddenAmounts(tx: OrgTx, all: readonly Difference[]): Promise<Difference[]> {
  const ids = [...new Set(all.flatMap((d) => (d.amount === null ? [] : d.fileIds)))]
  if (ids.length === 0) return [...all]
  const open = new Set((await tx.named('specs.old_specs.files_open')<{ id: string }>`select id from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and status <> 'deleted'`).map((f) => f.id))
  return all.map((d) => (d.fileIds.length === 0 || d.fileIds.some((id) => open.has(id)) ? d : { ...d, amount: null })).toSorted(byAmount)
}

const byAmount = (a: Pick<Difference, 'id' | 'amount'>, b: Pick<Difference, 'id' | 'amount'>) => (b.amount ?? -1) - (a.amount ?? -1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export const countKinds = (all: readonly Difference[]): OldSpecDifferences['kinds'] =>
  OLD_SPEC_DIFFERENCE_KINDS.map((kind) => {
    const mine = all.filter((d) => d.kind === kind)
    const n = (state: OldSpecDifferenceState) => mine.filter((d) => d.state === state).length
    return { kind, open: n('open'), asked: n('asked'), decided: n('decided') }
  })

const CURSOR = /^(-1|\d+(?:\.\d+)?)_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
/** The place after which a page begins, so that one that is decided meanwhile moves nothing. */
function afterCursor(cursor: string | undefined): Pick<Difference, 'id' | 'amount'> | null {
  if (cursor === undefined) return null
  const [, amount, id] = CURSOR.exec(cursor) ?? []
  if (!id) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one of this list' }] })
  return { id, amount: amount === '-1' ? null : Number(amount) }
}

type Titles = ReadonlyMap<string, Pick<DocumentRef, 'title' | 'specTitle'>>

/** The documents of today that these differences are about, those with the most first; one that is gone counts as none. */
async function aboutWhich(tx: OrgTx, listed: readonly Difference[]): Promise<{ documents: OldSpecDifferences['documents']; titles: Titles }> {
  const titles = await documentsOf(tx, listed.map((d) => d.documentId))
  const counts = Map.groupBy(listed, (d) => (d.documentId && titles.has(d.documentId) ? d.documentId : null))
  const named = [...titles.values()]
    .map((d) => ({ document: { id: d.id, title: d.title, specTitle: d.specTitle }, count: counts.get(d.id)!.length }))
    .toSorted((a, b) => b.count - a.count || compareNames(a.document.title, b.document.title) || (a.document.id < b.document.id ? -1 : 1))
  const none = counts.get(null)?.length ?? 0
  return { documents: [...named.slice(0, L.documents), ...(none > 0 ? [{ document: null, count: none }] : [])], titles }
}

/**
 * Those of the differences that have each of the words (`folded`): in the question, on one of the sides, or in the name of the
 * file, its chapter, the document or the lines of code; one word may stand on one side and the next on the other. The words of an old
 * file are looked for as the reader, so that a search never says something of a file that they may not open; what holds today is shown
 * to every reader.
 */
async function withWords(tx: OrgTx, differences: readonly Difference[], words: readonly string[], titles: Titles): Promise<Set<string>> {
  const has = new Map(differences.map((d) => [d.id, new Set<string>()]))
  const ids = uuidArray(differences.filter((d) => d.fileIds.length > 0).map((d) => d.id))
  const theirWords = (from: ReturnType<typeof tx.fragment>, text: ReturnType<typeof tx.fragment>) => tx.fragment`
    select distinct t.id, w.word from (select x.same_id as id, ${foldedIn(tx, text)} as text from ${from} where x.org_id = ${tx.orgId} and x.same_id = any(${ids}::uuid[])) t
      join unnest(${textArray(words)}::text[]) w(word) on strpos(t.text, w.word) > 0`
  const add = (rows: ReadonlyArray<{ id: string; word: string }>) => rows.forEach((r) => has.get(r.id)?.add(r.word))
  if (ids !== '{}') {
    add(await tx.named('specs.old_specs.search')<{ id: string; word: string }>`${theirWords(
      tx.fragment`old_spec_findings x join old_spec_files o on o.org_id = x.org_id and o.id = x.plan_file_id join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'`,
      tx.fragment`concat_ws(' ', x.title, x.quote, x.silent, array_to_string(x.heading_path, ' '), f.name)`,
    )}`)
    add(await tx.readFilesAs('platform', () => tx.named('specs.old_specs.search_today')<{ id: string; word: string }>`${theirWords(
      tx.fragment`old_spec_findings x`,
      tx.fragment`concat_ws(' ', x.document_quote, x.document_heading, (select d.title from spec_documents d where d.org_id = x.org_id and d.id = x.document_id and d.deleted_at is null), (select string_agg(c->>'path', ' ') from jsonb_array_elements(x.code) c))`,
    )}`))
  }
  const isFound = (d: Difference) => has.get(d.id)!.size === words.length
  // the rules as they are now, put together here: see `rulesWithCode`
  const ofRules = Map.groupBy(differences.filter((d) => d.ruleId !== null && !isFound(d)), (d) => d.ruleId!)
  if (ofRules.size > 0) {
    const documentIds = [...new Set(differences.flatMap((d) => (d.ruleId && d.documentId ? [d.documentId] : [])))]
    const rules = await tx.named('specs.old_specs.search_rules')<{ id: string; at: string; documentId: string; text: string }>`
      select r.id, concat_ws(' ', r.document_id, r.anchor) as at, r.document_id as "documentId", concat_ws(' ', r.anchor, r.heading, r.text) as text from (${RULES(tx, tx.fragment`f.document_id = any(${uuidArray(documentIds)}::uuid[])`)}) r`
    const code = await tx.named('specs.old_specs.search_code')<{ at: string; path: string }>`
      with ${CODE_OF_RULES(tx, documentIds)} select distinct concat_ws(' ', s.document_id, s.anchor) as at, c.path from sources s join code c on c.source_id = s.id`
    const codeOf = Map.groupBy(code, (c) => c.at)
    for (const r of rules) {
      const of = ofRules.get(r.id)
      if (!of) continue
      const text = folded([r.text, titles.get(r.documentId)?.title, ...(codeOf.get(r.at) ?? []).map((c) => c.path)].join(' '))
      for (const word of words) if (text.includes(word)) for (const d of of) has.get(d.id)!.add(word)
    }
  }
  return new Set(differences.filter(isFound).map((d) => d.id))
}

export async function differencesJson(tx: OrgTx, plan: PlanRow, query: ListOldSpecDifferencesQuery, mayDecide: boolean, at: Date): Promise<OldSpecDifferences> {
  const after = afterCursor(query.cursor)
  const { all, same } = await differencesOf(tx, plan, at)
  const mine = await withoutHiddenAmounts(tx, all)
  const listed = mine.filter((d) => d.state === (query.state ?? 'open') && (query.kind === undefined || d.kind === query.kind))
  const { documents, titles } = await aboutWhich(tx, listed)
  const ofDocument = query.document === undefined ? listed : listed.filter((d) => (d.documentId && titles.has(d.documentId) ? d.documentId : 'none') === query.document)
  const words = [...new Set(folded(query.q ?? '').split(/[\s\u0000]+/).map((word) => word.replace(/^[(:,]+|[):,]+$/g, '')).filter(Boolean))].slice(0, L.words)
  const having = words.length === 0 ? null : await withWords(tx, ofDocument, words, titles)
  const found = having ? ofDocument.filter((d) => having.has(d.id)) : ofDocument
  const wanted = after === null ? found : found.filter((d) => byAmount(after, d) < 0)
  const page = wanted.slice(0, L.page)
  const last = page.at(-1)
  return { kinds: countKinds(all), same, mayDecide, documents, found: found.length, differences: await shown(tx, plan.projectId, page), nextCursor: last && wanted.length > page.length ? `${last.amount ?? -1}_${last.id}` : null }
}

// ---- what is shown of them ----

interface TodayRow {
  sameId: string
  documentQuote: string | null
  documentHeading: string | null
  code: CodePlace[]
}
export interface PassageRow {
  quote: string
  silent: string | null
  page: number | null
  headingPath: string[]
  fileId: string
  fileName: string
  /** The day from which the file holds, or that its source says it was changed on. */
  from: Date | null
}

const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)
const yearOf = (day: Date | null): number | null => {
  const year = day?.getUTCFullYear() ?? 0
  return year >= 1 && year <= 9_999 ? year : null
}

/** What the old files say, in the rows that the reader may see; none: they may read none of them. */
export function handbookSide(rows: readonly PassageRow[]): OldSpecHandbookSide {
  const first = rows[0]
  if (!first) return { hidden: true, quote: null, silent: null, files: [] }
  return { hidden: false, quote: first.quote, silent: first.silent, files: rows.slice(0, 1_000).map((r) => ({ id: r.fileId, name: cut(r.fileName, 1_000), headingPath: r.headingPath.slice(0, 50), page: r.page, year: yearOf(r.from) })) }
}

/** From when a file (`f`, `v`: its version that counts) is, for `PassageRow.from`: never the day it was uploaded, which says nothing of its text. */
export const FILE_FROM = (tx: OrgTx) => tx.fragment`coalesce(f.valid_from::timestamptz, v.source_modified_at)`

/** What the old files say, as sides of an open point: to find the points about the same sentence. */
export const sidesOfDifference = (d: Pick<Difference, 'id' | 'fileIds' | 'oldKeys'>): QuotedSide[] => d.fileIds.map((id) => ({ id: d.id, kind: 'knowledge', source: `knowledge ${id}`, sentences: d.oldKeys }))

/** These differences as the reader of the transaction may see them, in their order. */
export async function shown(tx: OrgTx, projectId: string, differences: readonly Difference[], { todayChars = L.todayChars }: { todayChars?: number } = {}): Promise<OldSpecDifference[]> {
  if (differences.length === 0) return []
  const ids = uuidArray(differences.filter((d) => d.fileIds.length > 0).map((d) => d.id))
  // as the platform: without a word of the old file
  const today = await tx.readFilesAs('platform', () => tx.named('specs.old_specs.today_sides')<TodayRow>`
    select distinct on (same_id) same_id as "sameId", document_quote as "documentQuote", document_heading as "documentHeading", code from old_spec_findings where org_id = ${tx.orgId} and same_id = any(${ids}::uuid[]) order by same_id, id`)
  const passages = await tx.named('specs.old_specs.handbook_sides')<PassageRow & { sameId: string; title: string | null }>`
    select x.same_id as "sameId", x.title, x.quote, x.silent, x.page, x.heading_path as "headingPath", f.id as "fileId", f.name as "fileName", ${FILE_FROM(tx)} as "from"
    from old_spec_findings x join old_spec_files o on o.org_id = x.org_id and o.id = x.plan_file_id join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'
      join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where x.org_id = ${tx.orgId} and x.same_id = any(${ids}::uuid[]) order by x.id`
  const documents = await documentsOf(tx, differences.map((d) => d.documentId))
  const rules = new Map((await rulesWithCode(tx, projectId, [...new Set(differences.flatMap((d) => (d.ruleId && d.documentId ? [d.documentId] : [])))])).map((r) => [r.id, r]))
  const todayOf = new Map(today.map((t) => [t.sameId, t]))
  const saidBy = Map.groupBy(passages, (p) => p.sameId)
  const people = await peopleOf(tx, differences.flatMap((d) => (d.decision ? [d.decision.by, d.decision.expertId] : [])))
  const placesOf = (d: Difference): Place[] => {
    const rule = d.ruleId ? rules.get(d.ruleId) : undefined
    return rule ? decidingLines(rule.evidence).map(({ repository, path, from, to, commit }) => ({ repository, path, from, to, commit })) : (todayOf.get(d.id)?.code ?? [])
  }
  const places = new Map(differences.map((d) => [d.id, placesOf(d).slice(0, L.places)]))
  const addresses = await addressesOf(tx, projectId, [...places.values()].flat().map((p) => p.repository))
  // whoever may read the sentence sees that it was decided about at another point
  const outdated = await calledOutdated(tx, projectId, differences.flatMap((d) => (d.state === 'open' && saidBy.has(d.id) ? sidesOfDifference(d) : [])))
  return differences.map((d): OldSpecDifference => {
    const old = outdated.get(d.id)
    const row = todayOf.get(d.id)
    const rule = d.ruleId ? rules.get(d.ruleId) : undefined
    const said = saidBy.get(d.id) ?? []
    // of a rule that no old file has its words of now, which are those that were looked for; else what was compared
    const text = d.kind === 'only_code' ? (rule?.text ?? null) : (row?.documentQuote ?? null)
    return {
      id: d.id,
      kind: d.kind,
      state: d.state,
      title: said[0]?.title ?? null,
      amount: d.fileIds.length > 0 && said.length === 0 ? null : d.amount,
      today: {
        side: d.ruleId ? 'rule' : d.nowSide === 'said' ? 'passage' : d.nowSide,
        text: text === null ? null : cut(text, todayChars),
        heading: cut(d.kind === 'only_code' ? (rule?.anchor ?? rule?.heading ?? '') : (row?.documentHeading ?? ''), 300) || null,
        ruleId: rule ? d.ruleId : null,
        changed: d.ruleId !== null && !d.nowKeys.includes(rule?.textKey ?? ''),
        // the comparison looks only at rules that have code for their words of now: going on would not come to these
        ...(d.ruleId === null || d.nowKeys.includes(rule?.textKey ?? '') || decidingLines(rule?.evidence ?? []).length > 0 ? {} : { stuck: rule ? ('no_code' as const) : ('gone' as const) }),
        document: (d.documentId && documents.get(d.documentId)) || null,
        places: places.get(d.id)!.map((p) => withAddress(addresses, p)),
      },
      handbook: d.fileIds.length === 0 ? null : handbookSide(said),
      point: d.point && { number: d.point.number, status: d.point.state, verdict: d.point.verdict },
      ...(old ? { outdated: { number: old.number, byName: old.byName, at: old.at.toISOString() } } : {}),
      decision: d.decision && decisionJson(d.decision, people),
    }
  })
}

/** Lines of code; `commit` is null while no host has said at which one they are. */
type Place = Omit<CodePlace, 'commit'> & { commit: string | null }
const withAddress = (addresses: ReadonlyMap<string, CodeRepositoryAddress>, p: Place) => ({
  repository: p.repository,
  path: p.path,
  from: p.from,
  to: p.to,
  commit: p.commit,
  url: codeLinesUrl(addresses.get(p.repository) ?? NOWHERE, { path: p.path, lineFrom: p.from, lineTo: p.to, commit: p.commit }),
})

type People = Awaited<ReturnType<typeof peopleOf>>
const person = (people: People, id: string | null) => {
  const p = people(id)
  return p && { id: p.id, name: p.name?.slice(0, 200) ?? null }
}
export const bugRef = (bug: DecisionRow['bug']) => bug && { id: bug.id, key: testBugKey(bug.number) }
const ANSWERS = ['confirmed', 'corrected', 'rejected', 'unknown'] as const
const answerOf = (a: ExpertAnswer | null): OldSpecDecision['answer'] => (a === 'not_mine' ? 'unknown' : (ANSWERS.find((x) => x === a) ?? null))
export const decisionJson = (d: DecisionRow, people: People): OldSpecDecision => ({ outcome: d.outcome, reason: d.reason, by: person(people, d.by), at: d.at.toISOString(), expert: person(people, d.expertId), answer: answerOf(d.answer), bug: bugRef(d.bug) })
export { person as personJson }

export type DocumentRef = NonNullable<OldSpecDifference['today']['document']>
/** The live documents of these ids. */
export async function documentsOf(tx: OrgTx, ids: ReadonlyArray<string | null>): Promise<Map<string, DocumentRef>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.old_specs.today_documents')<DocumentRef>`
    select d.id, d.kind, d.name, d.title, s.slug as "specSlug", s.title as "specTitle" from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(wanted)}::uuid[]) and d.deleted_at is null and s.deleted_at is null`
  return new Map(rows.map((r) => [r.id, r]))
}
