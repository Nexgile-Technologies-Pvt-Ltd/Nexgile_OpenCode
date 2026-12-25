/** The settings of a connection of the kind `sql`: where the database is and how it is asked. The password is no part of them. */
import { z } from 'zod'
import { isTimeZone } from '@nexgile/agent-spec/schema'

const line = (max: number) => z.string().min(1).max(max).regex(/^[^\p{Cc}]*$/u, 'Write one line.')

export const SqlSettingsSchema = z.strictObject({
  system: z.enum(['postgresql', 'sqlserver']),
  host: line(255).regex(/^[^\s/@?#]+$/, 'Write only the name or the address of the machine, without "//" and without a port.'),
  port: z.int().min(1).max(65_535).optional(),
  database: line(128),
  user: line(128).describe('An account that can only read, and only what agents may see.'),
  /** `verify`: the connection is encrypted and the certificate is checked. `off`: only for a database on the same machine. */
  tls: z.enum(['verify', 'off']).optional(),
  /** The certificate of the company's own certificate authority, as PEM. */
  ca: z.string().max(100_000).startsWith('-----BEGIN CERTIFICATE-----').optional(),
  /**
   * The name under which the database gets the person: a setting such as `app.person` on PostgreSQL (`current_setting('app.person', true)`),
   * a key of the session context on SQL Server (`session_context(N'person')`).
   */
  person_setting: z.string().max(100).regex(/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/, 'Write a name such as "app.person".').optional(),
  /** The zone of times that the database keeps without one. */
  time_zone: z.string().refine(isTimeZone, 'Write a name of the time zone database, such as "Europe/Berlin".').optional(),
  /** Reads at the same time. The others wait. */
  at_once: z.int().min(1).max(50).optional(),
})
  .superRefine((value, ctx) => {
    if (value.system === 'postgresql' && value.person_setting !== undefined && !value.person_setting.includes('.')) {
      ctx.addIssue({ code: 'custom', message: 'On PostgreSQL the name of an own setting has a point in it, such as "app.person".', path: ['person_setting'] })
    }
  })
export type SqlSettings = z.infer<typeof SqlSettingsSchema>

/** The setting on PostgreSQL and the key on SQL Server when nothing is written. */
export const DEFAULT_PERSON_SETTING = 'nexgile.person'

export const personSettingOf = (settings: SqlSettings): string => settings.person_setting ?? DEFAULT_PERSON_SETTING

/** What a person has to repair in the settings, or null. */
export function settingsProblem(settings: unknown): string | null {
  const result = SqlSettingsSchema.safeParse(settings)
  if (result.success) return null
  const [issue] = result.error.issues
  return `${issue!.path.length > 0 ? `"${issue!.path.join('.')}": ` : ''}${issue!.message}`
}
