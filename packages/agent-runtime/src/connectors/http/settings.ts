/** The settings of a connection of the kind `http`: where the system is, how the Runtime signs in, and how much it may ask. The secret is no part of them. */
import { z } from 'zod'
import { HeaderNameSchema } from '@nexgile/agent-spec/schema'
import { addressSchema, AuthoritySchema, encryptionProblem, line, NumberHeaderSchema, PerDaySchema, PersonSignInSchema, problemIn, sameHeader, signInAddresses, TlsSchema } from '../settings.ts'
import { HttpTokenServiceSchema, SIGNED_WAYS } from './sign-ins/settings.ts'

const EXAMPLE = 'https://ledger.example.com/api'

/** Whether a path goes up and out of the address that stands in front of it. */
const leaves = (path: string): boolean => !(URL.parse(`https://example.com/in${path}`)?.pathname.startsWith('/in/') ?? false)

export const HttpSettingsSchema = z
  .strictObject({
    url: addressSchema(EXAMPLE)
      .refine((value) => !value.includes('?'), 'Leave out "?" and what comes after it. A read or an action says that itself, in "query".')
      .describe(`The address in front of each path: "${EXAMPLE}".`),
    /** How the secret of the connection is sent. */
    sign_in: z.union(
      [
        // the last one: the secret is a key that stands in the place of the name (HTTP Basic), and the password says nothing
        z.enum(['none', 'bearer', 'key_as_user']),
        z.strictObject({ header: HeaderNameSchema.refine((name) => !/^(accept|content-type|if-match)$/i.test(name), 'This header belongs to the call.') }),
        z.strictObject({ basic: z.strictObject({ user: line.refine((name) => !name.includes(':'), 'A name with ":" cannot be sent.') }) }),
        z.strictObject({ oauth: HttpTokenServiceSchema }),
        z.strictObject({ person: PersonSignInSchema }),
        ...SIGNED_WAYS,
      ],
      { error: 'Say how the Runtime signs in: none, bearer, { header: X-Api-Key }, { basic: { user: ... } }, { oauth: { token_url: ..., client_id: ... } }, { person: { authorize_url: ..., token_url: ..., client_id: ... } }, { signed_token: { algorithm: ... } }, { aws: { service: ..., region: ... } }, { signed_body: { header: ..., over: ... } }, or { soap_header: { user: ... } }.' },
    ),
    /** The Runtime shows a certificate on each line to the system, and to the service that gives its tokens, beside what `sign_in` says. */
    client_certificate: z.literal(true, { error: 'Write "client_certificate: true", or leave it out.' }).optional(),
    tls: TlsSchema.optional(),
    /** For the system itself. Another service, such as the one that gives the tokens, is checked as every address is. */
    ca: AuthoritySchema.optional(),
    /**
     * Where the system describes itself with OpenAPI, for the watch over the business map: a path behind `url`, which is asked for with the
     * sign-in of the connection, or a full address, which never gets the secret.
     */
    openapi: z.union([z.string().max(2000).regex(/^\/[^\s#]*$/), addressSchema('https://ledger.example.com/openapi.json')], { error: 'Write a path behind the address, such as "/openapi.json", or a full address that begins with "https:".' }).optional(),
    /**
     * What the test of the connection reads: a path behind `url`, which is asked for with GET and the sign-in of the connection. No address is the same in all
     * services, so without it a test cannot show that an account may read.
     */
    test_path: z.string().max(2000).regex(/^\/[^\s#]*$/, 'Write a path behind the address, such as "/customers?limit=1".').refine((path) => !leaves(path), 'This path leads out of the address of the connection.').optional(),
    /** Calls at the same time. The others wait. */
    at_once: z.int().min(1).max(200).optional(),
    /** Calls that begin within one second. Without it, as many as there are. */
    per_second: z.int().min(1).max(1000).optional(),
    /** Calls of the Runtime in a day at most, on the clock of the area. What comes after that waits for the next day. */
    per_day: PerDaySchema.optional(),
    number_header: NumberHeaderSchema.optional(),
  })
  .superRefine(({ url, sign_in, client_certificate: shows, tls, openapi, number_header }, ctx) => {
    const same = sameHeader(sign_in, number_header)
    if (same !== null) ctx.addIssue({ code: 'custom', message: same, path: ['number_header'] })
    const own = openapi?.startsWith('/')
    if (own && typeof sign_in === 'object' && 'soap_header' in sign_in) ctx.addIssue({ code: 'custom', message: 'This sign-in stands inside of a SOAP message, and the description is fetched without one. Write a full address that needs no sign-in, or leave it out.', path: ['openapi'] })
    if (shows && tls === 'off') ctx.addIssue({ code: 'custom', message: 'A certificate is shown while the line is encrypted, and "tls: off" is for one without encryption.', path: ['client_certificate'] })
    if (shows && URL.canParse(url) && new URL(url).protocol === 'http:') ctx.addIssue({ code: 'custom', message: 'A certificate can only be shown to an address that begins with "https:".', path: ['url'] })
    if (!shows && typeof sign_in === 'object' && 'oauth' in sign_in && sign_in.oauth.client_in === 'certificate') ctx.addIssue({ code: 'custom', message: 'Then the connection has to show a certificate: write "client_certificate: true" beside "sign_in".', path: ['sign_in', 'oauth', 'client_in'] })
    const addresses: Array<[string[], string]> = [[['url'], url], ...signInAddresses(sign_in), ...(openapi === undefined || openapi.startsWith('/') ? [] : [[['openapi'], openapi] as [string[], string]])]
    if (own && typeof sign_in === 'object' && 'person' in sign_in) ctx.addIssue({ code: 'custom', message: 'Behind the sign-in of each person, the Runtime cannot read this by itself. Write a full address that needs no sign-in, or leave it out.', path: ['openapi'] })
    for (const [path, address] of addresses) {
      const problem = encryptionProblem(address, tls)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path })
    }
  })
export type HttpSettings = z.infer<typeof HttpSettingsSchema>

export const DEFAULT_AT_ONCE = 10

/** What a person has to repair in the settings, or null. */
export const httpSettingsProblem = (settings: unknown): string | null => problemIn(HttpSettingsSchema, settings)
