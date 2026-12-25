/** The settings of a connection of the kind `http`: where the system is, how the Runtime signs in, and how much it may ask. The secret is no part of them. */
import { z } from 'zod'
import { HeaderNameSchema } from '@nexgile/agent-spec/schema'
import { isHeaderValue } from '../access.ts'
import { addressSchema, encryptionProblem, problemIn, TlsSchema } from '../settings.ts'

const EXAMPLE = 'https://ledger.example.com/api'
const line = z.string().max(2000).refine(isHeaderValue, 'Write one line, without a space at its ends.')

const OauthSchema = z.strictObject({
  /** The secret of the connection is the secret of this client. */
  token_url: addressSchema('https://login.example.com/oauth2/token').describe('Where an access token is asked for.'),
  client_id: line,
  scope: line.optional(),
  audience: line.optional(),
  /** Where the client and its secret stand in the question. Without it, `header`, which every such service has to take. */
  client_in: z.enum(['header', 'body']).optional(),
})
export type OauthSettings = z.infer<typeof OauthSchema>

export const HttpSettingsSchema = z
  .strictObject({
    url: addressSchema(EXAMPLE)
      .refine((value) => !value.includes('?'), 'Leave out "?" and what comes after it. A read or an action says that itself, in "query".')
      .describe(`The address in front of each path: "${EXAMPLE}".`),
    /** How the secret of the connection is sent. */
    sign_in: z.union(
      [
        z.enum(['none', 'bearer']),
        z.strictObject({ header: HeaderNameSchema.refine((name) => !/^(accept|content-type|if-match)$/i.test(name), 'This header belongs to the call.') }),
        z.strictObject({ basic: z.strictObject({ user: line.refine((name) => !name.includes(':'), 'A name with ":" cannot be sent.') }) }),
        z.strictObject({ oauth: OauthSchema }),
      ],
      { error: 'Say how the Runtime signs in: none, bearer, { header: X-Api-Key }, { basic: { user: ... } }, or { oauth: { token_url: ..., client_id: ... } }.' },
    ),
    tls: TlsSchema.optional(),
    /**
     * Where the system describes itself with OpenAPI, for the watch over the business map: a path behind `url`, which is asked for with the
     * sign-in of the connection, or a full address, which never gets the secret.
     */
    openapi: z.union([z.string().max(2000).regex(/^\/[^\s#]*$/), addressSchema('https://ledger.example.com/openapi.json')], { error: 'Write a path behind the address, such as "/openapi.json", or a full address that begins with "https:".' }).optional(),
    /** Calls at the same time. The others wait. */
    at_once: z.int().min(1).max(200).optional(),
    /** Calls that begin within one second. Without it, as many as there are. */
    per_second: z.int().min(1).max(1000).optional(),
  })
  .superRefine(({ url, sign_in, tls, openapi }, ctx) => {
    const addresses: [string[], string][] = [[['url'], url]]
    if (typeof sign_in === 'object' && 'oauth' in sign_in) addresses.push([['sign_in', 'oauth', 'token_url'], sign_in.oauth.token_url])
    if (openapi !== undefined && !openapi.startsWith('/')) addresses.push([['openapi'], openapi])
    for (const [path, address] of addresses) {
      const problem = encryptionProblem(address, tls)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path })
    }
  })
export type HttpSettings = z.infer<typeof HttpSettingsSchema>

export const DEFAULT_AT_ONCE = 10

/** What a person has to repair in the settings, or null. */
export const httpSettingsProblem = (settings: unknown): string | null => problemIn(HttpSettingsSchema, settings)
