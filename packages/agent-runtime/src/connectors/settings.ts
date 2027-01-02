/** What the settings of connections have in common: the address of a system, and what a person reads who has to repair them. */
import { usualWay } from '@nexgile/agent-connectors/secrets'
import { z } from 'zod'
import { isHeaderValue, type ToolCall } from '../contracts/index.ts'

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/

/** `verify` is what holds without it. `off`: an address with "http:" on another machine, without encryption. */
export const TlsSchema = z.enum(['verify', 'off']).meta({ usual: 'verify' })
/** The certificate of the company's own certificate authority, as PEM. The system is then trusted by this one alone. */
export const AuthoritySchema = z.string().max(100_000).startsWith('-----BEGIN CERTIFICATE-----', 'Paste the certificate of the authority as PEM. It begins with "-----BEGIN CERTIFICATE-----".')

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
  client_in: z.enum(['header', 'body']).meta({ usual: 'header' }).optional(),
})

/** What a service of an MCP server needs on top of that, and what the page "Add an MCP server" finds out and writes here. */
const McpTokenServiceSchema = TokenServiceSchema.extend({
  /**
   * `none`: the service wants no proof, because the answer comes back to an address that it knows. `signed`: the program signs with a key of its
   * own, whose public half stands in its client document.
   */
  client_in: z.enum(['header', 'body', 'none', 'signed']).meta({ usual: 'header' }).optional(),
  /** The name of the service, letter by letter. The client and its tokens belong to it. */
  issuer: addressSchema('https://login.example.com').optional(),
  /** For whom the token is: the address by which the server calls itself (RFC 8707). */
  resource: addressSchema('https://tools.example.com/mcp').optional(),
})
export type TokenServiceSettings = z.infer<typeof McpTokenServiceSchema>

/** The program itself signs in, without a person (OAuth 2.0 with client credentials). */
export const McpProgramSignInSchema = McpTokenServiceSchema

/** Each person signs in with their own account of the system, on a page of its service. */
const page = { authorize_url: addressSchema('https://login.example.com/oauth2/authorize').describe('The page on which a person agrees.') }
export const PersonSignInSchema = TokenServiceSchema.extend(page)
/**
 * What only the catalogue of ready connections says. `extra`: more for the address of the page. `saysNoRights`: what the service writes beside a
 * token about its rights cannot be used. `asksOtherwise`: nor can what was asked for, because the page has other words than the actions for what an
 * access may do. `asksInJson`: it takes no form. `knowsNoPkce`: it refuses the fields of PKCE. `elsewhere`: rights at another interface of the
 * same vendor, which takes a token of its own. `forScope`: the call goes to such an interface, and this is what its token is asked for with.
 * `optional`: which of the rights the account may lack, and the name behind the "?" with which they are asked for. `rightsIn`: what it calls the rights of an access in place of "scope". `answerAt`: where the answer for a code can stand. `renewsItself`: an access is renewed with itself.
 */
type OfCatalogue = { extra?: Readonly<Record<string, string>>; saysNoRights?: true; asksOtherwise?: true; asksInJson?: true; knowsNoPkce?: true; optional?: { as: string; rights: readonly string[] }; elsewhere?: Elsewhere; forScope?: string; rightsIn?: 'permissions'; answerAt?: readonly (string | number)[]; renewsItself?: RenewsItself }
/** `begins`: how the catalogue writes such rights, "SharePoint:". `asked`: those of the settings, each with the words with which a person is asked for it. */
export interface Elsewhere { begins: readonly string[]; asked: Readonly<Record<string, string>> }
/** Two questions of a service that has no refresh token. Both are asked with GET, and what they need stands behind the "?". `afterMs`: how old an access has to be. */
export interface RenewsItself { change: { url: string; grant: string }; renew: { url: string; grant: string }; afterMs: number }
export type AppConsentSignIn = z.infer<typeof PersonSignInSchema> & OfCatalogue
export const McpPersonSignInSchema = McpTokenServiceSchema.extend({
  ...page,
  /** Whether each answer of the page has to name the service (RFC 9207). */
  tells_issuer: z.boolean().optional(),
})
/** Somebody agrees on a page of the service: each person for their own account, or an administrator for the account of the area. */
export type ConsentSignIn = z.infer<typeof McpPersonSignInSchema> & OfCatalogue

/** Headers that say who calls, from where, or how the request is written. None of them comes from whoever starts a run. */
const NOT_PASSED_ON = /^(authorization|proxy-.*|cookie2?|set-cookie|host|origin|referer|forwarded|via|x-forwarded-.*|x-real-ip|x-api-key|content-.*|accept|accept-encoding|transfer-encoding|te|trailer|upgrade|connection|keep-alive|expect|date|user-agent|mcp-.*|idempotency-key|if-.*|sec-.*|.*(token|secret|password|api-?key|session).*)$/i
export const MOST_PASSED_ON = 20

/** Names of headers that come with the start of a run and go along with each call of this connection, such as the tenant of the caller. */
export const PassOnSchema = z
  .array(
    z.string().superRefine((name, ctx) => {
      if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(name)) ctx.addIssue({ code: 'custom', message: 'This is not the name of a header. For example "x-acme-tenant".' })
      else if (NOT_PASSED_ON.test(name)) ctx.addIssue({ code: 'custom', message: `"${name}" says who calls or how, and nobody who starts a run says that for the connection.` })
    }),
  )
  .max(MOST_PASSED_ON)
  .refine((names) => new Set(names.map((name) => name.toLowerCase())).size === names.length, 'A name stands here twice.')
