/**
 * **Hold today's behaviour** (IMP-2 step 3, docs/specs/hold-behavior.md): work items that ask for tests of how rules
 * without a test behave today, one for each module (the folder the code of a rule is in), before the spec changes them.
 * The items' text is made here from the rules, without a model (`@nexgile/spec-model/hold-behavior`).
 *
 * - A rule that an item of the project holds already is not held twice: this spec waits for that item too.
 * - `byHand`: a draft test case of the project, one for each rule and linked to it, that a person carries out on the system as it is.
 * - The items are of the type `test`, and their lines go to the start of the spec's `tasks.md` (work-items/tasks-doc.ts).
 * - Two people who press at the same time wait for each other: the caller holds the spec's row.
 */
import type { OrgTx } from '@nexgile/db'
import { testCaseKey, workItemKey, type ImpactHeld } from '@nexgile/platform-client'
import { holdItems, limitsOfRule, nameOfRule, type HeldRule } from '@nexgile/spec-model/hold-behavior'
import { ApiError } from '../../http/errors.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { linkRule } from '../../testing/rules.ts'
import { createTestCase, updateTestCase } from '../../testing/service.ts'
import { evidenceOf, type EvidenceRow } from '../impact/starts.ts'
import { RULES } from '../rule-certainty.ts'
import { createWorkItem, type WorkItemActor, type WorkItemsContext } from '../work-items/service.ts'
import { uuidArray } from '../work-items/rules.ts'
import { holdsOf, insertHolds, type NewHold } from './store.ts'
import { waitForHolds } from './waits.ts'

/** Off, no rule can be held, and no pull request is looked through for it; items that were made stay work items. */
export const HOLD_FLAG = 'specs.hold_behavior'

export interface HoldEnv {
  /** Also what the test cases are written with. */
  work: WorkItemsContext
  /** `specs.tests`: without it nothing can be held by hand. */
  testsOn: boolean
  /** `specs.test_case_rules`: without it the cases made by hand are not linked to their rules. */
  linksCases: boolean
}

export interface RuleToHold {
  ruleId: string
  byHand: boolean
}

interface RuleNow {
  id: string
  documentId: string
  projectId: string
  ref: string | null
  text: string
}

