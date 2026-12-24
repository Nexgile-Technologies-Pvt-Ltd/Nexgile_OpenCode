/**
 * `whoami` (HND-01 step 4): the token's person, their organisations (the `id` is what `/api/v1/orgs/:orgId/...`
 * routes take, which HND-03's cloud account reads for SAG-03) and the OAuth client's name. Its audit event is in the
 * person's organisation when they have one only (as the lists across organisations), else in the platform's log. A
 * personal API token (HND-04) lists only its organisation and names the token; an agent's token lists the organisation of its answer (`callOrgOf`).
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { McpToolFailure } from '../errors.ts'
import { callOrgOf, defineSpecsTool } from './define.ts'
import { noteScope } from './lookup.ts'

export const whoamiTool = defineSpecsTool('whoami', async (deps, _input, ctx) => {
  const row = await deps.store.whoami(ctx.principal.userId, SPECS_MCP_LIMITS.organisations, callOrgOf(ctx))
  if (!row) throw new McpToolFailure('not_found', 'Your account is not available.')
  if (row.organisations.length === 1) noteScope(ctx, row.organisations[0]!)
  const who = row.user.name ?? row.user.email ?? row.user.id
  const orgs = row.organisations.map((o) => `- ${o.name} (\`${o.slug}\`, id ${o.id})`)
  const text = [
    `Signed in as **${who}**${row.user.email && row.user.name ? ` (${row.user.email})` : ''} through ${ctx.principal.kind === 'api_token' ? `the API token "${ctx.principal.clientName}"` : ctx.principal.clientName}.`,
    '',
    orgs.length > 0 ? `Organisations:\n${orgs.join('\n')}` : 'You are not a member of any organisation.',
  ].join('\n')
  return { result: { user: row.user, organisations: row.organisations, client: { name: ctx.principal.clientName } }, text }
})
