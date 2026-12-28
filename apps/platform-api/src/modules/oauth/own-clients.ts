/**
 * The first-party clients whose tokens the platform makes by itself, for a person that it let start something: the agent of
 * Specs and Studio (SAG-09) and the sessions of a Cowork workspace (CWK-1). Nobody signs in through them: they are not known
 * to the authorization endpoint, are not in Connected apps, do not count against a person's grants and are no sign-in that an
 * organisation's single sign-on could ask for.
 */
import { COWORK_CLIENT_ID } from './cowork-client.ts'
import { INTERNAL_AGENT_CLIENT_ID } from './internal-agent-client.ts'

export const OWN_CLIENT_IDS: readonly string[] = Object.freeze([INTERNAL_AGENT_CLIENT_ID, COWORK_CLIENT_ID])

export const isOwnClient = (clientId: string): boolean => OWN_CLIENT_IDS.includes(clientId)
