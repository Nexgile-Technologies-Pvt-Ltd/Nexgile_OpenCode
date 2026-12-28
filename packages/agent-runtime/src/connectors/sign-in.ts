/** How a connection of any kind signs in, whatever its settings look like: for whoever does not know the kinds, such as the access of a person. */
import type { Json, JsonObject } from '../contracts/index.ts'
import { openApp } from './app/settings.ts'
import { McpPersonSignInSchema, type PersonSignIn } from './settings.ts'

const isReady = (settings: { app?: unknown }): boolean => typeof settings.app === 'string'

/** Where the settings say this, or null: everybody uses one account, or none. */
export function personSignInOf(settings: { sign_in?: unknown; app?: unknown }): PersonSignIn | null {
  if (isReady(settings)) {
    const signIn = openApp(settings)?.sign_in
    return typeof signIn === 'object' && 'person' in signIn ? signIn.person : null
  }
  const found = McpPersonSignInSchema.safeParse((settings.sign_in as { person?: unknown } | null | undefined)?.person)
  return found.success ? found.data : null
}

/** The address of the system that the settings lead to, or null. */
export function addressOf(settings: JsonObject): string | null {
  const url = isReady(settings) ? openApp(settings)?.url : settings.url
  return typeof url === 'string' ? url : null
}

/** The same connection to another copy of the system. A service for access tokens that is a part of the system is there too. */
export function settingsAt(settings: JsonObject, url: string): JsonObject {
  // of a ready connection, every address goes along: each host of the system is a part of the path there
  if (isReady(settings)) return { ...settings, made_up: url }
  const { url: before, sign_in: signIn } = settings
  if (typeof before !== 'string' || typeof signIn !== 'object' || signIn === null || Array.isArray(signIn)) return { ...settings, url }
  const [from, to] = [before, url].map((one) => one.replace(/\/+$/, '')) as [string, string]
  const isOf = (value: Json): value is string => typeof value === 'string' && (value === from || value.startsWith(`${from}/`))
  const moved = ([name, value]: [string, Json]): [string, Json] => [name, (name.endsWith('_url') || name === 'issuer' || name === 'resource') && isOf(value) ? to + value.slice(from.length) : value]
  const ways = Object.entries(signIn).map(([way, given]): [string, Json] => [way, typeof given === 'object' && given !== null && !Array.isArray(given) ? Object.fromEntries(Object.entries(given).map(moved)) : given])
  return { ...settings, url, sign_in: Object.fromEntries(ways) }
}
