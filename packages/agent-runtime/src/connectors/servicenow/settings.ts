/** The settings of a connection of the kind `servicenow`: which instance, how the Runtime signs in, and where the number of an attempt goes. */
import { z } from 'zod'
import { addressSchema, encryptionProblem, line, PerDaySchema, PersonSignInSchema, problemIn, signInAddresses, TlsSchema, TokenServiceSchema } from '../settings.ts'
import { COLUMN_NAME } from './columns.ts'

const EXAMPLE = 'https://acme.service-now.com'

export const ServiceNowSettingsSchema = z
  .strictObject({
    url: addressSchema(EXAMPLE)
      .refine((value) => !value.includes('?') && !/\/api(\/|$)/.test(value), `Write only the address of the instance, such as "${EXAMPLE}". The Runtime adds the rest.`)
      .describe(`The address of the instance: "${EXAMPLE}".`),
    /** How the secret of the connection is sent. */
    sign_in: z.union(
      [
        z.strictObject({ basic: z.strictObject({ user: line.refine((name) => !name.includes(':'), 'A name with ":" cannot be sent.') }) }),
        z.strictObject({ oauth: TokenServiceSchema }),
        z.strictObject({ person: PersonSignInSchema }),
        z.strictObject({ header: z.literal('x-sn-apikey') }),
      ],
      { error: 'Say how the Runtime signs in: { basic: { user: ... } }, { oauth: { token_url: ..., client_id: ... } }, { header: x-sn-apikey }, or { person: { authorize_url: ..., token_url: ..., client_id: ... } }.' },
    ),
    tls: TlsSchema.optional(),
    /**
     * The column into which a new record gets the number of the attempt that made it. ServiceNow has no key against repeats, so a record whose
     * answer was lost is found by this number.
     */
    attempt_column: z.string().max(80).regex(COLUMN_NAME, 'Write the name of a column, such as "correlation_id".').optional(),
    /** Calls at the same time. The others wait. */
    at_once: z.int().min(1).max(200).optional(),
    /** Calls that begin within one second. Without it, as many as there are. */
    per_second: z.int().min(1).max(1000).optional(),
    /** Calls of the Runtime in a day at most. */
    per_day: PerDaySchema.optional(),
  })
  .superRefine(({ url, sign_in, tls }, ctx) => {
    for (const [path, address] of [[['url'], url] as [string[], string], ...signInAddresses(sign_in)]) {
      const problem = encryptionProblem(address, tls)
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path })
    }
  })
export type ServiceNowSettings = z.infer<typeof ServiceNowSettingsSchema>

export const DEFAULT_ATTEMPT_COLUMN = 'correlation_id'

/** What a person has to repair in the settings, or null. */
export const serviceNowSettingsProblem = (settings: unknown): string | null => problemIn(ServiceNowSettingsSchema, settings)
