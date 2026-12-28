import type { ScriptedModel } from '../../support/fixtures.ts'
import { clientOf, type SpecsTeam } from './specs-fixtures.ts'

const NOBODY: Pick<ScriptedModel, 'baseUrl' | 'model'> = { baseUrl: 'https://model.example.test/v1', model: 'some-model' }

/** An AI connection of the organisation, to the test's own model. Without one it is only so that the drawer shows its box: nothing is sent to it. */
export async function connectModel(team: SpecsTeam, { baseUrl, model }: Pick<ScriptedModel, 'baseUrl' | 'model'> = NOBODY): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    // a key for no provider; nothing secret about it
    body: { slug: 'nobody', name: 'Nobody', presetId: 'custom', providerType: 'pi_compat', baseUrl, models: [model], defaultModel: model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'nobody' },
  })
}
