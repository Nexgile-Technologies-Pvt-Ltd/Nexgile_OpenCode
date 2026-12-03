/**
 * `whoami` (HND-01 step 4): the token's person, their organisations (the `id` is what `/api/v1/orgs/:orgId/...`
 * routes take, which HND-03's cloud account reads for SAG-03) and the OAuth client's name.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'

export const whoamiTool = defineSpecsTool('whoami', async (deps, _input, ctx) => {
  const row = await deps.store.whoami(ctx.principal.userId, SPECS_MCP_LIMITS.organisations)
  if (!row) throw new McpToolFailure('not_found', 'Your account is not available.')
  const who = row.user.name ?? row.user.email ?? row.user.id
  const orgs = row.organisations.map((o) => `- ${o.name} (\`${o.slug}\`, id ${o.id})`)
  const text = [
    `Signed in as **${who}**${row.user.email && row.user.name ? ` (${row.user.email})` : ''} through ${ctx.principal.clientName}.`,
    '',
    orgs.length > 0 ? `Organisations:\n${orgs.join('\n')}` : 'You are not a member of any organisation.',
  ].join('\n')
  return { result: { user: row.user, organisations: row.organisations, client: { name: ctx.principal.clientName } }, text }
})
