/**
 * Voice input (dictation) for the composer: audio recorded in the window in, text out.
 *
 * The words are transcribed by one of the user's own model connections, through the
 * OpenAI-compatible `POST {baseUrl}/audio/transcriptions` request (multipart: `file`, `model`,
 * optional `language`). OpenAI, Groq and any custom OpenAI-compatible endpoint (a gateway, a
 * local Whisper server) answer it. Anthropic, Bedrock, Vertex and subscription (OAuth) sign-ins
 * have no such endpoint, so they are never offered.
 *
 * Failures come back as a result, not a throw: each one is a sentence shown next to the mic.
 */

import type { LlmConnection } from '@nexgile/shared/config'

/** A connection that can turn speech into text, as the mic's menu lists it. */
export interface VoiceEngine {
  connectionSlug: string
  connectionName: string
  /** The transcription model the request names. */
  model: string
}

export interface VoiceTranscriptionRequest {
  /** The recording, base64 (no data-URL prefix). */
  audioBase64: string
  /** The recording's type, e.g. `audio/webm;codecs=opus`. */
  mimeType: string
  /** ISO-639-1 hint such as `en`; empty or `auto` lets the model detect it. */
  language?: string
  /** The connection to use; without it the first engine (the default connection first). */
  connectionSlug?: string
}

export type VoiceTranscriptionErrorCode =
  | 'no_engine'
  | 'no_audio'
  | 'not_authenticated'
  | 'endpoint_missing'
  | 'request_failed'
  | 'network'

export type VoiceTranscriptionResult =
  | { ok: true; text: string; engine: VoiceEngine }
  | { ok: false; code: VoiceTranscriptionErrorCode; message: string; engine?: VoiceEngine }

/** Where an OpenAI-compatible provider answers, by Pi auth provider. */
const KNOWN_ENDPOINTS: Record<string, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
}

/** The model a custom OpenAI-compatible endpoint is asked for (the name Whisper servers use). */
export const DEFAULT_COMPAT_TRANSCRIPTION_MODEL = 'whisper-1'

/** The longest recording sent (25 MB is OpenAI's own limit for one file). */
export const MAX_VOICE_AUDIO_BYTES = 25 * 1024 * 1024

/** Auth types whose credential is a key we can send as `Authorization: Bearer`. */
const KEY_AUTH = new Set<LlmConnection['authType']>(['api_key', 'api_key_with_endpoint', 'bearer_token', 'none'])

/**
 * The transcription endpoint of a connection, or null when it has none: an OpenAI or Groq key, or
 * a custom endpoint that speaks the OpenAI protocol.
 */
export function voiceEndpointFor(connection: LlmConnection): { baseUrl: string; model: string; headers?: Record<string, string> } | null {
  if (!KEY_AUTH.has(connection.authType)) return null
  if (connection.providerType === 'pi_compat') {
    if (connection.customEndpoint?.api !== 'openai-completions') return null
    const baseUrl = connection.baseUrl?.trim()
    if (!baseUrl) return null
    return { baseUrl, model: DEFAULT_COMPAT_TRANSCRIPTION_MODEL, headers: connection.customEndpoint.headers }
  }
  if (connection.providerType === 'pi') {
    const known = connection.piAuthProvider ? KNOWN_ENDPOINTS[connection.piAuthProvider] : undefined
    if (!known) return null
    return { baseUrl: connection.baseUrl?.trim() || known.baseUrl, model: known.model }
  }
  return null
}

/** Every connection that can transcribe, the default connection first. */
export function listVoiceEngines(connections: LlmConnection[], defaultSlug: string | null): VoiceEngine[] {
  const ordered = [...connections].sort((a, b) => Number(b.slug === defaultSlug) - Number(a.slug === defaultSlug))
  const engines: VoiceEngine[] = []
  for (const connection of ordered) {
    const endpoint = voiceEndpointFor(connection)
    if (endpoint) engines.push({ connectionSlug: connection.slug, connectionName: connection.name, model: endpoint.model })
  }
  return engines
}

