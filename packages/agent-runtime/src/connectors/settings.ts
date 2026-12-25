/** What the settings of connections have in common: the address of a system, and what a person reads who has to repair them. */
import { z } from 'zod'
import type { Json, JsonObject } from '../contracts/index.ts'
import { isHeaderValue } from './access.ts'

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/

/** `verify` is what holds without it. `off`: an address with "http:" on another machine, without encryption. */
export const TlsSchema = z.enum(['verify', 'off'])

export const addressSchema = (example: string) =>
  z
    .string()
    .max(2000)
    .superRefine((value, ctx) => {
      const problem = addressProblem(value, `For example "${example}".`)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
    })

export const line = z.string().max(2000).refine(isHeaderValue, 'Write one line, without a space at its ends.')

/** A service that gives access tokens (OAuth 2.0). The secret of the connection is the secret of this client. */
export const TokenServiceSchema = z.strictObject({
  token_url: addressSchema('https://login.example.com/oauth2/token').describe('Where an access token is asked for.'),
  client_id: line,
  scope: line.optional(),
  audience: line.optional(),
  /** Where the client and its secret stand in the question. Without it, `header`, which every such service has to take. */
  client_in: z.enum(['header', 'body']).optional(),
})
export type TokenServiceSettings = z.infer<typeof TokenServiceSchema>

/** Each person signs in with their own account of the system, on a page of its service. */
export const PersonSignInSchema = TokenServiceSchema.extend({
  authorize_url: addressSchema('https://login.example.com/oauth2/authorize').describe('The page on which a person agrees.'),
})
export type PersonSignIn = z.infer<typeof PersonSignInSchema>

/** Where the settings say this, or null: everybody uses one account, or none. */
export function personSignInOf({ sign_in }: { sign_in?: unknown }): PersonSignIn | null {
  const found = PersonSignInSchema.safeParse((sign_in as { person?: unknown } | null | undefined)?.person)
  return found.success ? found.data : null
}

/** Every address in what a connection says about its sign-in, with its place. */
export function signInAddresses(signIn: unknown): Array<[string[], string]> {
  if (typeof signIn !== 'object' || signIn === null) return []
  return Object.entries(signIn).flatMap(([way, given]) =>
    typeof given === 'object' && given !== null ? Object.entries(given as Record<string, unknown>).flatMap(([name, value]) => (name.endsWith('_url') && typeof value === 'string' ? [[['sign_in', way, name], value] as [string[], string]] : [])) : [],
  )
}

/** The same connection to another copy of the system. A service for access tokens that is a part of the system is there too. */
export function settingsAt(settings: JsonObject, url: string): JsonObject {
  const { url: before, sign_in: signIn } = settings
  if (typeof before !== 'string' || typeof signIn !== 'object' || signIn === null || Array.isArray(signIn)) return { ...settings, url }
  const [from, to] = [before, url].map((one) => one.replace(/\/+$/, '')) as [string, string]
  const moved = ([name, value]: [string, Json]): [string, Json] => [name, name.endsWith('_url') && typeof value === 'string' && value.startsWith(`${from}/`) ? to + value.slice(from.length) : value]
  const ways = Object.entries(signIn).map(([way, given]): [string, Json] => [way, typeof given === 'object' && given !== null && !Array.isArray(given) ? Object.fromEntries(Object.entries(given).map(moved)) : given])
  return { ...settings, url, sign_in: Object.fromEntries(ways) }
}

function addressProblem(value: string, example: string): string | null {
  if (!URL.canParse(value)) return `This is not a full address. ${example}`
  const { protocol, username, password, hash } = new URL(value)
  if (protocol !== 'https:' && protocol !== 'http:') return `An address of a server begins with "https:". ${example}`
  if (username !== '' || password !== '') return 'Take the name and the password out of the address. They are the secret of the connection.'
  if (hash !== '') return 'Leave out "#" and what comes after it.'
  return null
}

/** Why this address may not be used without encryption, or null. */
export function encryptionProblem(address: string, tls: z.infer<typeof TlsSchema> | undefined): string | null {
  if (tls === 'off' || !URL.canParse(address)) return null
  const { protocol, hostname } = new URL(address)
  return protocol === 'http:' && !LOOPBACK.test(hostname) ? 'This address is not encrypted. Write "https:", or "tls: off" when everybody on the way may read along.' : null
}

/** What a person has to repair in the settings, or null. */
export function problemIn(schema: z.ZodType, settings: unknown): string | null {
  const result = schema.safeParse(settings)
  if (result.success) return null
  const [issue] = result.error.issues
  return `${issue!.path.length > 0 ? `"${issue!.path.join('.')}": ` : ''}${issue!.message}`
}
