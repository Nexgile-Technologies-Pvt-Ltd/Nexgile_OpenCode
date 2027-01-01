/**
 * What a page needs to ask a person for a connection of each kind (CNX-1, #2009). It is made from the schemas that check the settings, so a further
 * kind, a further way to sign in or a further field needs its words on the page, and no new page (docs/agents/connections.md).
 */
import type { z } from 'zod'
import { WorkerSettingsSchema } from '../workers/settings.ts'
import { A2aSettingsSchema } from './a2a/settings.ts'
import { appSettingsSchema } from './app/settings.ts'
import { documentSystemForms } from './document-systems/forms.ts'
import { type Described, describe, formField, type FormField, formFields } from './form-fields.ts'
import { GitSettingsSchema } from './git/settings.ts'
import { HttpSettingsSchema } from './http/settings.ts'
import { McpSettingsSchema } from './mcp/settings.ts'
import { ServiceNowSettingsSchema } from './servicenow/settings.ts'
import { SharePointSettingsSchema } from './sharepoint/settings.ts'
import { SftpSettingsSchema } from './sftp/settings.ts'
import { databaseForms } from './sql/forms.ts'
import { isApp } from './sql/settings.ts'
import { WebSettingsSchema } from './web/settings.ts'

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
  kind: 'a2a' | 'app' | 'document_system' | 'git' | 'http' | 'mcp' | 'servicenow' | 'sftp' | 'sharepoint' | 'sql' | 'web' | 'worker'
  /** Of a database or a document system: which one it is, with the port when nobody writes one. Null: it has none, or no usual one. */
  system: { id: string; title: string; port: number | null } | null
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
/** Of an agent of another platform: its skills and what it is not told have places of their own on its page. */
const OF_CARD = ['skills', 'hide']
/** Of the web: what it is not told has a card of its own on the page. */
const OF_WEB = ['hide']

/** Of a Git server: what is found in a push, too. */
const OF_GIT = ['hide']

let made: ConnectionForms | null = null
/** The schemas are the same as long as the program runs. */
export const connectionForms = (): ConnectionForms => (made ??= { forms: [...services(), ...databases(), ...forDocuments(), forFiles(), worker()], entra: ENTRA })

/** Without the switch "files", nobody is asked about files in another system, without "knowledge" not about the documents of one, without "app_sources" not about a system that is no database, without "computers" not about the sign-ins of their agents, and without "workbench" not about what their commands reach. */
export function formsOfArea({ hasFiles, hasBrowser, hasKnowledge, hasApps, hasComputers, hasWorkbench }: { hasFiles: boolean; hasBrowser: boolean; hasKnowledge: boolean; hasApps: boolean; hasComputers: boolean; hasWorkbench: boolean }): ConnectionForms {
  const all = connectionForms()
  const isLeftOut = (kind: string, field: string): boolean => (kind === 'sharepoint' && field === 'files' && !hasFiles) || (kind === 'web' && ((OF_BROWSER.includes(field) && !hasBrowser) || (field === 'sign_ins' && !hasComputers) || (OF_WORKBENCH.includes(field) && !hasWorkbench)))
  return { ...all, forms: all.forms.filter(({ kind, system }) => (hasFiles || kind !== 'sftp') && (hasKnowledge || kind !== 'document_system') && (hasApps || kind !== 'sql' || !isApp(system!.id))).map((form) => (form.fields.some(({ name }) => isLeftOut(form.kind, name)) ? { ...form, fields: form.fields.filter(({ name }) => !isLeftOut(form.kind, name)) } : form)) }
}
const OF_BROWSER = ['browser', 'forms']
const OF_WORKBENCH = ['programs', 'packages']

/** What people call the system of a database: `Oracle` for `oracle`. */
export const titleOfDatabase = (id: unknown): string | null => connectionForms().forms.find(({ kind, system }) => kind === 'sql' && system!.id === id)?.system?.title ?? null

/** An agent of another platform is added on a page of its own, which shows its card (docs/agents/other-agents.md). */
let ofAgents: ConnectionForms | null = null
export const agentForms = (): ConnectionForms => (ofAgents ??= { forms: [service('a2a', A2aSettingsSchema, OF_CARD)], entra: ENTRA })

function services(): ConnectionForm[] {
  const all = { http: HttpSettingsSchema, servicenow: ServiceNowSettingsSchema, sharepoint: SharePointSettingsSchema, mcp: McpSettingsSchema, app: appSettingsSchema(), git: GitSettingsSchema, web: WebSettingsSchema } as const
  return Object.entries(all).map(([kind, schema]) => service(kind as keyof typeof all, schema, kind === 'app' ? OF_DESCRIPTION : kind === 'web' ? OF_WEB : kind === 'git' ? OF_GIT : []))
}

function service(kind: ConnectionForm['kind'], schema: z.ZodType, elsewhere: readonly string[]): ConnectionForm {
  const described = describe(schema)
  const { sign_in: signIn } = described.properties!
  // the web knows by its search how the key is sent
  return { kind, system: null, fields: formFields(described, ['sign_in', ...elsewhere]), account: [], signIn: signIn ? (signIn.anyOf ?? [signIn]).flatMap(waysIn).map((one) => (one.way === signIn.usual ? { ...one, isUsual: true } : one)) : [] }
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

/** The accounts with which sources of knowledge bases read. The settings always say the way, because each system has its own. */
const forDocuments = (): ConnectionForm[] =>
  documentSystemForms().map(({ system: id, title, fields, signIn }) => ({
    kind: 'document_system', system: { id, title, port: null }, fields, account: [],
    signIn: signIn.map(({ way, fields: own }) => ({ way, isOne: false, isUsual: false, ...(own.length > 0 && { isBeside: true as const }), fields: own })),
  }))

/** Files over SFTP: who signs in stands beside the way, as for a database. */
function forFiles(): ConnectionForm {
  const described = describe(SftpSettingsSchema)
  return {
    kind: 'sftp',
    system: null,
    fields: formFields(described, ['user', 'sign_in']),
    account: formFields({ ...described, properties: { user: described.properties!.user! } }),
    signIn: described.properties!.sign_in!.enum!.map((way) => ({ way, isOne: false, isUsual: way === described.properties!.sign_in!.usual, fields: [] })),
  }
}

const worker = (): ConnectionForm => ({ kind: 'worker', system: null, fields: formFields(describe(WorkerSettingsSchema)), account: [], signIn: [] })
