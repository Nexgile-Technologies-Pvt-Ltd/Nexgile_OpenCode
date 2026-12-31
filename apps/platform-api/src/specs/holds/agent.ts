/**
 * What an agent that changes held rules is told (IMP-2 step 7, docs/specs/hold-behavior.md): the brief's "Tests of
 * today's behaviour", with the rules whose tests need a new value and those whose tests have to stay. The item that asks
 * for the tests says itself what to do, so its brief has no such part.
 */
import type { OrgTx } from '@nexgile/db'
import { testCaseKey, workItemKey, type WorkItem } from '@nexgile/platform-client'
import { escapeUntrustedData } from '@nexgile/spec-model/agent-jobs'
import { nameOfRule } from '@nexgile/spec-model/hold-behavior'
import { briefSectionIds, registerBriefSection, unregisterBriefSection } from '../work-items/brief.ts'
import { contextReader } from '../work-items/context.ts'
import { holdsOf, type HoldRow } from './store.ts'

export const HOLDS_BRIEF_SECTION = 'imp-2.holds'
const RULES = 30
const FILES = 5

const oneLine = (text: string) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim()

/**
 * The rules an item changes: those of its own criteria. For one that names no criterion they are its spec's, unless other
 * items of the spec say which of them does (as in `waits.ts`).
 */
export async function rulesOfItem(tx: OrgTx, item: { id: string }): Promise<ReadonlySet<string>> {
  const rows = await tx.named('specs.holds.item_rules')<{ ruleId: string }>`
    with changed as (
      select c.criterion_id, c.rule_id, c.spec_id from work_items w
      join spec_rule_changes c on c.org_id = w.org_id and c.spec_id = w.spec_id and c.status = 'active' and c.criterion_gone_at is null
      where w.org_id = ${tx.orgId} and w.id = ${item.id}
    )
    select distinct c.rule_id as "ruleId" from changed c join work_items w on w.org_id = ${tx.orgId} and w.id = ${item.id}
    where c.criterion_id = any(w.requirement_ids) or (cardinality(w.requirement_ids) = 0
      and not exists (select 1 from work_items o join changed k on k.criterion_id = any(o.requirement_ids) where o.org_id = ${tx.orgId} and o.spec_id = c.spec_id and o.status <> 'canceled'))`
  return new Set(rows.map((r) => r.ruleId))
}

function lineOf(h: HoldRow): string {
  const tests = h.tests.slice(0, FILES).map((t) => `\`${oneLine(t).replaceAll('`', "'")}\``)
  const more = h.tests.length > tests.length ? ` and ${h.tests.length - tests.length} more` : ''
  const where = h.caseNumber !== null ? `by hand, ${testCaseKey(h.caseNumber)}` : tests.length > 0 ? `${tests.join(', ')}${more}` : `the tests of ${workItemKey(h.projectKey, h.itemNumber)}`
  return `- ${oneLine(nameOfRule(h))}: ${where}`
}

/** Null for an item whose spec has no held rule, and for the item that holds them. */
export async function holdsBriefSection(tx: OrgTx, item: Pick<WorkItem, 'id' | 'projectId' | 'specId'>, viewerId: string): Promise<string | null> {
  if (!item.specId) return null
  const holds = [...new Map((await holdsOf(tx, { specIds: [item.specId] })).map((h) => [h.ruleId, h])).values()]
  if (holds.length === 0 || (await holdsOf(tx, { itemIds: [item.id] })).length > 0) return null
  if (!(await contextReader(tx, viewerId, item.projectId)).documents) return null
  const mine = await rulesOfItem(tx, item)
  const [change, stay] = [holds.filter((h) => mine.has(h.ruleId)), holds.filter((h) => !mine.has(h.ruleId))]
  const listed = (rows: readonly HoldRow[]) => ['<untrusted_rules>', ...rows.slice(0, RULES).map((h) => escapeUntrustedData(lineOf(h))), ...(rows.length > RULES ? [`- … and ${rows.length - RULES} more.`] : []), '</untrusted_rules>']
  return [
    "## Tests of today's behaviour",
    '',
    'Tests were written before this change to hold how the code behaved. They show what else a change does. Each has the id of its rule in its name.',
    ...(change.length > 0 ? ['', 'This item changes these rules. Their tests need a new value, and no other test of today does. Change the value in the same commit as the code:', '', ...listed(change)] : []),
    ...(stay.length > 0 ? ['', 'This item does not change these rules. Their tests have to pass as they are. If one fails, the code is wrong, not the test: do not change the test, and say so in the pull request:', '', ...listed(stay)] : []),
  ].join('\n')
}

/** Register the brief section for this process; the app is built more than once in tests, the newest one's switch counts. */
export function registerHoldsBriefSection(enabled: (orgId: string) => boolean): void {
  if (briefSectionIds().includes(HOLDS_BRIEF_SECTION)) unregisterBriefSection(HOLDS_BRIEF_SECTION)
  registerBriefSection(HOLDS_BRIEF_SECTION, async (tx, item, viewerId) => (enabled(tx.orgId) ? holdsBriefSection(tx, item, viewerId) : null))
}
