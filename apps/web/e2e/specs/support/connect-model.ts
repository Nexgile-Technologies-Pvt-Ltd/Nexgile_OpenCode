import { clientOf, type SpecsTeam } from './specs-fixtures.ts'

/** An AI connection of the organisation, so that the drawer shows its box. Nothing is sent to it here. */
export async function connectModel(team: SpecsTeam): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    // a key for no provider; nothing secret about it
    body: { slug: 'nobody', name: 'Nobody', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://model.example.test/v1', models: ['some-model'], defaultModel: 'some-model', apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'nobody' },
  })
}
