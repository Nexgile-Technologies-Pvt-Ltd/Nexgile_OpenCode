/** The model of an organisation for the tests of Studio's assistant: a connection that every workspace shares, and the default one. */
import type { APIRequestContext } from '@playwright/test'
import type { ScriptedModel } from '../../support/fixtures.ts'
import { platformClient } from '../../support/platform.ts'
import type { StudioOrg } from './studio.ts'

export async function shareModel(request: APIRequestContext, org: StudioOrg, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = platformClient(request)
  const params = { orgId: org.id }
  await client.call('ai.connections.create', {
    params,
    // The scripted model takes any key
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } } = await client.call('ai.policy.get', { params })
  await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
}
