/**
 * OLD-4: the rules that `old_spec_rules` keeps for a plan: which rules of the project are of the business and have code, what is
 * known of them, and what they cost. Whoever changes them holds the plan's row.
 */
import type { OrgTx } from '@nexgile/db'
import { OLD_SPEC_LIMITS } from '@nexgile/platform-client'
import { largestMoney } from '@nexgile/spec-model/old-spec-kinds'
import { technicalCode, type TechnicalFile } from '../code-sorts/store.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { decidingLines, rulesWithCode, type EvidenceLines, type RuleWithCode } from '../rule-verdicts/evidence.ts'
import { uuidArray } from '../work-items/rules.ts'
import { sortRules, type ComparedFile, type KnownRule, type SortedRules } from './sort-rules.ts'
import type { PlanRow } from './store.ts'

const L = OLD_SPEC_LIMITS

/** Whether these lines are technical code, whole (OLD-2). */
export function isTechnical(line: Pick<EvidenceLines, 'path' | 'from' | 'to'>, files: ReadonlyMap<string, TechnicalFile>): boolean {
  const file = files.get(line.path)
  if (!file) return false
  if (file.whole) return true
  // pieces of a file follow each other: each line has to be in one of them
  let at = line.from
  for (const p of file.pieces.toSorted((a, b) => a.lineFrom - b.lineFrom)) if (p.lineFrom <= at && p.lineTo >= at) at = p.lineTo + 1
  return at > line.to
}

/** The rules of the project's features that lines of code are named for, without those that are about technical code only. `read`: `rulesWithCode` of the project, for a caller that has it. */
export async function businessRules(tx: OrgTx, projectId: string, read?: readonly RuleWithCode[]): Promise<RuleWithCode[]> {
  const rules = read ?? (await rulesWithCode(tx, projectId))
  const paths = new Map<string, Set<string>>()
  for (const l of rules.flatMap((r) => r.evidence)) if (l.repositoryId) paths.set(l.repositoryId, (paths.get(l.repositoryId) ?? new Set()).add(l.path))
  const technical = new Map<string, Map<string, TechnicalFile>>()
  for (const [id, wanted] of paths) technical.set(id, new Map((await technicalCode(tx, id, (path) => wanted.has(path))).map((f) => [f.path, f])))
  // one without lines rests on no code of the business either
  return rules.filter((r) => !decidingLines(r.evidence).every((l) => l.repositoryId !== null && isTechnical(l, technical.get(l.repositoryId) ?? new Map())))
}

export async function readRules(tx: OrgTx, planId: string): Promise<KnownRule[]> {
  return tx.named('specs.old_specs.rules')<KnownRule>`
    select id, rule_id as "ruleId", text_key as "textKey", state, plan_file_id as "planFileId", version, tries, error, run, looked_at as "lookedAt" from old_spec_rules where org_id = ${tx.orgId} and plan_id = ${planId} order by id`
}

