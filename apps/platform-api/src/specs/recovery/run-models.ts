/**
 * TIM-3: what a page says of the models of a long run (docs/specs/recovery-runs.md, "Which model does what"): its word, what it waits for,
 * and which model did what. Read only. The names of the models are the organisation's own choice, and everybody who reads the run gets them.
 */
import type { OrgTx } from '@nexgile/db'
import { LONG_WORK_STEPS, longWorkKindFor, type LongWorkStep, type RecoveryRunModel, type RecoveryWorkModel } from '@nexgile/platform-client'
import { fitting, isSame, offerOf } from '../../modules/ai-settings/model-words.ts'
import { agentWorkspaceOf } from '../agent-jobs/readiness.ts'
import { isWeaker, WEAKER_AFTER_MS, type AwayModel, type WorkModel } from './step-models.ts'
import type { RunRow } from './store.ts'

type Did = RecoveryRunModel['did']

/** Which model did which step, in the order of the steps, then of what they did most. What failed, or was stopped, says nothing. */
export async function whatModelsDid(tx: OrgTx, runId: string): Promise<Did> {
  const rows = await tx.named('specs.recovery.models_did')<{ step: LongWorkStep; model: string; insteadOf: string | null; count: number }>`
    select m.model ->> 'step' as step, m.model ->> 'model' as model, m.model ->> 'insteadOf' as "insteadOf", count(*)::int as count
    from (
      select model from recovery_jobs where org_id = ${tx.orgId} and run_id = ${runId} and state = 'done'
      union all select model from recovery_readings where org_id = ${tx.orgId} and run_id = ${runId} and state = 'done'
      union all select model from depth_checks where org_id = ${tx.orgId} and run_id = ${runId} and state = 'done'
      union all select model from rule_verdict_jobs where org_id = ${tx.orgId} and run_id = ${runId} and answered > 0
    ) m where m.model is not null group by 1, 2, 3`
  const place = (step: LongWorkStep) => LONG_WORK_STEPS.indexOf(step)
  return rows.filter((r) => place(r.step) >= 0).sort((a, b) => place(a.step) - place(b.step) || b.count - a.count || a.model.localeCompare(b.model) || (a.insteadOf ?? '').localeCompare(b.insteadOf ?? '')).slice(0, 200)
}

/** The models that wrote each area, the last one first. An answer that ran out of time and wrote something counts. */
export async function modelsOfAreas(tx: OrgTx, runId: string): Promise<Map<string, RecoveryWorkModel[]>> {
  const rows = await tx.named('specs.recovery.area_models')<{ areaId: string; model: WorkModel }>`
    select area_id as "areaId", model from recovery_jobs
    where org_id = ${tx.orgId} and run_id = ${runId} and area_id is not null and model is not null and (state in ('running', 'done') or goes_on)
    order by started_at desc, id desc`
  const out = new Map<string, RecoveryWorkModel[]>()
  for (const { areaId, model } of rows) {
    const own = out.get(areaId) ?? []
    const one: RecoveryWorkModel = { model: model.model, insteadOf: model.insteadOf ?? null, word: model.word }
    if (own.length < 20 && !own.some((m) => m.model === one.model && m.insteadOf === one.insteadOf && m.word === one.word)) out.set(areaId, [...own, one])
  }
  return out
}

/** `isOpen`: the run has not ended, so what it waits for matters. */
export async function runModelJson(tx: OrgTx, run: RunRow, isOpen: boolean, at: Date): Promise<RecoveryRunModel> {
  const { modelWord: word, mayBeWeaker, models } = run
  return {
    word,
    mayBeWeaker,
    models: { ...(models?.strong ? { strong: models.strong.model } : {}), ...(models?.quick ? { quick: models.quick.model } : {}) },
    away: isOpen && word !== null && run.away.length > 0 ? await awayJson(tx, run, word, at) : [],
    did: await whatModelsDid(tx, run.id),
  }
}

async function awayJson(tx: OrgTx, run: RunRow, word: NonNullable<RunRow['modelWord']>, at: Date): Promise<RecoveryRunModel['away']> {
  const offer = await offerOf(tx, await agentWorkspaceOf(tx, run.projectId))
  const kinds = new Set(LONG_WORK_STEPS.map((step) => longWorkKindFor(word, step)))
  return run.away
    .filter((a) => isStillAway(a, at) && kinds.has(a.kind) && (a.why === 'no_answer' || !offer.models.some((m) => isSame(m, a))))
    .map((a) => {
      const [other] = fitting(a.kind, offer.models.filter((m) => !isSame(m, a) && !run.away.some((b) => isSame(m, b))), a)
      const isReplaced = other !== undefined && (!isWeaker(other, a) || (run.mayBeWeaker && (a.why === 'not_offered' || at.getTime() - Date.parse(a.since) >= WEAKER_AFTER_MS)))
      return { model: a.model, kind: a.kind, why: a.why, since: a.since, nextAt: a.isAsked ? null : a.until, other: other?.model ?? null, isReplaced }
    })
}

/** One that is asked now, and did not fail for a while, answers as far as anybody can tell. */
const isStillAway = (a: AwayModel, at: Date): boolean => !a.isAsked || at.getTime() < Date.parse(a.until!)