/** The file name the upload carries: providers read the format from its extension. */
export function audioFileName(mimeType: string): string {
  const base = mimeType.split(';')[0]!.trim().toLowerCase()
  if (base === 'audio/webm' || base === 'video/webm') return 'speech.webm'
  if (base === 'audio/ogg') return 'speech.ogg'
  if (base === 'audio/mp4' || base === 'audio/m4a' || base === 'audio/x-m4a') return 'speech.m4a'
  if (base === 'audio/mpeg' || base === 'audio/mp3') return 'speech.mp3'
  if (base === 'audio/wav' || base === 'audio/x-wav' || base === 'audio/wave') return 'speech.wav'
  return 'speech.webm'
}

/** A provider's error text without the key in it (gateways quote the key they rejected). */
function redact(text: string, apiKey: string | null): string {
  return apiKey ? text.split(apiKey).join('[redacted]') : text
}

export interface VoiceTranscriptionDeps {
  connections: LlmConnection[]
  defaultSlug: string | null
  getApiKey: (slug: string) => Promise<string | null>
  fetch?: typeof fetch
  timeoutMs?: number
}

export async function transcribeVoice(request: VoiceTranscriptionRequest, deps: VoiceTranscriptionDeps): Promise<VoiceTranscriptionResult> {
  const engines = listVoiceEngines(deps.connections, deps.defaultSlug)
  const engine = (request.connectionSlug && engines.find(e => e.connectionSlug === request.connectionSlug)) || engines[0]
  if (!engine) {
    return {
      ok: false,
      code: 'no_engine',
      message: 'Voice input needs a connection that can transcribe speech: an OpenAI or Groq API key, or a custom OpenAI-compatible endpoint. Add one in Settings → AI.',
    }
  }
  const connection = deps.connections.find(c => c.slug === engine.connectionSlug)!
  const endpoint = voiceEndpointFor(connection)!

  const audio = Buffer.from(request.audioBase64 || '', 'base64')
  if (audio.length === 0) return { ok: false, code: 'no_audio', message: 'Nothing was recorded.', engine }
  if (audio.length > MAX_VOICE_AUDIO_BYTES) return { ok: false, code: 'no_audio', message: 'The recording is too long to transcribe (25 MB at most).', engine }

  const apiKey = await deps.getApiKey(connection.slug)
  if (!apiKey && connection.authType !== 'none') {
    return { ok: false, code: 'not_authenticated', message: `${connection.name} has no API key. Add it in Settings → AI.`, engine }
  }

  const form = new FormData()
  const type = request.mimeType?.split(';')[0]?.trim() || 'audio/webm'
  form.append('file', new Blob([new Uint8Array(audio)], { type }), audioFileName(request.mimeType || type))
  form.append('model', endpoint.model)
  const language = request.language?.trim().toLowerCase()
  if (language && language !== 'auto') form.append('language', language)
  form.append('response_format', 'json')

  const url = `${endpoint.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`
  const headers: Record<string, string> = { ...(endpoint.headers ?? {}) }
  if (apiKey) headers.authorization = `Bearer ${apiKey}`

  const doFetch = deps.fetch ?? fetch
  let response: Response
  try {
    response = await doFetch(url, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(deps.timeoutMs ?? 60_000) })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ok: false, code: 'network', message: `Could not reach ${connection.name} to transcribe: ${redact(reason, apiKey)}`, engine }
  }

  const body = await response.text()
  if (!response.ok) {
    let detail = body
    try {
      const parsed = JSON.parse(body) as { error?: { message?: string } | string; message?: string }
      detail = (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) || parsed.message || body
    } catch {
      // Not JSON: the text as it came
    }
    detail = redact(detail.trim().slice(0, 300), apiKey)
    if (response.status === 401 || response.status === 403) {
      return { ok: false, code: 'not_authenticated', message: `${connection.name} refused the key (${response.status}): ${detail}`, engine }
    }
    if (response.status === 404 || response.status === 405) {
      return { ok: false, code: 'endpoint_missing', message: `${connection.name} has no speech-to-text endpoint (${response.status}). Pick another connection in the mic's menu.`, engine }
    }
    return { ok: false, code: 'request_failed', message: `${connection.name} could not transcribe (${response.status}): ${detail}`, engine }
  }

  let text = body
  try {
    const parsed = JSON.parse(body) as { text?: unknown }
    if (typeof parsed.text === 'string') text = parsed.text
  } catch {
    // `text` response format: the body is the transcript
  }
  return { ok: true, text: text.trim(), engine }
}