/** The rules as their documents have them now, in that order; 409 when one left its text since the report. */
async function rulesNow(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Map<string, RuleNow>> {
  const rows = await tx.named('specs.holds.rules')<RuleNow>`
    select r.id, r.document_id as "documentId", d.project_id as "projectId", r.ref, r.text
    from (${RULES(tx, tx.fragment`f.id = any(${uuidArray([...ids])}::uuid[])`)}) r
    join spec_documents d on d.org_id = ${tx.orgId} and d.id = r.document_id and d.deleted_at is null and d.project_id = ${projectId}
    order by r.document_id, r.position, r.id`
  if (rows.length < ids.length) throw new ApiError('conflict', 'A rule is not in its document any more: have the spec looked at again.', { details: { reason: 'rule_gone' } })
  return new Map(rows.map((r) => [r.id, r]))
}

interface Module {
  /** The folder; the repository's name for code at its top; null when no code is known. */
  name: string | null
  rules: Array<HeldRule & { id: string }>
}

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** The rules by the module of their first place, in the order the rules came in; those without known code last. */
function modulesOf(rules: readonly RuleNow[], evidence: readonly EvidenceRow[], changed: ReadonlySet<string>, cases: ReadonlyMap<string, string>): Module[] {
  const placesOf = Map.groupBy(evidence, (e) => e.ruleId)
  const out = new Map<string, Module>()
  for (const rule of rules) {
    const places = placesOf.get(rule.id) ?? []
    const first = places[0]
    const key = first ? `${first.gitRepositoryId ?? first.repository}:${folderOf(first.path)}` : ''
    const module = out.get(key) ?? { name: first ? folderOf(first.path) || first.repository : null, rules: [] }
    module.rules.push({
      id: rule.id,
      ref: rule.ref,
      text: rule.text,
      isChanged: changed.has(rule.id),
      places: places.map((e) => ({ repository: e.repository, path: e.path, from: e.lineFrom, to: e.lineTo, routine: e.routine })),
      testCase: cases.get(rule.id) ?? null,
    })
    out.set(key, module)
  }
  return [...out].sort(([a], [b]) => Number(a === '') - Number(b === '')).map(([, m]) => m)
}

/** The draft of a case that says what the system does today, a step for each value on both sides of the rule's limits. */
function caseOf(rule: RuleNow): { title: string; description: string; steps: Array<{ action: string; expected: string }> } {
  const expected = 'Write down what the system does today, also when it looks wrong.'
  const values = limitsOfRule(rule.text).flatMap((l) => l.values.map((v) => `Try it with ${v}, and with nothing else changed (the rule says: ${l.words}).`))
  return {
    title: Array.from(`Today: ${rule.ref ? `${rule.ref} ` : ''}${rule.text.replace(/\s+/g, ' ').trim()}`).slice(0, 300).join(''),
    description: `How the system behaves before the change, for the rule ${nameOfRule(rule)}:\n\n> ${rule.text.replace(/\s+/g, ' ').trim()}\n\nCarry it out on the system as it is, and replace each expected result with what you saw. After the change, only the cases of rules that were changed may give another result.`,
    steps: (values.length > 0 ? values : ['Do what the rule is about, once as it says and once otherwise.']).map((action) => ({ action, expected })),
  }
}

/** The caller holds the spec's row, and checked that the actor may write work items of its project. */
export async function holdBehavior(tx: OrgTx, env: HoldEnv, actor: WorkItemActor, spec: { id: string; projectId: string; title: string }, wanted: readonly RuleToHold[]): Promise<{ items: ImpactHeld['items']; made: number; byHand: number }> {
  const ids = wanted.map((w) => w.ruleId)
  const rules = await rulesNow(tx, spec.projectId, ids)
  // the newest item of the project that holds the rule; this spec waits for one that another spec had made
  const known = new Map<string, { itemId: string; caseId: string | null }>()
  const items = new Map<string, ImpactHeld['items'][number]>()
  const count = (itemId: string, item: Omit<ImpactHeld['items'][number], 'rules'>) => items.set(itemId, { ...item, rules: (items.get(itemId)?.rules ?? 0) + 1 })
  for (const h of await holdsOf(tx, { ruleIds: ids })) {
    if (known.has(h.ruleId)) continue
    known.set(h.ruleId, h)
    count(h.itemId, { key: workItemKey(h.projectKey, h.itemNumber), title: h.title, isNew: false })
  }
  const at = new Date(env.work.now())
  const added: NewHold[] = [...known].map(([ruleId, { itemId, caseId }]) => ({ ruleId, itemId, caseId }))
  const byHandIds = new Set(wanted.flatMap((w) => (w.byHand ? [w.ruleId] : [])))
  const left = [...rules.values()].filter((r) => !known.has(r.id))
  const byHand = left.filter((r) => byHandIds.has(r.id))
  if (byHand.length > 0) {
    if (!env.testsOn) throw new ApiError('feature_disabled')
    if (!(await mayOnTests(tx, actor.userId, spec.projectId, 'tests.write'))) throw new ApiError('forbidden')
  }

  const cases = new Map<string, { id: string; key: string; version: number }>()
  for (const rule of byHand) {
    const made = await createTestCase(tx, env.work, actor, spec.projectId, caseOf(rule))
    if (env.linksCases) await linkRule(tx, env.work, actor, made.id, rule.id)
    cases.set(rule.id, { id: made.id, key: testCaseKey(made.number), version: made.version })
  }
  if (left.length > 0) {
    const changed = await tx.named('specs.holds.spec_changes')<{ ruleId: string }>`
      select distinct rule_id as "ruleId" from spec_rule_changes where org_id = ${tx.orgId} and spec_id = ${spec.id} and status = 'active' and criterion_gone_at is null`
    const evidence = await evidenceOf(tx, [...new Set(left.map((r) => r.documentId))])
    const changes = new Set(changed.map((c) => c.ruleId))
    // those that change first, so that the module of the change is the first item
    const inOrder = [...left.filter((r) => changes.has(r.id)), ...left.filter((r) => !changes.has(r.id))]
    const modules = modulesOf(inOrder, evidence, changes, new Map([...cases].map(([id, c]) => [id, c.key])))
    for (const { name, rules: of } of modules) {
      for (const text of holdItems({ module: name, spec: spec.title, rules: of })) {
        const row = await createWorkItem(tx, env.work, actor, spec.projectId, { title: text.title, type: 'test', specId: spec.id, description: { purpose: text.purpose, acceptance: text.acceptance } })
        const key = workItemKey(row.projectKey, row.number)
        for (const rule of text.rules) {
          const one = cases.get(rule.id)
          if (one) await updateTestCase(tx, env.work, actor, one.id, { version: one.version, workItems: [key] })
          added.push({ ruleId: rule.id, itemId: row.id, caseId: one?.id ?? null })
          count(row.id, { key, title: row.title, isNew: true })
        }
      }
    }
  }
  await insertHolds(tx, spec, actor.userId, at, added)
  await waitForHolds(tx, env.work, actor, spec.id)
  return { items: [...items.values()], made: left.length, byHand: byHand.length }
}
