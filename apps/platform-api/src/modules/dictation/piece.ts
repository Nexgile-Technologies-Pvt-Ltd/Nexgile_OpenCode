/**
 * A piece of speech to text from a place without a workspace (EVR-3, docs/cloud/dictation.md): a comment, a field of Specs, a chat before it has one.
 *
 * - From here a key goes only to the provider's own address, as with the chat of Cowork (`cowork-models.ts`). A connection with an address that
 *   somebody typed is asked by a workspace, whose network the organisation decides.
 * - The sound is held in memory for the one request and kept nowhere. What it costs counts in the budgets (`transcription`), for who speaks.
 */
import type { DictationAnswer, DictationBody, DictationFailure } from '@nexgile/platform-client'
import { fetchOut } from '../installation/gate.ts'
import { speechCostUsd, type VoiceMeter } from '@nexgile/server-core/services/voice-cost'
import { transcribeVoice, type VoiceTranscriptionErrorCode } from '@nexgile/server-core/services/voice-transcription'
import type { LlmConnection } from '@nexgile/shared/config/llm-connections'
import type { AppDeps } from '../../http/deps.ts'
import { apiKeyOf, holdMoney, recordTokens, type AskingDeps } from '../ai-settings/cowork.ts'
import { chatModelsOf, pricedModel } from '../ai-settings/cowork-models.ts'
import { asWorkspaceHasIt, dictationConnectionOf, dictationPlaceOf, speechRows } from './place.ts'

const FAILURE: Readonly<Record<VoiceTranscriptionErrorCode, DictationFailure>> = {
  no_engine: 'no_engine', not_allowed: 'not_allowed', no_audio: 'no_audio', not_authenticated: 'not_authenticated', endpoint_missing: 'endpoint_missing', request_failed: 'request_failed',
  network: 'network', budget: 'budget',
}

/** What a model that listens gets for a second of sound, and about what it writes (the runner's `spending/voice.ts`). */
const HEARD_PER_SECOND = 32
const WRITTEN_PER_SECOND = 6

/** US dollars for so much speech at this connection; null: nobody knows. */
function costOf(connection: LlmConnection, model: string, seconds: number, tokens?: { input: number; output: number }): number | null {
  const byLength = speechCostUsd(connection, seconds)
  if (byLength !== undefined) return byLength
  const priced = pricedModel(chatModelsOf({ presetId: connection.piAuthProvider ?? '', providerType: 'pi', baseUrl: null }), model, undefined)
  if (!priced?.priced) return null
  const { input, output } = tokens ?? { input: seconds * HEARD_PER_SECOND, output: seconds * WRITTEN_PER_SECOND }
  return (input * priced.asked.cost.input + output * priced.asked.cost.output) / 1e6
}

const failed = (code: DictationFailure): DictationAnswer => ({ ok: false, code, end: null })

/** One piece of speech to text. The transaction is over before the provider is asked. */
export async function transcribePiece(deps: AskingDeps & Pick<AppDeps, 'keys' | 'config'>, about: { orgId: string; userId: string }, body: DictationBody, signal: AbortSignal, get: typeof fetch = fetchOut('model')): Promise<DictationAnswer> {
  const { orgId, userId } = about
  const chosen = await deps.db.withOrg(orgId, async (tx) => {
    const { place } = await dictationPlaceOf(tx)
    if (place.kind === 'browser' || (place.kind === 'connection' && body.connection !== undefined && body.connection !== place.connection)) return 'not_allowed' as const
    const wanted = place.kind === 'connection' ? place.connection : body.connection
    const row = (await speechRows(tx)).find((one) => dictationConnectionOf(one)?.isEverywhere && (wanted === undefined || one.slug === wanted))
    if (!row) return 'no_engine' as const
    return { connection: asWorkspaceHasIt(row), apiKey: await apiKeyOf(deps, tx, row) }
  }, { userId, name: 'ai_dictation.piece' })
  if (typeof chosen === 'string') return failed(chosen)
  const { connection, apiKey } = chosen

  let end: Extract<DictationAnswer, { ok: false }>['end'] = null
  let isBusy = false
  let counted: Promise<void> | null = null
  const meter: VoiceMeter = {
    endFor: async () => null,
    async begin({ model, seconds }) {
      const most = costOf(connection, model, seconds)
      const held = await holdMoney(deps, { orgId, userId, work: 'transcription' }, { most: most ?? 0, certain: most ?? 0, priced: most !== null }, signal)
      if (held === 'busy' || 'end' in held) {
        isBusy = held === 'busy'
        end = held === 'busy' ? null : held.end
        return { state: 'unreachable' }
      }
      return {
        state: 'go',
        done(used) {
          const usd = used && (used.costUsd ?? costOf(connection, model, used.seconds, used.tokens))
          const tokens = { input: used?.tokens?.input ?? 0, output: used?.tokens?.output ?? 0, cacheRead: 0, cacheWrite: 0 }
          counted = recordTokens(
            deps,
            { orgId, userId, model, priced: usd !== null, turnId: crypto.randomUUID(), purseId: held.purseId, source: 'dictation', work: 'transcription', usd: usd ?? 0 },
            used && { ...tokens, totalTokens: tokens.input + tokens.output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: usd ?? 0 } },
          )
        },
      }
    },
  }

  // Development and tests: the provider's place is taken by the local stack's fake one
  const fake = deps.config.directModelFakeUrl
  const asked: LlmConnection = fake ? { ...connection, providerType: 'pi_compat', baseUrl: fake, customEndpoint: { api: 'openai-completions' } } : connection
  const abortable = ((input: string | URL | Request, init?: RequestInit) => get(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal })) as typeof fetch
  const answer = await transcribeVoice(
    { audioBase64: body.audio, mimeType: 'audio/wav', language: body.language },
    { connections: [asked], defaultSlug: null, getApiKey: async () => apiKey, fetch: abortable, person: userId, meter },
  )
  await counted
  if (answer.ok) return { ok: true, text: answer.text, language: answer.language ?? null, connection: connection.slug }
  if (end) return { ok: false, code: 'budget', end }
  if (isBusy) return failed('busy')
  // Without the provider's words: they may repeat the key
  deps.logger.warn('A piece of speech was not turned into text', { event: 'dictation_failed', org_id: orgId, provider: connection.piAuthProvider ?? null, code: answer.code })
  return failed(FAILURE[answer.code])
}
