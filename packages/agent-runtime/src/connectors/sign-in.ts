/** How a connection of any kind signs in, whatever its settings look like: for whoever does not know the kinds, such as the access of a person. */
import { createHash } from 'node:crypto'
import { APPS } from '@nexgile/agent-connectors/all'
import { CARD_PATH } from '@nexgile/agent-spec/a2a'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { ConnectionRow } from '../store/index.ts'
import { type Lacking, openApp, rightsLackingIn } from './app/settings.ts'
import type { Trust } from './http/sign-ins/certificate.ts'
import { type ConsentSignIn, McpPersonSignInSchema } from './settings.ts'

export type { Lacking } from './app/settings.ts'

const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const isReady = (settings: { app?: unknown }): boolean => typeof settings.app === 'string'

/** Where the settings say that each person agrees for an account of their own, or null: everybody uses one account, or none. */
export function personSignInOf(settings: { sign_in?: unknown; app?: unknown }): ConsentSignIn | null {
  if (isReady(settings)) {
    const signIn = openApp(settings)?.sign_in
    return typeof signIn === 'object' && 'person' in signIn ? signIn.person : null
  }
  const found = McpPersonSignInSchema.safeParse((settings.sign_in as { person?: unknown } | null | undefined)?.person)
  return found.success ? found.data : null
}

/** Where the settings say that an administrator agrees once, for an account that the whole area uses, or null. Only a ready connection has that. */
export function areaSignInOf(settings: { sign_in?: unknown; app?: unknown }): ConsentSignIn | null {
  const signIn = isReady(settings) ? openApp(settings)?.sign_in : undefined
  return typeof signIn === 'object' && 'area' in signIn ? signIn.area : null
}

/** For which other interfaces of its vendor the account of an area needs a token of its own, each with what that is asked for with. Only what the settings allow counts. */
export function otherScopesOf(settings: { sign_in?: unknown; app?: unknown }): string[] {
  const open = isReady(settings) ? openApp(settings) : null
  if (!open || Object.keys(areaSignInOf(settings)?.elsewhere?.asked ?? {}).length === 0) return []
  return Object.values(open.own_tokens ?? {}).flatMap((one) => (typeof one === 'object' && one !== null && 'area' in one && one.area.forScope !== undefined ? [one.area.forScope] : []))
}

/**
 * The system of a ready connection whose company can have fields of its own, or things that an input names, when the connection signs in by itself:
 * then its account can say which. Else null. `choices`: what it can be asked for, by the names in the catalogue.
 */
export function systemWithFields(settings: { app?: unknown }): { app: string; choices: string[] } | null {
  const open = isReady(settings) ? openApp(settings) : null
  if (!open || !(open.app.fields_of ?? open.app.choices) || personSignInOf(settings) !== null) return null
  return { app: open.app.id, choices: Object.keys(open.app.choices ?? {}) }
}

/** What people read of a connection: "Google Workspace (team-mail)", and "Google Workspace" of the one that is called as the system. A system that is no ready one has only the name of the connection. */
export const calledTo = (connection: string, { app }: { app?: unknown }): string =>
  typeof app === 'string' && Object.hasOwn(APPS, app) ? (connection === app ? APPS[app]!.name : `${APPS[app]!.name} (${connection})`) : connection

/** What the connection needs and this access may not do, by the catalogue. Null: nothing, or nobody can say. */
export function rightsLacking(settings: { app?: unknown }, granted: string | null): Lacking | null {
  const open = granted !== null && isReady(settings) ? openApp(settings) : null
  return open && rightsLackingIn(open, granted)
}

/** Another one when the connection leads somewhere else, signs in in another way or may do something else: what was found out before says nothing then. */
export const digestOf = ({ kind, settings, secret }: Pick<ConnectionRow, 'kind' | 'settings' | 'secret'>): string => createHash('sha256').update(JSON.stringify([kind, settings, secret])).digest('hex')

/** The address of the system that the settings lead to, or null. */
export function addressOf(settings: JsonObject): string | null {
  const url = isReady(settings) ? openApp(settings)?.url : settings.url
  return typeof url === 'string' ? url : null
}

/** Where the system answers, and who has signed its certificate when the settings say so. Null: they lead to no address. */
export function trustOf(settings: JsonObject): Trust | null {
  const { url, ca, trusted_at } = isReady(settings) ? (openApp(settings) ?? {}) as Partial<Trust> : (settings as Partial<Trust>)
  return typeof url === 'string' ? { url, ...(ca !== undefined && { ca }), ...(trusted_at && { trusted_at }) } : null
}

/** The same connection to another copy of the system. A service for access tokens that is a part of the system is there too. */
export function settingsAt({ agent_at: _elsewhere, ...settings }: JsonObject, url: string): JsonObject {
  // of a ready connection, every address goes along: each host of the system is a part of the path there
  if (isReady(settings)) return { ...settings, made_up: url }
  const { url: before, sign_in: signIn } = settings
  if (typeof before !== 'string') return { ...settings, url }
  if (before.endsWith(CARD_PATH)) {
    // of an agent of another platform the settings name its card, which lies below the agent itself. Over there it may lead to no other host
    const there = settingsAt({ ...settings, url: before.slice(0, -CARD_PATH.length) }, url.replace(/\/+$/, ''))
    return { ...there, url: `${String(there.url)}${CARD_PATH}` }
  }
  if (!isObject(signIn)) return { ...settings, url }
  const [from, to] = [before, url].map((one) => one.replace(/\/+$/, '')) as [string, string]
  const isOf = (value: string): boolean => value === from || value.startsWith(`${from}/`)
  const leadsToIt = (name: string): boolean => name.endsWith('_url') || ['issuer', 'resource', 'audience'].includes(name)
  // each way to sign in has its own fields, and one that signs a token has them one level deeper
  const moved = (given: JsonObject): JsonObject => Object.fromEntries(Object.entries(given).map(([name, value]) => [name, isObject(value) ? moved(value) : typeof value === 'string' && leadsToIt(name) && isOf(value) ? to + value.slice(from.length) : value]))
  return { ...settings, url, sign_in: moved(signIn) }
}
