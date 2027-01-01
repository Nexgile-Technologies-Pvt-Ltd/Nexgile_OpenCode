/**
 * Where the speech of an organisation's people is turned into text (EVR-3, docs/cloud/dictation.md).
 *
 * - An Owner or Admin chooses it under Settings, AI: every connection that can listen (the state without a choice), one of them, or only the
 *   browser of who speaks. The choice goes to each workspace with the other AI settings, and counts there also for the dictation of before.
 * - A chosen connection that is gone, or cannot listen any more, leaves the browser: never quietly another provider.
 */
import type { OrgTx } from '@nexgile/db'
import { type AiWorkspaceScope, type DictationConnection, type OrgDictation, OrgDictationPlace } from '@nexgile/platform-client'
import { speechRouteFor } from '@nexgile/server-core/services/voice-transcription'
import type { LlmConnection } from '@nexgile/shared/config/llm-connections'
import { getPiModelsForAuthProvider } from '@nexgile/shared/config/models-pi'

export interface SpeechRow {
  id: string
  slug: string
  name: string
  preset_id: string
  provider_type: string
  base_url: string | null
  models: string[]
  default_model: string | null
  workspace_scope: AiWorkspaceScope
}

const PI_AUTH_PROVIDER_ALIASES: Readonly<Record<string, string>> = { 'minimax-global': 'minimax' }

/** The connection as a workspace has it, as far as its speech service goes by it (the runner's `orgLlmConnection`). */
export function asWorkspaceHasIt(row: SpeechRow): LlmConnection {
  const { slug, name, preset_id: preset, provider_type: type, base_url: address } = row
  const base = { slug, name, createdAt: 0 }
  if (type === 'pi_compat') {
    return { ...base, providerType: 'pi_compat', authType: 'api_key_with_endpoint', ...(address ? { baseUrl: address } : {}), customEndpoint: { api: 'openai-completions' }, models: row.models }
  }
  if (type !== 'pi') return { ...base, providerType: 'anthropic', authType: 'api_key' }
  const models = row.models.length > 0 ? row.models : getPiModelsForAuthProvider(preset).map((model) => model.id)
  return { ...base, providerType: 'pi', authType: 'api_key', piAuthProvider: PI_AUTH_PROVIDER_ALIASES[preset] ?? preset, ...(address ? { baseUrl: address } : {}), models, ...(row.default_model ? { defaultModel: row.default_model } : {}) }
}

/** What the page and the microphone know of a connection that can listen; null: it cannot. */
export function dictationConnectionOf(row: SpeechRow): DictationConnection | null {
  const route = speechRouteFor(asWorkspaceHasIt(row))
  if (!route) return null
  return {
    connection: row.slug,
    name: row.name,
    model: (route.model || (route.protocol === 'xai-stt' ? 'Grok speech-to-text' : 'DeepSeek ASR')).slice(0, 200),
    isEverywhere: row.workspace_scope === 'all' && row.base_url === null && row.provider_type === 'pi',
  }
}

export async function dictationPlaceOf(tx: OrgTx): Promise<{ place: OrgDictationPlace; version: number; at: Date | null }> {
  const [row] = await tx.named('ai_dictation.get')<{ dictation: unknown; dictation_version: number; dictation_at: Date | null }>`
    select dictation, dictation_version, dictation_at from org_ai_policies where org_id = ${tx.orgId}`
  const read = OrgDictationPlace.safeParse(row?.dictation)
  return {
    // A choice that this release cannot read is one of a newer release: the strictest reading of it
    place: read.success ? read.data : row?.dictation ? { kind: 'browser' } : { kind: 'any' },
    version: Number(row?.dictation_version ?? 0),
    at: row?.dictation_at ?? null,
  }
}

export const speechRows = (tx: OrgTx) => tx.named('ai_dictation.connections')<SpeechRow & { key_ciphertext: Uint8Array }>`
  select id, slug, name, preset_id, provider_type, base_url, models, default_model, workspace_scope, key_ciphertext from org_ai_connections
  where org_id = ${tx.orgId}
  order by lower(name), slug`

/** The shared connections that can listen. */
export async function dictationConnections(tx: OrgTx): Promise<DictationConnection[]> {
  return (await speechRows(tx)).flatMap((row) => dictationConnectionOf(row) ?? [])
}

export async function getDictation(tx: OrgTx, may: { send: boolean; change: boolean }): Promise<OrgDictation> {
  const [{ place, version, at }, connections] = [await dictationPlaceOf(tx), await dictationConnections(tx)]
  return {
    place,
    isGone: place.kind === 'connection' && !connections.some((one) => one.connection === place.connection),
    connections,
    maySend: may.send,
    mayChange: may.change,
    version,
    updatedAt: at ? at.toISOString() : null,
  }
}
