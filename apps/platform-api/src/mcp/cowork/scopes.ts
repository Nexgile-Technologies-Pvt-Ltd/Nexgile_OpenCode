/** The scopes of the tools for threads of Cowork at `/mcp` (DOR-3), and who has them. Pure: the sign-in, the route and the tools ask here. */
import type { CoworkOAuthScope } from '@nexgile/platform-client'
import { SAME_AS_TOKEN_SCOPE } from '../../authz/scopes.ts'
import { COWORK_CLIENT_ID } from '../../modules/oauth/cowork-client.ts'
import type { McpPrincipal } from '../actor.ts'
import { SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'

export const THREADS_OFF = 'Starting work in Cowork from other tools is turned off for now. Threads that work go on, and are in Cowork.'
/** Somebody who left the only organisation of the sign-in: nothing is turned off, and nobody can turn it on for them. */
export const NO_ORGANISATION = 'The person is a member of no organisation in which this sign-in may start work in Cowork. Tell them, and do not try again.'

/** What a client asks for that wants to start threads: it reads them too. */
export const SCOPES_TO_WRITE = ['cowork:read', 'cowork:write'] as const satisfies readonly CoworkOAuthScope[]

/** Where the program of a workspace says in which thread from outside a call was made: the thread's id here (server-core `session-manager/outside-caller.ts`). */
export { OUTSIDE_THREAD_HEADER as INSIDE_THREAD_HEADER } from '@nexgile/shared/threads/outside'

/** One of Nexgile's own agents: they work in a workspace themselves, and get none of these tools. */
export const isOurs = (principal: Pick<McpPrincipal, 'clientId'>): boolean => principal.clientId === SPECS_AGENT_CLIENT_ID || principal.clientId === COWORK_CLIENT_ID

/** Writing includes seeing what one writes to. */
export const mayRead = (principal: Pick<McpPrincipal, 'clientId' | 'scopes'>): boolean => !isOurs(principal) && (principal.scopes.includes('cowork:read') || principal.scopes.includes('cowork:write'))
export const mayWrite = (principal: Pick<McpPrincipal, 'clientId' | 'scopes'>): boolean => !isOurs(principal) && principal.scopes.includes('cowork:write')

/** The scopes of Cowork that a personal API token has at `/mcp`, by its own. */
export const coworkScopesOfToken = (scopes: readonly string[]): CoworkOAuthScope[] => (Object.keys(SAME_AS_TOKEN_SCOPE) as CoworkOAuthScope[]).filter((name) => scopes.includes(SAME_AS_TOKEN_SCOPE[name]))

/** Whether the caller hears of these tools at all, also that they are turned off: its sign-in, or its API token, has one of their scopes. */
export const namesThreads = (principal: Pick<McpPrincipal, 'clientId' | 'scopes' | 'kind'>): boolean => mayRead(principal) || (principal.kind === 'api_token' && coworkScopesOfToken(principal.scopes).length > 0)
