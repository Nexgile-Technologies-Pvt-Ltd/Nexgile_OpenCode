/**
 * Where a page of the web app that has no workspace has speech turned into text (EVR-3, docs/cloud/dictation.md): at a connection that the organisation
 * shares with everybody, or with the model on this computer, whose files come from the platform.
 */
import { DICTATION_MODEL_PART_BYTES, isPlatformApiError, type OrgDictation, type PlatformClient } from '@nexgile/platform-client'
import { type DictationLanguage, dictationLanguage, dictationModelFiles } from '@nexgile/shared/dictation'
import { bytesToBase64, encodeWav } from '@/components/app-shell/input/voice-audio'
import type { ModelChoice } from '@/dictation/browser-speech'
import { SPEECH_RATE } from '@/dictation/resample'
import type { Heard } from '@/dictation/session'
import type { DictationSource, DictationWays, WithoutConnection } from '@/dictation/source'
import type { ModelAddresses } from '@/dictation/speech-model'

type Client = Pick<PlatformClient, 'call'>

/** Why the organisation lets no connection listen. */
export function withoutOf({ place, isGone }: Pick<OrgDictation, 'place' | 'isGone'>): WithoutConnection | undefined {
  if (place.kind === 'browser') return 'browser'
  return isGone ? 'gone' : undefined
}

export function waysOf(stored: OrgDictation): DictationWays {
  const without = withoutOf(stored)
  if (without) return { connections: [], without }
  const { place, connections } = stored
  const everywhere = connections.filter(({ connection, isEverywhere }) => isEverywhere && (place.kind !== 'connection' || place.connection === connection))
  if (everywhere.length > 0 && !stored.maySend) return { connections: [], without: 'reads' }
  return everywhere.length > 0 ? { connections: everywhere.map(({ connection, name }) => ({ slug: connection, name })) } : { connections: [], without: 'none' }
}

/** What a refusal of the platform itself says about the piece: it is kept, and asked for again after what passes. */
function failureOf(error: unknown): Heard {
  if (!isPlatformApiError(error)) return { ok: false, code: 'network' }
  if (error.status === 403) return { ok: false, code: 'not_allowed' }
  if (error.status === 429 || error.status === 503) return { ok: false, code: 'busy' }
  return { ok: false, code: error.status === 0 || error.status >= 500 ? 'network' : 'request_failed' }
}

export function orgSource(client: Client, orgId: string): DictationSource {
  return {
    ways: async () => waysOf(await client.call('ai.dictation.get', { params: { orgId } })),
    async hear(connection, { samples, language, signal }) {
      try {
        const audio = bytesToBase64(encodeWav(samples, SPEECH_RATE))
        const answer = await client.call('ai.dictation.transcribe', { params: { orgId }, body: { audio, language, connection } }, { signal })
        if (answer.ok) return { ok: true, text: answer.text, language: answer.language ? dictationLanguage(answer.language) as DictationLanguage | null : null }
        return { ok: false, code: answer.code, ...(answer.end ? { end: { ...answer.end, group: answer.end.group?.name } } : {}) }
      } catch (error) {
        return failureOf(error)
      }
    },
    // No folder is open on these pages
    names: async () => [],
  }
}

const COPY_POLL_MS = 2_000
/** The large model is copied from its publisher in a few minutes. */
const COPY_MOST_MS = 15 * 60_000

/** Where the files of a model are, once the platform has them. The first person of all waits until it copied them. */
export async function modelAddresses(client: Client, orgId: string, { model, device }: ModelChoice, notFetched: () => string, wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))): Promise<ModelAddresses> {
  for (let waited = 0; ; waited += COPY_POLL_MS) {
    const { state } = await client.call('ai.dictation.model', { params: { orgId, model }, query: { device } })
    if (state === 'ready') break
    if (state === 'failed' || waited >= COPY_MOST_MS) throw new Error(notFetched())
    await wait(COPY_POLL_MS)
  }
  return Object.fromEntries(dictationModelFiles(model, device).map(({ sha256, bytes }) => [
    sha256,
    Array.from({ length: Math.ceil(bytes / DICTATION_MODEL_PART_BYTES) }, (_, part) => `/api/v1/orgs/${orgId}/dictation/models/${model}/file?${new URLSearchParams({ device, sha256, part: String(part) }).toString()}`),
  ]))
}
