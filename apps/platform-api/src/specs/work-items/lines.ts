/**
 * The lines of what an item is done when (WRK-3): the criteria that it names, of its spec or of the page of a feature (DPH-7), and
 * lines of its own. A criterion has its id; a line of its own has only its words, so what is kept about it (the tests that check it, who ticked it) hangs on the key of
 * its words without spaces and case (`wordingKey`), and follows the line when somebody words it anew.
 */
import type { OrgTx } from '@nexgile/db'
import type { WorkItemLine } from '@nexgile/platform-client'
import { matchFeatureRules } from '@nexgile/spec-model/feature-rules'
import { STABLE_CRITERION_ID_SOURCE, STABLE_REQUIREMENT_ID_SOURCE } from '@nexgile/spec-model/requirement-ids'
import { ApiError } from '../../http/errors.ts'
import { criteriaTextOf, textArray, uuidArray } from '../../testing/store.ts'
import { wordingKey } from '../rule-certainty.ts'

/** What of an item its lines are read from. */
export interface LinesOf {
  id: string
  key: string
  specId: string | null
  acceptance: readonly string[]
  /** As the item has them: `1.2`, or with the slug of its spec before it. */
  requirementIds: readonly string[]
}

/** A spec as its criteria are read from it: its slug, and the words of each criterion in its document now. */
export interface SpecLines {
  slug: string
  texts: ReadonlyMap<string, string>
}

export async function specLinesOf(tx: OrgTx, specIds: readonly string[]): Promise<Map<string, SpecLines>> {
  if (specIds.length === 0) return new Map()
  const specs = await tx.named('specs.work_items.lines_specs')<{ id: string; slug: string }>`
    select id, slug from specs where org_id = ${tx.orgId} and id = any(${uuidArray(specIds)}::uuid[]) and deleted_at is null`
  const texts = await criteriaTextOf(tx, specs.map((s) => s.id))
  return new Map(specs.map((s) => [s.id, { slug: s.slug, texts: texts.get(s.id) ?? new Map<string, string>() }]))
}

/** A criterion's id in the document of its spec: an item can name it with the slug before it (`sign-in:1.2`). */
export const criterionIdOf = (id: string, spec: Pick<SpecLines, 'slug'>): string => (id.startsWith(`${spec.slug}:`) ? id.slice(spec.slug.length + 1) : id)

/** `REQ-PRL-004`, `AC-PRL-004.1`: an id that says itself what it belongs to, unlike the `1.2` of a spec. */
export const STABLE_ID = new RegExp(`^(?:${STABLE_REQUIREMENT_ID_SOURCE}|${STABLE_CRITERION_ID_SOURCE})$`, 'i')
/** An id without the name of the spec or feature before it, as the documents write it. */
export const bareId = (id: string): string => id.slice(id.lastIndexOf(':') + 1).toUpperCase()

/** What an item asks for on the page of a feature (DPH-7): one of its rules, or a requirement with its criteria. */
export interface RuleNamed {
  id: string
  ref: string
  /** Its words; of a requirement with criteria its title and each of them on a line of its own: the title alone asks for nothing. */
  text: string
  /** The rules that a test of it may check: itself, and the criteria of a whole requirement. */
  ruleIds: string[]
}

/** A requirement's title and its criteria below it, as many as fit whole. */
function wholeRequirement(title: string, criteria: readonly string[]): string {
  let out = title
  for (const [i, line] of criteria.entries()) {
    const more = `\nand ${criteria.length - i} more`
    if (out.length + 1 + line.length + (i < criteria.length - 1 ? more.length : 0) > 4000) return out + more
    out += `\n${line}`
  }
  return out
}

/**
 * The rules of features that each item names, by `bareId`. A feature in the item's Context goes before the others; an id that has two texts
 * has null: a wrong text would be worse than none.
 */
