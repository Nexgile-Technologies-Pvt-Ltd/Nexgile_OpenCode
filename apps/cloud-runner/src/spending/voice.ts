/**
 * Dictation in the budgets (CTL-1): the runner itself sends a recording to the provider, so no agent asks and the key proxy sees nothing of it. It is asked and
 * counted here, for whoever speaks, as work of its own (`transcription`).
 */
import { randomUUID } from 'node:crypto'
import type { VoiceAnswer, VoiceCall, VoiceMeter, VoiceUse } from '@nexgile/server-core/services'
import { speechCostUsd } from '@nexgile/server-core/services/voice-cost'
import type { SideUsageInput } from '../telemetry/usage.ts'
import type { SpendGate } from './gate.ts'
import { NO_TOKENS } from './book.ts'
import { costOf, priceOf, type KnownPrice } from './prices.ts'

const PREFIX = 'voice:'
/** What a model that listens gets for a second of sound, and about what it writes: Gemini counts 32 tokens for a second, and nobody speaks faster than this. */
const HEARD_PER_SECOND = 32
const WRITTEN_PER_SECOND = 6
/** Somebody waits beside the microphone. */
const PATIENCE_MS = 15_000

const agentFor = (person: string | null): string => `${PREFIX}${person ?? ''}:${randomUUID()}`
/** The person who speaks, of an agent's name that is a dictation's; undefined: it is none. */
export const speakerOf = (agent: string): string | null | undefined => (agent.startsWith(PREFIX) ? agent.slice(PREFIX.length, agent.indexOf(':', PREFIX.length)) || null : undefined)

/** Millionths of a dollar for so much speech; null: nobody knows. */
export function voiceCostOf({ connection, model }: Pick<VoiceCall, 'connection' | 'model'>, { seconds, costUsd, tokens }: VoiceUse): number | null {
  const price = priceOf(connection, model)
  if (price?.isFree || isFreeServer(connection)) return 0
  if (costUsd !== undefined) return Math.ceil(costUsd * 1e6)
  const byLength = speechCostUsd(connection, seconds)
  if (byLength !== undefined) return Math.ceil(byLength * 1e6)
  if (!price) return null
  return costOf(price, { ...NO_TOKENS, ...(tokens ?? { input: Math.ceil(seconds * HEARD_PER_SECOND), output: Math.ceil(seconds * WRITTEN_PER_SECOND) }) })
}

/** A server of the organisation's own, whose models all cost nothing: neither does the one that listens, which is in no list of models. */
function isFreeServer(connection: VoiceCall['connection']): boolean {
  const models = connection.models ?? []
  return models.length > 0 && models.every((one) => priceOf(connection, typeof one === 'string' ? one : one.id)?.isFree)
}

export interface VoiceSpendingOptions {
  gate: SpendGate
  kindOf: (connectionSlug: string) => 'byok' | 'platform'
  /** `UsageMeter.onSideUsage` */
  report: (used: SideUsageInput) => void
  noticeOf: (agent: string, end: Extract<Awaited<ReturnType<SpendGate['enter']>>, { state: 'ended' }>['end']) => Extract<VoiceAnswer, { state: 'ended' }>['end']
}

export function createVoiceMeter({ gate, kindOf, report, noticeOf }: VoiceSpendingOptions): VoiceMeter {
  /** The gate counts in tokens: here one of them is a millionth of a dollar. */
  const priceFor = (cost: number | null, isFree: boolean): KnownPrice | null => (cost === null ? null : { input: 1, output: 0, cacheRead: 0, cacheWrite: 0, isFree, mostOutput: 0 })
  return {
    async endFor({ person, connection, model }) {
      if (!gate.mayCount()) return null
      const agent = agentFor(person)
      const aMinute = voiceCostOf({ connection, model }, { seconds: 60 })
      const end = await gate.before(agent, priceFor(aMinute, aMinute === 0), AbortSignal.timeout(PATIENCE_MS))
      return end && noticeOf(agent, end)
    },
    async begin(call) {
      if (!gate.mayCount()) return { state: 'go', done: () => {} }
      const agent = agentFor(call.person)
      const { connection } = call
      const most = voiceCostOf(call, { seconds: call.seconds })
      const connectionKind = kindOf(connection.slug)
      const answer = await gate.enter({ agent, model: call.model.slice(0, 200), price: priceFor(most, voiceCostOf(call, { seconds: 60 }) === 0), inputTokens: most ?? 0, outputTokens: 0, connectionKind }, AbortSignal.timeout(PATIENCE_MS))
      if (answer.state === 'ended') return { state: 'ended', end: noticeOf(agent, answer.end) }
      if (answer.state === 'unreachable') return answer
      return {
        state: 'go',
        done(used) {
          const cost = used && voiceCostOf(call, used)
          answer.call.done(used && { ...NO_TOKENS, input: cost ?? 0 })
          if (used && gate.isOn()) report({ agent, ...(call.person ? { userId: call.person } : {}), connectionSlug: connection.slug, model: call.model, connectionKind, tokens: { ...NO_TOKENS, ...used.tokens }, isByTime: true, costUsd: (cost ?? 0) / 1e6 })
          gate.forget(agent)
        },
      }
    },
  }
}
