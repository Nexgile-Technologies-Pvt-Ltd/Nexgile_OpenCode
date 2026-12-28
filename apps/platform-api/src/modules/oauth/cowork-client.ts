/**
 * The first-party OAuth client of a Cowork workspace's Specs (CWK-1). Its tokens are made only by `issueCoworkToken`
 * (cowork.ts), never through the authorization or token endpoints; migration 0419 seeds the row and `ensureCoworkClient`
 * puts it back at startup if it is missing. The history of an item shows what a session does under this name.
 */
export const COWORK_CLIENT_ID = 'nexgile-cowork'

export const COWORK_CLIENT_SEED = {
  id: COWORK_CLIENT_ID,
  clientName: 'Cowork',
  /** Not an address: no authorization request can ever be sent back to it. */
  redirectUris: ['urn:nexgile:cowork'],
  allowedResources: ['/mcp'],
} as const