export async function rulesNamed(tx: OrgTx, items: ReadonlyArray<Pick<LinesOf, 'id' | 'requirementIds'>>): Promise<Map<string, Map<string, RuleNamed | null>>> {
  const wanted = items.flatMap((item) => [...new Set(item.requirementIds.map(bareId))].filter((id) => STABLE_ID.test(id)).map((ref) => ({ item: item.id, ref })))
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.work_items.rules_named')<{ item: string; id: string; ref: string; text: string; criteria: string[] | null; criterionIds: string[] | null; isInContext: boolean }>`
    select q.item, r.id, r.ref, r.text, c.said as criteria, c.ids::text[] as "criterionIds",
      exists (select 1 from work_item_context_links l where l.org_id = r.org_id and l.item_id = q.item and l.document_id = r.document_id) as "isInContext"
    from unnest(${uuidArray(wanted.map((x) => x.item))}::uuid[], ${textArray(wanted.map((x) => x.ref))}::text[]) as q(item, ref)
      join work_items w on w.org_id = ${tx.orgId} and w.id = q.item
      join feature_rules r on r.org_id = w.org_id and r.project_id = w.project_id and upper(r.ref) = q.ref and r.gone_at is null
      join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
      left join lateral (select array_agg(concat_ws(' ', k.ref, k.text) order by k.position, k.id) as said, array_agg(k.id order by k.position, k.id) as ids
        from feature_rules k where r.has_criteria and k.org_id = r.org_id and k.requirement_id = r.id and k.gone_at is null) c on true
    order by r.position, r.id limit 5000`
  const out = new Map<string, Map<string, RuleNamed | null>>()
  for (const [key, found] of Map.groupBy(rows, (r) => `${r.item}\n${bareId(r.ref)}`)) {
    const here = found.some((r) => r.isInContext) ? found.filter((r) => r.isInContext) : found
    const said = here.map((r) => (r.criteria ? wholeRequirement(r.text, r.criteria) : r.text.slice(0, 4000)))
    const { item, id, ref } = here[0]!
    const of = out.get(item) ?? new Map<string, RuleNamed | null>()
    const isOne = new Set(said).size === 1 && said[0]!.trim() !== ''
    of.set(key.slice(key.indexOf('\n') + 1), isOne ? { id, ref, text: said[0]!, ruleIds: here.flatMap((r) => [r.id, ...(r.criterionIds ?? [])]) } : null)
    out.set(item, of)
  }
  return out
}

/** What the page of a feature asks for, by id: each of its rules, and a requirement with its criteria (`RuleNamed.text`). An id that stands twice with two texts is left out. */
export async function textsOfPage(tx: OrgTx, documentId: string): Promise<Map<string, string>> {
  const rows = await tx.named('specs.work_items.texts_of_page')<{ ref: string; text: string; criteria: string[] | null }>`
    select r.ref, r.text, c.said as criteria from feature_rules r
      left join lateral (select array_agg(concat_ws(' ', k.ref, k.text) order by k.position, k.id) as said
        from feature_rules k where r.has_criteria and k.org_id = r.org_id and k.requirement_id = r.id and k.gone_at is null) c on true
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.ref is not null and r.gone_at is null order by r.position, r.id`
  const said = Map.groupBy(rows.filter((r) => STABLE_ID.test(r.ref)), (r) => bareId(r.ref))
  return new Map([...said].flatMap(([id, found]) => {
    const texts = new Set(found.map((r) => (r.criteria ? wholeRequirement(r.text, r.criteria) : r.text.slice(0, 4000))))
    return texts.size === 1 ? [[id, [...texts][0]!] as const] : []
  }))
}

/** Where a criterion of an item stands: in the requirements of its spec, or on the page of a feature. Null for one that is nowhere. */
export type CriterionPlace = { spec: SpecLines; id: string; text: string } | { rule: RuleNamed; text: string }

/** Where the criterion `id` of the item stands now. */
export async function criterionPlace(tx: OrgTx, item: Pick<LinesOf, 'id' | 'specId' | 'requirementIds'>, id: string): Promise<CriterionPlace | null> {
  if (!item.requirementIds.includes(id)) return null
  const spec = item.specId ? (await specLinesOf(tx, [item.specId])).get(item.specId) : undefined
  const inSpec = spec && criterionIdOf(id, spec)
  const text = inSpec && spec.texts.get(inSpec)
  if (spec && inSpec && text !== undefined && text !== '') return { spec, id: inSpec, text }
  const rule = (await rulesNamed(tx, [{ id: item.id, requirementIds: [id] }])).get(item.id)?.get(bareId(id))
  return rule ? { rule, text: rule.text } : null
}

/** The key of a line's words; 409 for a line that is not the item's, or not in these words any more: somebody changed it since it was read. `place`: where the line stands, when it is a criterion (`criterionPlace`). */
export function requireLine(item: Pick<LinesOf, 'acceptance'>, line: WorkItemLine, place: Pick<CriterionPlace, 'text'> | null): string {
  const key = wordingKey(line.text)
  const now = line.criterion === null ? item.acceptance.find((text) => wordingKey(text) === key) : place?.text
  if (now === undefined || wordingKey(now) !== key) throw new ApiError('conflict', 'This line has other words by now. Read it, then try again.', { details: { reason: 'reworded' } })
  return key
}

/**
 * Somebody changed the item's own lines: the links of a line that is worded anew go with it. Which line became which is told by
 * the likeness of their words; the only line that changed keeps its place, whatever it says now.
 */
export async function carryLineTests(tx: OrgTx, itemId: string, before: readonly string[], after: readonly string[]): Promise<void> {
  const [keysBefore, keysAfter] = [new Set(before.map(wordingKey)), new Set(after.map(wordingKey))]
  const gone = before.filter((text) => !keysAfter.has(wordingKey(text)))
  const fresh = after.filter((text) => !keysBefore.has(wordingKey(text)))
  if (gone.length === 0 || fresh.length === 0) return
  const rule = (text: string) => ({ ref: null, text, section: 'requirements' as const })
  const isOnePlace = gone.length === 1 && fresh.length === 1 && before.length === after.length && before.indexOf(gone[0]!) === after.indexOf(fresh[0]!)
  const from = isOnePlace ? [0] : matchFeatureRules(gone.map(rule), fresh.map(rule))
  const pairs = fresh.flatMap((text, i) => (from[i]! >= 0 ? [{ old: wordingKey(gone[from[i]!]!), new: wordingKey(text) }] : []))
  if (pairs.length === 0) return
  const [olds, news] = [textArray(pairs.map((p) => p.old)), textArray(pairs.map((p) => p.new))]
  await tx.named('tests.lines.carry')`
    with moved as (
      delete from test_case_item_lines l using unnest(${olds}::text[], ${news}::text[]) as p(old, new)
      where l.org_id = ${tx.orgId} and l.work_item_id = ${itemId} and l.line_key = p.old returning l.case_id, p.new, l.words_key, l.created_at)
    insert into test_case_item_lines (org_id, case_id, work_item_id, line_key, words_key, created_at)
    select ${tx.orgId}, case_id, ${itemId}, new, words_key, created_at from moved on conflict do nothing`
}