/** Rules of which a finding of the plan says that an old file says otherwise, for the words they have: by `ruleId textKey`. */
async function rulesThatDiffer(tx: OrgTx, planId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.old_specs.rules_differ')<{ ruleId: string; key: string }>`
    select distinct rule_id as "ruleId", now_keys[1] as key from old_spec_findings where org_id = ${tx.orgId} and plan_id = ${planId} and rule_id is not null and cardinality(now_keys) > 0`
  return new Set(rows.map((r) => `${r.ruleId} ${r.key}`))
}

/** What is known of every rule now, read up to their texts. Nothing of the plan is written. */
export async function lookAtRules(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId' | 'agentJobId'>, files: readonly ComparedFile[], at: Date, read?: readonly RuleWithCode[]): Promise<SortedRules & { now: RuleWithCode[] }> {
  await syncProjectRules(tx, plan.projectId, at)
  const now = (await businessRules(tx, plan.projectId, read)).slice(0, L.rules)
  const differ = await tx.readFilesAs('platform', () => rulesThatDiffer(tx, plan.id))
  const sorted = sortRules(await readRules(tx, plan.id), now.map((r) => ({ id: r.id, textKey: r.textKey, differs: differ.has(`${r.id} ${r.textKey}`) })), files, { isWorking: plan.agentJobId !== null, at })
  return { ...sorted, now }
}

export type RuleValues = Omit<KnownRule, 'id'> & { id: string | null; quote?: string | null; headingPath?: string[]; page?: number | null; amount?: number | null; costUsd?: number }

/** Rules in one statement. */
const RULES_AT_ONCE = 500

/** Adds the rules that the plan does not have, and writes the others as they are given. */
export async function writeRules(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId'>, rules: readonly RuleValues[], at: Date): Promise<void> {
  for (let i = 0; i < rules.length; i += RULES_AT_ONCE) {
    const rows = rules.slice(i, i + RULES_AT_ONCE).map((r) => ({ quote: null, headingPath: [], page: null, amount: null, costUsd: 0, ...r, id: r.id ?? Bun.randomUUIDv7(), lookedAt: r.lookedAt?.toISOString() ?? null }))
    await tx.named('specs.old_specs.rules_write')`
      insert into old_spec_rules (id, org_id, project_id, plan_id, rule_id, text_key, state, amount, plan_file_id, version, quote, heading_path, page, tries, error, run, cost_usd, looked_at, created_at, updated_at)
      select w.id, ${tx.orgId}, ${plan.projectId}, ${plan.id}, w."ruleId", w."textKey", w.state, w.amount, w."planFileId", w.version, w.quote, array(select jsonb_array_elements_text(w."headingPath")), w.page, w.tries, w.error, w.run, w."costUsd", w."lookedAt", ${at}, ${at}
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v')
        as w(id uuid, "ruleId" uuid, "textKey" text, state text, amount numeric, "planFileId" uuid, version int, quote text, "headingPath" jsonb, page int, tries int, error text, run int, "costUsd" numeric, "lookedAt" timestamptz)
        join feature_rules f on f.org_id = ${tx.orgId} and f.id = w."ruleId"
      on conflict (org_id, plan_id, rule_id) do update set text_key = excluded.text_key, state = excluded.state, amount = excluded.amount, plan_file_id = excluded.plan_file_id, version = excluded.version, quote = excluded.quote,
        heading_path = excluded.heading_path, page = excluded.page, tries = excluded.tries, error = excluded.error, run = excluded.run, cost_usd = old_spec_rules.cost_usd + excluded.cost_usd, looked_at = excluded.looked_at, updated_at = excluded.updated_at`
  }
}

/** The rules of the plan as they are to be now, written. Those that wait come in the order of their documents, so that a run is about one subject. */
export async function sortRulesNow(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId' | 'agentJobId'>, files: readonly ComparedFile[], at: Date): Promise<SortedRules['rules']> {
  const { changed, gone, rules } = await lookAtRules(tx, plan, files, at)
  await tx.named('specs.old_specs.rules_drop')`delete from old_spec_rules where org_id = ${tx.orgId} and plan_id = ${plan.id} and id = any(${uuidArray(gone)}::uuid[])`
  await writeRules(tx, plan, changed, at)
  return rules
}

/** A run ended: what each of its rules is now, and its part of the cost. What the run wrote of them stays. */
export async function endRules(tx: OrgTx, planId: string, rules: ReadonlyArray<Pick<KnownRule, 'id' | 'state' | 'tries' | 'error'>>, share: number, at: Date): Promise<void> {
  if (rules.length === 0) return
  await tx.named('specs.old_specs.rules_end')`
    update old_spec_rules k set state = w.state, tries = w.tries, error = w.error, cost_usd = k.cost_usd + ${share}, updated_at = ${at}
    from jsonb_to_recordset((${{ v: rules }}::jsonb) -> 'v') as w(id uuid, state text, tries int, error text) where k.org_id = ${tx.orgId} and k.plan_id = ${planId} and k.id = w.id`
}

/** Tries of rules that failed begin anew: a person goes on. */
export async function retryRules(tx: OrgTx, planId: string, at: Date): Promise<void> {
  await tx.named('specs.old_specs.rules_retry')`update old_spec_rules set state = 'waiting', tries = 0, error = null, updated_at = ${at} where org_id = ${tx.orgId} and plan_id = ${planId} and state = 'failed'`
}

/** What the runs of this direction cost until now, and how many rules they looked for: by run. */
export async function ruleRunCosts(tx: OrgTx, planId: string): Promise<Array<{ rules: number; costUsd: number }>> {
  return tx.named('specs.old_specs.rule_runs')<{ rules: number; costUsd: number }>`
    select count(*)::int as rules, sum(cost_usd)::float8 as "costUsd" from old_spec_rules where org_id = ${tx.orgId} and plan_id = ${planId} and run is not null and state in ('same', 'differs', 'only_code') group by run`
}

export const amountOf = (text: string): number | null => largestMoney([text])
