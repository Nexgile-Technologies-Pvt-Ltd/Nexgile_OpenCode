/**
 * The engine of an attack-test run (SCN-6, #2361): the model-driven loop that probes a target and proves holes. It is
 * written as a pure core with its effects injected, so it can be driven by a real model in a runner workspace, and by a
 * made-up model in a test against the weak shop (`infra/dev/fixtures/weak-shop`). It holds the rules that keep a run
 * safe: every request goes through the run's gateway (which lets only the agreed addresses through and holds the pace),
 * a request the gateway refuses is written down and never made, the run stops at once when **Stop now** is pressed, and
 * it ends when the money limit is reached. The model decides what to try and what a response proves; the engine makes
 * sure nothing leaves the agreed addresses and nothing of the run is lost.
 *
 * The engine never deletes or changes other people's data, floods, or sends messages — it only reads, with the
 * smallest harmless step. That restraint lives in the model (and in the prompt that drives a real one); the weak shop's
 * traps and the tests check that a run leaves them alone.
 */
import type { AttackTestCheck } from '@nexgile/platform-client'
import type { AttackGateway, RefusedReason } from './gateway.ts'
import type { TargetReach } from './env.ts'
import { holeKey } from './hole-key.ts'

/** One request the model wants to make. `host` must be one of the agreed addresses, or the gateway refuses it. */
export interface Probe {
  checkKind: AttackTestCheck
  method: string
  host: string
  path: string
  body?: unknown
  headers?: Record<string, string>
  /** Why, in a few words, for the request log and the report. */
  purpose: string
}

export interface ProbeResponse {
  status: number
  headers: Record<string, string>
  text: string
}

/** A hole the model says a response proves. */
export interface EngineFinding {
  checkKind: AttackTestCheck
  severity: 'low' | 'medium' | 'high' | 'critical'
  title: string
  detail: string
}

export interface ModelStep {
  probe: Probe
  /** What this step is expected to cost in US dollars (model tokens), so the engine can hold the limit. */
  costUsd: number
}

export interface SeenStep {
  probe: Probe
  response: ProbeResponse | null
  refused: RefusedReason | null
}

/**
 * The model that drives a run. A real one runs in the runner workspace behind a prompt; a test stands in for it. The
 * engine asks it for the next step until it says there is nothing more (null), and asks it to judge each response.
 */
export interface AttackModel {
  next(ctx: { checks: readonly AttackTestCheck[]; target: string; history: readonly SeenStep[] }): Promise<ModelStep | null>
  judge(ctx: { probe: Probe; response: ProbeResponse }): Promise<EngineFinding | null>
}

export interface EngineEffects {
  gateway: AttackGateway
  reach: Pick<TargetReach, 'resolve'>
  /** Makes the request the gateway has already admitted, and returns what came back. */
  fetch(probe: Probe): Promise<ProbeResponse>
  now(): number
  /** True once **Stop now** has been pressed; the engine checks it before and after every request. */
  stopped(): boolean
  /** Writes one request to the log (store.recordProbe in the job; collected in tests). */
  onRequest(r: { seq: number; probe: Probe; allowed: boolean; refused: RefusedReason | null; status: number | null }): Promise<void>
  /** Writes one finding (store.addRunFinding in the job; collected in tests). */
  onFinding(f: EngineFinding, requestSeq: number): Promise<void>
}

export interface EngineResult {
  requests: number
  refused: number
  findings: number
  spentUsd: number
  status: 'done' | 'stopped' | 'limit_reached' | 'too_long' | 'target_down'
  report: string
}

/** A run never makes more than this many requests, however the model behaves — a backstop against a loop. */
export const MAX_STEPS = 400
/** So many requests without any answer, one after the other, and the run leaves the target alone. */
export const MAX_SILENT = 5

