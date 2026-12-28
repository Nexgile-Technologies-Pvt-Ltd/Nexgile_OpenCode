/** What the settings of connections have in common: the address of a system, and what a person reads who has to repair them. */
import { z } from 'zod'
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
/**
 * Somebody agrees on a page of the service: each person for their own account, or an administrator for the account of the area. The last two
 * come only from the catalogue of ready connections. `extra`: more for the address of the page. `saysNoRights`: what the service writes beside
 * a token about its rights cannot be used.
 */
export type ConsentSignIn = z.infer<typeof PersonSignInSchema> & { extra?: Readonly<Record<string, string>>; saysNoRights?: true }

/** Every address in what a connection says about its sign-in, with its place. */
export function signInAddresses(signIn: unknown): Array<[string[], string]> {
  if (typeof signIn !== 'object' || signIn === null) return []
  return Object.entries(signIn).flatMap(([way, given]) =>
    typeof given === 'object' && given !== null ? Object.entries(given as Record<string, unknown>).flatMap(([name, value]) => (name.endsWith('_url') && typeof value === 'string' ? [[['sign_in', way, name], value] as [string[], string]] : [])) : [],
  )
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
