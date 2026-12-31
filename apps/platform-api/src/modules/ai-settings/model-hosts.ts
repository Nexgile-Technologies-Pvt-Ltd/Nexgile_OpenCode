/**
 * Where the requests of an organisation's AI connections go (SCN-2): the whole way out of a workspace that may reach its model and nothing else.
 * Only providers with one known address, or whose address the organisation entered, can be a connection of an organisation
 * (`orgConnectionPresetProblem`), so there is always an answer that is not a guess.
 */
import type { OrgTx } from '@nexgile/db'
import { API_KEY_PRESETS, GOOGLE_PRESETS, OPENAI_PRESETS, PI_PRESETS } from '@nexgile/shared/config/provider-presets'
import { egressHostsOf } from '../runners/env.ts'
import { chatModelsOf, type ChatAddress } from './cowork-models.ts'

const PRESET_URL = new Map([...API_KEY_PRESETS, ...OPENAI_PRESETS, ...PI_PRESETS, ...GOOGLE_PRESETS].map((preset) => [preset.key as string, preset.url]))

/** As the list of allowed hosts has them: `host`, or `host:port`. */
export function modelHostsOf(connection: ChatAddress): string[] {
  if (connection.baseUrl) return egressHostsOf(connection.baseUrl)
  const known = chatModelsOf(connection).map((model) => model.baseUrl)
  return [...new Set([PRESET_URL.get(connection.presetId) ?? '', ...known].filter((url) => url.startsWith('https://')).flatMap(egressHostsOf))].sort()
}

/** The hosts of the connections that this workspace gets. */
export async function workspaceModelHosts(tx: OrgTx, workspaceId: string): Promise<string[]> {
  const rows = await tx.named('ai_settings.model_hosts')<ChatAddress>`
    select c.preset_id as "presetId", c.provider_type as "providerType", c.base_url as "baseUrl" from org_ai_connections c
    where c.org_id = ${tx.orgId} and (c.workspace_scope = 'all' or exists (
      select 1 from org_ai_connection_workspaces w where w.org_id = c.org_id and w.connection_id = c.id and w.workspace_id = ${workspaceId}))
    order by c.id`
  return [...new Set(rows.flatMap(modelHostsOf))].sort()
}
