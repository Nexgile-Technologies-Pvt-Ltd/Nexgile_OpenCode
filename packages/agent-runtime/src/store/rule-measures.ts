/** What a model said of the test texts of a rule in words, one row for each text (GRD-4): how often it is right, and where a measure goes on that was stopped. No word of a rule or a text. */
import type { MeasuredText } from '../content-checks/judged/measure.ts'
import { all, type AreaTx, sqlOf } from './internal.ts'

/** Which measure: with other words of the rule, or with another model, it is another one. */
export interface RuleMeasured {
  rule: string
  digest: string
  model: string
}
export type MeasuredTextRow = MeasuredText & { rule: string; at: Date }

/** What was measured with this model of these rules, each with the words that it has now. */
export const listRuleMeasures = async (tx: AreaTx, model: string, rules: ReadonlyArray<{ rule: string; digest: string }>): Promise<MeasuredTextRow[]> =>
  all(await sqlOf(tx)<MeasuredTextRow>`
    select m.rule, m.number, m.said, m.why, m.took_ms as "tookMs", trim_scale(m.cost_usd)::text as "costUsd", m.at
    from rule_measures m join jsonb_to_recordset(${JSON.stringify(rules)}::text::jsonb) as x (rule text, digest text) on x.rule = m.rule and x.digest = m.digest
    where m.area_id = ${tx.area} and m.model = ${model} order by m.rule, m.number`)

export interface MeasuredInSum {
  model: string
  digest: string
  of: number
  right: number
  missed: number
  wrongAlarms: number
  notJudged: number
  p95Ms: number
  costUsd: string
  at: Date
}
/** Every rule that was measured with one of these models, whatever it was, the newest first (`studio-part.ts`): numbers alone, and no name of a rule. */
export const sumsOfRuleMeasures = async (tx: AreaTx, models: readonly string[], most: number): Promise<MeasuredInSum[]> =>
  all(await sqlOf(tx)<MeasuredInSum>`
    select model, digest, count(*)::int as of, count(*) filter (where said = 'right')::int as right, count(*) filter (where said = 'missed')::int as missed, count(*) filter (where said = 'alarm')::int as "wrongAlarms",
      count(*) filter (where said = 'none')::int as "notJudged", percentile_disc(0.95) within group (order by took_ms)::int as "p95Ms", trim_scale(round(sum(cost_usd), 6))::text as "costUsd", max(at) as at
    from rule_measures where area_id = ${tx.area} and model in (select jsonb_array_elements_text(${JSON.stringify(models)}::text::jsonb))
    group by model, digest order by max(at) desc, digest limit ${most}`)

/** A text that somebody else has asked about meanwhile keeps what was said first. */
export async function addRuleMeasures(tx: AreaTx, { rule, digest, model }: RuleMeasured, texts: readonly MeasuredText[], at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into rule_measures (area_id, rule, digest, model, number, said, why, took_ms, cost_usd, at)
    select ${tx.area}, ${rule}, ${digest}, ${model}, x.number, x.said, x.why, x."tookMs", x."costUsd"::numeric, ${at}
    from jsonb_to_recordset(${JSON.stringify(texts)}::text::jsonb) as x (number int, said text, why text, "tookMs" int, "costUsd" text)
    on conflict do nothing`
}

/** To measure anew. */
export async function deleteRuleMeasure(tx: AreaTx, { rule, digest, model }: RuleMeasured): Promise<void> {
  await sqlOf(tx)`delete from rule_measures where area_id = ${tx.area} and rule = ${rule} and digest = ${digest} and model = ${model}`
}
export async function deleteOldRuleMeasures(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from rule_measures where area_id = ${tx.area} and at < ${before} returning rule`).length
}
