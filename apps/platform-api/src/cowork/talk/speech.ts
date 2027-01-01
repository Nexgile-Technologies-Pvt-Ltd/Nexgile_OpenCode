/**
 * A sentence of a talk as sound (EVR-4). It goes to the person as it comes. Before it is asked for, its money is held; what it costs counts for who listens, also when
 * they interrupt it: the services count what they were given. The rules for messages look at it, because another provider gets it than the one that wrote it.
 */
import { TALK_SPEECH_TYPE, type TalkSpeechBody, type TalkSpeechFailure } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { StreamOutput } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { apiKeyOf, holdMoney, recordTokens } from '../../modules/ai-settings/cowork.ts'
import { speechRows } from '../../modules/dictation/place.ts'
import { ownTexts } from '../../modules/message-rules/own-texts.ts'
import { goOnTalking } from './minutes.ts'
import { talkChoiceOf } from './place.ts'
import { mostSeconds, speakAt, voiceCostUsd, VoiceProblem, voiceRouteOf } from './voices.ts'

const BYTES_A_SECOND = 48_000
/** A service that says nothing for so long before the first sound is given up: the browser speaks sooner than that. */
const FIRST_SOUND_MS = 6_000
const LONGEST_MS = 120_000

const failed = (code: TalkSpeechFailure['code'], end: TalkSpeechFailure['end'] = null): StreamOutput => ({
  contentType: 'application/json', body: JSON.stringify({ code, end } satisfies TalkSpeechFailure),
})

export async function speakSentence(deps: AppDeps, about: { orgId: string; userId: string; talkId: string }, body: z.output<typeof TalkSpeechBody>, signal: AbortSignal, get?: typeof fetch): Promise<StreamOutput> {
  const { orgId, userId, talkId } = about
  const chosen = await deps.db.withOrg(orgId, async (tx) => {
    const { place, minutesPerDay } = await talkChoiceOf(tx)
    const { state } = await goOnTalking(tx, userId, talkId, minutesPerDay, deps.now())
    if (state !== 'on') return state
    if (place.kind === 'browser') return 'not_allowed' as const
    const wanted = place.kind === 'connection' ? place.connection : body.connection
    for (const row of await speechRows(tx)) {
      const route = wanted === undefined || row.slug === wanted ? voiceRouteOf(row, deps.config.directModelFakeUrl) : null
      if (route?.voiceOf(body.language)) return { route, apiKey: await apiKeyOf(deps, tx, row), preset: row.preset_id }
    }
    return 'no_voice' as const
  }, { userId, name: 'talk.speech' })
  if (typeof chosen === 'string') return failed(chosen)
  const { route, apiKey, preset } = chosen

  const rules = await ownTexts(deps, orgId, { userId })
  const text = rules ? (await rules.clean([body.text], signal))?.[0] : body.text
  if (text === undefined) return failed('failed')

  const priceOf = (seconds: number) => voiceCostUsd(route, text.length, seconds)
  const most = priceOf(mostSeconds(text.length))
  const held = await holdMoney(deps, { orgId, userId, work: 'talk' }, { most, certain: most, priced: true }, AbortSignal.any([signal, AbortSignal.timeout(FIRST_SOUND_MS)]))
  if (held === 'busy') return failed('busy')
  if ('end' in held) return failed('budget', held.end)

  const stop = new AbortController()
  const first = setTimeout(() => stop.abort(), FIRST_SOUND_MS)
  const sound = speakAt(route, { text, language: body.language }, { apiKey, signal: AbortSignal.any([signal, stop.signal, AbortSignal.timeout(LONGEST_MS)]), ...(get && { fetch: get }) })
  let bytes = 0
  /** Once, however it ended. `wasRefused`: the service took nothing. */
  let counted: Promise<void> | null = null
  const count = (wasRefused = false): Promise<void> => (counted ??= recordTokens(
    deps,
    { orgId, userId, model: route.model || 'grok-tts', priced: true, turnId: crypto.randomUUID(), purseId: held.purseId, source: 'talk_voice', work: 'talk', usd: priceOf(bytes / BYTES_A_SECOND) },
    wasRefused ? null : { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: priceOf(bytes / BYTES_A_SECOND) } },
  ))
  const wentWrong = (cause: unknown) => {
    // Without the service's own words: they may repeat the key
    if (!signal.aborted) deps.logger.warn('A sentence of a talk got no voice', { event: 'talk_voice_failed', org_id: orgId, preset, status: cause instanceof VoiceProblem ? cause.status : null })
  }
  let next: IteratorResult<Uint8Array>
  try {
    next = await sound.next()
  } catch (cause) {
    wentWrong(cause)
    await count(cause instanceof VoiceProblem && (cause.status === null || cause.status >= 400))
    return failed('failed')
  } finally {
    clearTimeout(first)
  }
  return {
    contentType: TALK_SPEECH_TYPE,
    body: new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          if (next.done) {
            await count()
            return controller.close()
          }
          bytes += next.value.length
          controller.enqueue(next.value)
          next = await sound.next()
        } catch (cause) {
          wentWrong(cause)
          await count()
          controller.error(new Error('The voice stopped in the middle'))
        }
      },
      async cancel() {
        stop.abort()
        await count()
      },
    }),
  }
}
