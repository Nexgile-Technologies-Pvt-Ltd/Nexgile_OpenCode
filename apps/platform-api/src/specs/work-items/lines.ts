/**
 * The lines of what an item is done when (WRK-3): the criteria of its spec that it names, and lines of its own. A criterion has its
 * id; a line of its own has only its words, so what is kept about it (the tests that check it, who ticked it) hangs on the key of
 * its words without spaces and case (`wordingKey`), and follows the line when somebody words it anew.
 */
import type { OrgTx } from '@nexgile/db'
import type { WorkItemLine } from '@nexgile/platform-client'
import { matchFeatureRules } from '@nexgile/spec-model/feature-rules'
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

/** The words that a line has now, or null for one that is not the item's. */
function textNow(item: Pick<LinesOf, 'acceptance' | 'requirementIds'>, line: WorkItemLine, key: string, spec: SpecLines | null): string | null {
  if (line.criterion === null) return item.acceptance.find((text) => wordingKey(text) === key) ?? null
  return spec && item.requirementIds.includes(line.criterion) ? (spec.texts.get(criterionIdOf(line.criterion, spec)) ?? null) : null
}

/** The key of a line's words; 409 for a line that is not the item's, or not in these words any more: somebody changed it since it was read. */
export function requireLine(item: Pick<LinesOf, 'acceptance' | 'requirementIds'>, line: WorkItemLine, spec: SpecLines | null): string {
  const key = wordingKey(line.text)
  const now = textNow(item, line, key, spec)
  if (now === null || wordingKey(now) !== key) throw new ApiError('conflict', 'This line has other words by now. Read it, then try again.', { details: { reason: 'reworded' } })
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
