/**
 * The scopes that count only where something is turned on: the threads of Cowork (DOR-3) and the company map (USE-8). While no organisation has it they are named to nobody, and
 * nobody is asked for one that counts in none of their organisations. Pure.
 */
import { isCoworkOAuthScope, isMapOAuthScope, type MapOAuthScope, type OAuthScope } from '@nexgile/platform-client'

/** Those that are turned on: for anybody, or for one person. */
export interface ToolScopes {
  cowork: boolean
  map: readonly MapOAuthScope[]
}

export const isTurnedOn = (scope: string, { cowork, map }: ToolScopes): boolean => (isCoworkOAuthScope(scope) ? cowork : isMapOAuthScope(scope) ? map.includes(scope) : true)

/** What a client hears that asks for nothing else than what is turned off. */
export const turnedOffWords = (asked: readonly OAuthScope[]): string =>
  asked.some(isCoworkOAuthScope) ? 'Starting work in Cowork from other tools is turned off for now.' : 'The company map is turned off for other tools for now.'
