/**
 * The first-party OAuth client of SAG-09's Ask the agent chat. Its tokens are made only by `issueInternalAgentToken`
 * (internal-agent.ts), never through the authorization or token endpoints; migration 0073 seeds the row and
 * `ensureInternalAgentClient` puts it back at startup if it is missing.
 */
export const INTERNAL_AGENT_CLIENT_ID = 'nexgile-specs-agent'

export const INTERNAL_AGENT_CLIENT_SEED = {
  id: INTERNAL_AGENT_CLIENT_ID,
  clientName: 'Nexgile Ask the agent',
  /** Not an address: no authorization request can ever be sent back to it. */
  redirectUris: ['urn:nexgile:specs-agent'],
  allowedResources: ['/mcp'],
} as const
