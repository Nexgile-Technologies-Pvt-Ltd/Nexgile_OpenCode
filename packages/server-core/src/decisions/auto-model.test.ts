import { describe, expect, it } from 'bun:test'
import {
  DecisionRecorder,
  SystemOneClient,
  normalizeDecisionLayerSettings,
  resolveDecisionEndpoint,
  type DecisionClientResolution,
  type DecisionResult,
} from '@nexgile/shared/decisions'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { demandFromDecision, rateAutoModelTurn } from './auto-model'

const recorder = new DecisionRecorder({ path: join(mkdtempSync(join(tmpdir(), 'auto-model-')), 'decisions.jsonl') })

/** A provider that rates `demand` at `score` and answers the yes/no questions with `nouls` (default 0). */
function rated(score: number, confidence: number, nouls: Record<string, number> = {}, onCall?: () => void): () => Promise<DecisionClientResolution> {
  return async () => {
    const settings = normalizeDecisionLayerSettings({ enabled: true, provider: 'openrouter' })
    const endpoint = resolveDecisionEndpoint(settings)
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      onCall?.()
      const asked = Object.keys((JSON.parse(init.body as string) as { questions: Record<string, unknown> }).questions)
      const answers = Object.fromEntries(asked.map(key => [key, key === 'demand'
        ? { type: 'score', score, confidence, probabilities: { '0': 0.25, '1': 0.25, '2': 0.25, '3': 0.25 } }
        : { noul: nouls[key] ?? 0 }]))
      return new Response(JSON.stringify({ model: 'jev-1.13.0', answers, usage: { input_tokens: 5, output_tokens: 1 } }), { status: 200 })
    }) as unknown as typeof fetch
    const client = new SystemOneClient({ baseUrl: endpoint.baseUrl, apiKey: 'k', model: endpoint.model, fetch: fetchImpl })
    return { ok: true, value: { client, settings, provider: 'openrouter', endpoint, keySource: 'provider' } }
  }
}

const result = (answers: DecisionResult['answers']): DecisionResult => ({
  model: 'jev', modelReported: true, requestedModel: 'jev', answers, usage: { inputTokens: 1, outputTokens: 1 }, latencyMs: 1,
  state: { sha256: 'x', bytes: 1, truncated: false },
})
const score = (value: number, confidence: number) => ({ type: 'score' as const, score: value, confidence, probabilities: {} })

describe('demandFromDecision', () => {
  it('rounds a confident rating and ignores an unsure one', () => {
    expect(demandFromDecision(result({ demand: score(0.2, 0.9) }))).toEqual({ demand: 0, reasons: ['decision-model'] })
    expect(demandFromDecision(result({ demand: score(2.6, 0.8) }))?.demand).toBe(3)
    expect(demandFromDecision(result({ demand: score(0, 0.3) }))).toBeNull()
    expect(demandFromDecision(null)).toBeNull()
  })

  it('rates pushback and hard-to-undo requests at least substantial', () => {
    expect(demandFromDecision(result({ demand: score(0, 0.9), corrects_previous: { type: 'noul', noul: 0.8 } }))).toEqual({ demand: 2, reasons: ['decision-model', 'correction'] })
    expect(demandFromDecision(result({ demand: score(1, 0.9), consequential: { type: 'noul', noul: 0.7 } }))?.demand).toBe(2)
  })
})

describe('rateAutoModelTurn', () => {
  it('uses the local rules when the decision layer is off, without any call', async () => {
    let calls = 0
    const rating = await rateAutoModelTurn({ message: 'thanks!' }, { isActive: () => false, resolveClient: rated(3, 0.9, {}, () => calls++), recorder })
    expect(rating).toEqual({ demand: 0, source: 'heuristic', reasons: ['small-talk'] })
    expect(calls).toBe(0)
  })

  it('asks the decision model when the toggle is on', async () => {
    const rating = await rateAutoModelTurn({ message: 'thanks!' }, { isActive: () => true, resolveClient: rated(2.8, 0.9), recorder })
    expect(rating).toEqual({ demand: 3, source: 'decision', reasons: ['decision-model'] })
  })

  it('reuses the adaptive-thinking answer for the turn instead of asking again', async () => {
    let calls = 0
    const rating = await rateAutoModelTurn({ message: 'refactor the parser' }, {
      reuse: result({ demand: score(1, 0.9) }),
      isActive: () => true,
      resolveClient: rated(3, 0.9, {}, () => calls++),
      recorder,
    })
    expect(rating).toMatchObject({ demand: 1, source: 'decision' })
    expect(calls).toBe(0)
  })

  it('falls back to the rules on an unsure answer or a failed call', async () => {
    expect(await rateAutoModelTurn({ message: 'Fix the failing login test' }, { isActive: () => true, resolveClient: rated(0, 0.2), recorder }))
      .toMatchObject({ demand: 2, source: 'heuristic' })
    const failing = async (): Promise<DecisionClientResolution> => { throw new Error('boom') }
    expect(await rateAutoModelTurn({ message: 'hi' }, { isActive: () => true, resolveClient: failing, recorder }))
      .toMatchObject({ demand: 0, source: 'heuristic' })
  })
})
