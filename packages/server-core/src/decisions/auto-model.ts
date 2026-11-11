/**
 * Turn rating for the "Auto" model choice (`@nexgile/shared/agent/model-router`).
 *
 * Before a turn of an Auto session starts, its demand is rated on the same four-level rubric
 * adaptive thinking uses (trivial, routine, substantial, hard). The rating comes from, in order:
 *
 *   1. the adaptive-thinking answer for this turn, when that feature already asked (no extra call);
 *   2. the decision model, when the layer is on with the `autoModel` toggle (default on);
 *   3. local rules (`classifyTurn`): no model call, always available.
 *
 * A decision answer below the confidence bar falls back to the rules. Pushback on the previous
 * reply and requests to change or send something hard to undo are rated at least "substantial", so
 * they run on the strong model. Never throws.
 */

import { classifyTurn, type TurnDemand } from '@nexgile/shared/agent/turn-classifier'
import type { IntentDetection } from '@nexgile/shared/agent/intent'
import { isDecisionFeatureActive, type DecisionResult } from '@nexgile/shared/decisions'
import {
  ADAPTIVE_THINKING_CONSEQUENTIAL_AT,
  ADAPTIVE_THINKING_CORRECTION_AT,
  buildDemandRequest,
  type TurnToRate,
} from './adaptive-thinking'
import { FOREGROUND_MAX_DEADLINE_MS, openDecisionPoint, recordDecisionOutcome, type DecisionPointDeps } from './decision-point'

/** The rated level must come with this much confidence to be used. */
export const AUTO_MODEL_MIN_CONFIDENCE = 0.6

export interface AutoModelRating {
  demand: TurnDemand
  source: 'decision' | 'heuristic'
  /** Short tags for why: the rules' signals, or `decision-model` with the reason for a floor. */
  reasons: string[]
}

const noul = (result: DecisionResult | null, key: string): number | undefined => {
  const answer = result?.answers[key]
  return answer?.type === 'noul' ? answer.noul : undefined
}

/** The demand a decision answer gives, or null without a confident one. */
export function demandFromDecision(result: DecisionResult | null): { demand: TurnDemand; reasons: string[] } | null {
  const demand = result?.answers.demand
  if (!demand || demand.type !== 'score' || demand.confidence < AUTO_MODEL_MIN_CONFIDENCE) return null
  let level = Math.min(3, Math.max(0, Math.round(demand.score))) as TurnDemand
  const reasons = ['decision-model']
  if (level < 2 && (noul(result, 'corrects_previous') ?? 0) >= ADAPTIVE_THINKING_CORRECTION_AT) {
    level = 2
    reasons.push('correction')
  }
  if (level < 2 && (noul(result, 'consequential') ?? 0) >= ADAPTIVE_THINKING_CONSEQUENTIAL_AT) {
    level = 2
    reasons.push('consequential')
  }
  return { demand: level, reasons }
}

export interface RateAutoModelTurnOptions extends DecisionPointDeps {
  sessionId?: string
  /** This turn's adaptive-thinking answer, when that feature rated it. */
  reuse?: DecisionResult | null
  /** This turn's smart intent detection, when the host ran it (question vs action). */
  intent?: IntentDetection | null
  /** Synchronous toggle gate; defaults to the `autoModel` toggle. */
  isActive?: () => boolean
}

/** Rate one turn for the Auto model choice. Never throws. */
export async function rateAutoModelTurn(turn: TurnToRate, options: RateAutoModelTurnOptions = {}): Promise<AutoModelRating> {
  const rules = classifyTurn({ message: turn.message, previousReply: turn.previousReply, attachmentCount: turn.attachments?.length ?? 0, intent: options.intent })
  const heuristic: AutoModelRating = { demand: rules.demand, source: 'heuristic', reasons: rules.signals }
  const message = turn.message.trim()
  if (!message) return heuristic

  try {
    const reused = options.reuse ? demandFromDecision(options.reuse) : null
    if (reused) return { demand: reused.demand, source: 'decision', reasons: reused.reasons }

    if (!(options.isActive ?? (() => isDecisionFeatureActive('autoModel')))()) return heuristic
    // The turn start waits for this answer.
    const decide = await openDecisionPoint({ ...options, feature: 'autoModel', record: 'auto_model', maxDeadlineMs: FOREGROUND_MAX_DEADLINE_MS })
    if (!decide) return heuristic
    const result = await decide(buildDemandRequest({ ...turn, message }), { attachments: turn.attachments?.length ?? 0, rules: rules.demand })
    const rated = demandFromDecision(result)
    recordDecisionOutcome(result, rated
      ? { action: `demand:${rated.demand}`, changed: rated.demand !== rules.demand, detail: { rules: rules.demand } }
      : { action: 'rules', changed: false, detail: { rules: rules.demand } })
    return rated ? { demand: rated.demand, source: 'decision', reasons: rated.reasons } : heuristic
  } catch (error) {
    options.log?.(`[auto-model] rating failed, using the rules: ${error instanceof Error ? error.message : String(error)}`)
    return heuristic
  }
}