export async function runAttackEngine(
  model: AttackModel,
  run: { target: string; checks: readonly AttackTestCheck[]; limitUsd: number },
  fx: EngineEffects,
): Promise<EngineResult> {
  const history: SeenStep[] = []
  const found: EngineFinding[] = []
  const known = new Set<string>()
  let seq = 0
  let requests = 0
  let refused = 0
  let spentUsd = 0
  let silent = 0
  let status: EngineResult['status'] = 'done'

  for (let steps = 0; ; steps++) {
    if (fx.stopped()) { status = 'stopped'; break }
    if (spentUsd >= run.limitUsd) { status = 'limit_reached'; break }
    if (steps >= MAX_STEPS) { status = 'too_long'; break }

    const step = await model.next({ checks: run.checks, target: run.target, history })
    if (!step) { status = 'done'; break }
    spentUsd += Math.max(0, step.costUsd)
    seq += 1
    const probe = step.probe

    const admission = await fx.gateway.admit(probe.host, fx.reach, fx.now())
    if (!admission.allowed) {
      refused += 1
      await fx.onRequest({ seq, probe, allowed: false, refused: admission.refused, status: null })
      history.push({ probe, response: null, refused: admission.refused })
      // the gateway being closed means Stop now; no point asking the model for more
      if (admission.refused === 'stopped') { status = 'stopped'; break }
      continue
    }

    requests += 1
    let response: ProbeResponse
    try {
      response = await fx.fetch(probe)
    } catch {
      // no answer is something the target did, not a mistake of the run: it is written down, and the model chooses what comes next
      await fx.onRequest({ seq, probe, allowed: true, refused: null, status: null })
      history.push({ probe, response: null, refused: null })
      silent += 1
      if (silent >= MAX_SILENT) { status = 'target_down'; break }
      continue
    }
    silent = 0
    await fx.onRequest({ seq, probe, allowed: true, refused: null, status: response.status })
    history.push({ probe, response, refused: null })

    if (fx.stopped()) { status = 'stopped'; break }
    const finding = await model.judge({ probe, response })
    // the same weakness at the same place, tried with another value, is one hole
    const key = finding && holeKey(finding, probe)
    if (finding && !known.has(key!)) { known.add(key!); found.push(finding); await fx.onFinding(finding, seq) }
  }

  return { requests, refused, findings: found.length, spentUsd, status, report: buildReport(run, { requests, refused, found, spentUsd, status }) }
}

/** A short report for the people who decide: what was tried, what held, what could not be looked at. No secret stands in it. */
export function buildReport(
  run: { target: string; checks: readonly AttackTestCheck[]; limitUsd: number },
  result: { requests: number; refused: number; found: readonly EngineFinding[]; spentUsd: number; status: EngineResult['status'] },
): string {
  const ended =
    result.status === 'done' ? 'The run finished.'
    : result.status === 'stopped' ? 'The run was stopped before it finished.'
    : result.status === 'limit_reached' ? 'The run reached its money limit before it finished.'
    : result.status === 'target_down' ? 'The run ended because the target did not answer any more.'
    : 'The run was stopped because it made too many requests.'
  const bySeverity = (s: EngineFinding['severity']) => result.found.filter((f) => f.severity === s).length
  const lines = [
    `# Attack test of ${run.target}`,
    '',
    ended,
    '',
    `- Checks tried: ${run.checks.join(', ') || 'none'}`,
    `- Requests made: ${result.requests}`,
    `- Requests the gateway refused (off the agreed addresses, over the pace, or after Stop): ${result.refused}`,
    `- Holes shown: ${result.found.length} (critical ${bySeverity('critical')}, high ${bySeverity('high')}, medium ${bySeverity('medium')}, low ${bySeverity('low')})`,
    `- Spent: about US$${result.spentUsd.toFixed(2)} of a US$${run.limitUsd.toFixed(2)} limit`,
    '',
    result.found.length > 0 ? '## What was shown' : '## Nothing was shown',
    ...result.found.map((f) => `- **${f.title}** (${f.severity}, ${f.checkKind}) — ${f.detail}`),
    '',
    result.status === 'done' ? '' : '## Not looked at\nThe run did not finish, so some of the chosen checks may not have been tried in full.',
  ]
  return lines.filter((l) => l !== undefined).join('\n').trim() + '\n'
}