export const isPassedOn = (name: string): boolean => PassOnSchema.safeParse([name]).success

/** Formats of their own: a number of ours in them would break whoever reads them. */
const HAS_A_FORM = /^(traceparent|tracestate|baggage|b3|x-b3-.*|x-amzn-trace-id|x-cloud-trace-context)$/i
/**
 * The header in which the system hears the number by which our record knows a call: of an action the number of the attempt, of a read that of the run. Whoever looks
 * at a request in the log of the system finds the run with it. Left out: nothing of ours goes along.
 */
/** How many calls of a day the Runtime takes, of those that a system has for the whole company. */
export const PerDaySchema = z.int().min(1).max(1_000_000_000)
/** Of a hundred calls that a system has for the whole company in a day, so many stay for the other programs. Only where the system says how many are used. */
export const KeptForOthersSchema = z.int().min(0).max(90)
/** So many, unless the settings say something else. */
export const KEPT_FOR_OTHERS = 10

export const NumberHeaderSchema = z
  .string()
  .superRefine((name, ctx) => {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(name)) ctx.addIssue({ code: 'custom', message: 'This is not the name of a header. For example "X-Correlation-ID".' })
    else if (HAS_A_FORM.test(name)) ctx.addIssue({ code: 'custom', message: `"${name}" has a form of its own, and our number would break it. Take another name, such as "X-Correlation-ID".` })
    else if (NOT_PASSED_ON.test(name)) ctx.addIssue({ code: 'custom', message: `"${name}" says something else to every server. Take another name, such as "X-Correlation-ID".` })
  })
  .describe('The name of a header. With each call it says the number of the attempt, or that of the run when something is only read: "X-Correlation-ID".')
/** Why both cannot stand in one header, or null. */
export const sameHeader = (signIn: unknown, name: string | undefined): string | null =>
  name !== undefined && typeof signIn === 'object' && signIn !== null && 'header' in signIn && String(signIn.header).toLowerCase() === name.toLowerCase() ? `"${name}" holds the secret of the connection already.` : null

/** The headers of a call with that number. What the call says in this header by itself, such as its key against repeats, stays. */
export function withNumber(headers: Headers, name: string | undefined, { attemptId, from }: Partial<Pick<ToolCall, 'attemptId' | 'from'>>): Headers {
  const number = attemptId ?? from?.runId
  if (name === undefined || number === undefined || headers.has(name)) return headers
  const all = new Headers(headers)
  all.set(name, number)
  return all
}

/** Every address in what a connection says about its sign-in, with its place. */
export function signInAddresses(signIn: unknown): Array<[string[], string]> {
  if (typeof signIn !== 'object' || signIn === null) return []
  return Object.entries(signIn).flatMap(([way, given]) =>
    typeof given === 'object' && given !== null ? Object.entries(given as Record<string, unknown>).flatMap(([name, value]) => (name.endsWith('_url') && typeof value === 'string' ? [[['sign_in', way, name], value] as [string[], string]] : [])) : [],
  )
}

/** What a sign-in needs so that it can be proven, with its place, or null. */
export function proofProblem(signIn: unknown): [string[], string] | null {
  if (typeof signIn !== 'object' || signIn === null) return null
  for (const [way, given] of Object.entries(signIn)) {
    const { client_in, issuer, tells_issuer } = (typeof given === 'object' && given !== null ? given : {}) as Partial<ConsentSignIn>
    if (client_in === 'signed' && issuer === undefined) return [['sign_in', way, 'issuer'], 'What the program signs is for one service alone. Write its name: "issuer".']
    if (tells_issuer === true && issuer === undefined) return [['sign_in', way, 'issuer'], 'Write the name of the service, so that its answer can be compared with it: "issuer".']
    if (way === 'oauth' && client_in === 'none') return [['sign_in', way, 'client_in'], 'A program that signs in for itself has to prove who it is: "header", "body" or "signed".']
  }
  return null
}

/** Whether the connection signs in without a secret of its own. The bot of a channel has its secret there, a client that signs with the key of the program, or that proves nothing, has none, and neither has the machine itself. */
export const needsNoSecret = ({ system, sign_in: signIn = system === undefined ? undefined : usualWay(system), client_certificate: shows, sites, search }: { system?: unknown; sign_in?: unknown; client_certificate?: unknown; sites?: unknown; search?: unknown }): boolean =>
  // the pages of the web are open to everybody, and only a search has a key
  shows !== true && ((signIn === undefined && sites !== undefined && search === undefined) || ['none', 'machine', 'kerberos', 'channel'].includes(signIn as string) || (typeof signIn === 'object' && signIn !== null && ('machine' in signIn || Object.values(signIn).some((given: { client_in?: string; access?: string } | null) => given?.access === 'machine' || ['none', 'signed'].includes(given?.client_in ?? '')))))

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
  const { path, message } = innermost(result.error.issues[0]!)
  return `${path.length > 0 ? `"${path.join('.')}": ` : ''}${message}`
}

/** Of several ways to write something, the one that was meant: what is wrong inside of it says more than the list of all ways. */
function innermost(issue: z.core.$ZodIssue): Pick<z.core.$ZodIssue, 'path' | 'message'> {
  if (issue.code !== 'invalid_union') return issue
  const meant = issue.errors.find((issues) => issues.length > 0 && issues.every(({ path }) => path.length > 1))?.[0]
  // what is missing is shown best by the example in the list
  if (!meant || (meant.code === 'invalid_type' && meant.message.endsWith('received undefined'))) return issue
  const { path, message } = innermost(meant)
  return { path: [...issue.path, ...path], message }
}
