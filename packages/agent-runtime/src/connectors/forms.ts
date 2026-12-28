/**
 * What a page needs to ask a person for a connection of each kind (CNX-1, #2009). It is made from the schemas that check the settings, so a further
 * kind, a further way to sign in or a further field needs its words on the page, and no new page (docs/agents/connections.md).
 */
import { WorkerSettingsSchema } from '../workers/settings.ts'
import { appSettingsSchema } from './app/settings.ts'
import { type Described, describe, formField, type FormField, formFields } from './form-fields.ts'
import { HttpSettingsSchema } from './http/settings.ts'
import { McpSettingsSchema } from './mcp/settings.ts'
import { ServiceNowSettingsSchema } from './servicenow/settings.ts'
import { SharePointSettingsSchema } from './sharepoint/settings.ts'
import { databaseForms } from './sql/forms.ts'

export interface WayToSignIn {
  /** Its name in `sign_in`. */
  way: string
  /** Such as `{ header: X-Api-Key }`: what stands behind the name is the value of the one field, and no object. */
  isOne: boolean
  /** The settings need not name it. */
  isUsual: boolean
  /** The fields stand beside `sign_in` in the settings, and not in it: `sign_in: key_pair, user: AGENTS`. */
  isBeside?: true
  fields: FormField[]
}

export interface ConnectionForm {
  kind: 'app' | 'http' | 'mcp' | 'servicenow' | 'sharepoint' | 'sql' | 'worker'
  /** Of a database: which one it is, with the port when nobody writes one. */
  system: { id: string; title: string; port: number } | null
  /** Where it is and how it is asked. */
  fields: FormField[]
  /** What says who signs in, whatever the way. */
  account: FormField[]
  /** None: nothing has to sign in there. */
  signIn: WayToSignIn[]
}

export interface ConnectionForms {
  forms: ConnectionForm[]
  /** Microsoft Entra is OAuth, and of its fields a person knows only the tenant. `{tenant}` in the address stands for it, and `signed` is how it takes a certificate in place of a secret. */
  entra: { token_url: string; signed: { as: 'client'; algorithm: 'PS256'; certificate_as: 'x5t#S256' } }
}
/** https://learn.microsoft.com/entra/identity-platform/certificate-credentials */
const ENTRA: ConnectionForms['entra'] = { token_url: 'https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token', signed: { as: 'client', algorithm: 'PS256', certificate_as: 'x5t#S256' } }

/** Only whoever runs the machine says who it is in the cloud. */
const ONLY_IN_FILE = ['access']
/** Of a ready connection: these come from the description of its system, which the page reads itself. */
const OF_DESCRIPTION = ['app', 'fields', 'only']

let made: ConnectionForms | null = null
/** The schemas are the same as long as the program runs. */
export const connectionForms = (): ConnectionForms => (made ??= { forms: [...services(), ...databases(), worker()], entra: ENTRA })

function services(): ConnectionForm[] {
  const all = { http: HttpSettingsSchema, servicenow: ServiceNowSettingsSchema, sharepoint: SharePointSettingsSchema, mcp: McpSettingsSchema, app: appSettingsSchema() } as const
  return Object.entries(all).map(([kind, schema]) => {
    const described = describe(schema)
    const { sign_in: signIn } = described.properties!
    return { kind: kind as keyof typeof all, system: null, fields: formFields(described, ['sign_in', ...(kind === 'app' ? OF_DESCRIPTION : [])]), account: [], signIn: (signIn!.anyOf ?? [signIn!]).flatMap(waysIn) }
  })
}

function waysIn({ enum: several, const: only, properties = {} }: Described): WayToSignIn[] {
  const words = several ?? (typeof only === 'string' ? [only] : null)
  if (words) return words.map((way) => ({ way, isOne: false, isUsual: false, fields: [] }))
  return Object.entries(properties).map(([way, given]) => (given.properties ? { way, isOne: false, isUsual: false, fields: formFields(given, ONLY_IN_FILE) } : { way, isOne: true, isUsual: false, fields: [formField(way, given, true)] }))
}

const databases = (): ConnectionForm[] =>
  databaseForms().map(({ system: id, title, port, fields, signIn }) => ({
    kind: 'sql',
    system: { id, title, port },
    fields: fields.filter(({ name }) => name !== 'user'),
    account: fields.filter(({ name }) => name === 'user'),
    signIn: signIn.map(({ way, fields: own }, at) => ({ way, isOne: false, isUsual: at === 0, ...(own.length > 0 && { isBeside: true as const }), fields: own })),
  }))

const worker = (): ConnectionForm => ({ kind: 'worker', system: null, fields: formFields(describe(WorkerSettingsSchema)), account: [], signIn: [] })
