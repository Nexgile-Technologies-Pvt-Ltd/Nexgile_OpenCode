/**
 * The form of a connection over HTTP: how what a person types becomes settings, and settings become a form again. Its fields come from the Runtime,
 * which makes them from the schema that checks the settings, so a further field or a further way to sign in needs only its words (`words.ts`).
 * The page for agents of other platforms (`../other-agents`) has a form of the same kind, and so has the one for a database (`../databases`). There the
 * way to sign in is one word, and what it asks stands beside the other fields.
 */
import { parseJson } from '@nexgile/agent-spec/json-text'
import { partsOfKind, wayOfDatabase, wayOfDocuments } from '@nexgile/agent-connectors/secrets'
import type { Answer } from '../api/client.ts'
import { wholeNumberOf } from '../ui/whole-number.ts'

type Forms = Answer<'connections.forms'>
export type Kind = Forms['forms'][number]['kind']
export type Form = Omit<Forms['forms'][number], 'kind'> & Pick<Forms, 'entra'> & {
  /** `index`: the index of a knowledge base, whose stores have forms of their own (`../knowledge/index-form.ts`). `graph`: the Neo4j for its facts (`../knowledge/graph-form.ts`). */
  kind: Kind | 'index' | 'graph'
  /** What has to be given as the secret, where the settings alone do not say it: of a ready system, its description does. */
  secretsOf?(way: string): SecretPart[]
  /** The places of the fields that only this way to sign in cannot do without, such as the ID of the company for a program. */
  needsFor?(way: string): string[]
  /** What the settings of this kind write in another place than the form, such as the name of the account, which stands beside the way to sign in. */
  asWritten?(settings: Settings): Settings
  asTyped?(settings: Settings): Settings
  /** Where the page shows a setting that is no field of the form. */
  besides?(path: readonly string[]): string
}
export type FormField = Form['fields'][number]
type Settings = Answer<'connections.get'>['settings']
export type SecretPart = Answer<'connections.get'>['parts'][number]

/** Of a database and of a document system, its settings say which one it is, and each has a form of its own. */
export const systemIn = (kind: string, settings: Settings): string | null => (kind === 'sql' || kind === 'document_system' ? String(settings.system) : null)

/** The form of this kind, and of a database or a document system of this name. Null: the Runtime has none. */
export function formOf({ forms, entra }: Forms, kind: Kind, system: string | null = null): Form | null {
  const form = forms.find((one) => one.kind === kind && (one.system?.id ?? null) === system)
  return form ? { ...form, entra } : null
}

/** Such as a header with its value. */
export interface Pair {
  name: string
  value: string
}
/** One of those that a person names, such as a function: its name and its own fields. */
export interface Entry {
  name: string
  values: Readonly<Record<string, string>>
}
export interface Draft {
  /** The tab. What was typed into another one stays until the page is left. */
  way: string
  /** By the place of a field: `url`, `aws.region`, `oauth.signed.algorithm`. A field that is there or not has `yes`. */
  values: Readonly<Record<string, string>>
  pairs: Readonly<Record<string, readonly Pair[]>>
  entries?: Readonly<Record<string, readonly Entry[]>>
  /** Tests of packages and drafts may reach it. */
  test: boolean
  /** Settings that are none of the fields: they have a place of their own on the page, such as the skills of an agent. */
  more?: Settings
}

/** Every way that has a name of its own in the settings, except these two: Entra is OAuth where only the tenant is asked, and a certificate can say alone who asks. */
export const [ENTRA, CERTIFICATE] = ['entra', 'certificate_alone']
const IN_ORDER = ['token', 'app', 'basic', ENTRA, CERTIFICATE, 'signed_token', 'aws', 'bearer', 'header', 'key_as_user', 'oauth', 'person', 'signed_body', 'soap_header', 'none']
/** Beside every way, and asked there. */
export const SHOWS_CERTIFICATE = 'client_certificate'
export const YES = 'yes'

/** Whether the line itself can show a certificate, beside every way to sign in. */
export const canShowCertificate = ({ fields }: Pick<Form, 'fields'>): boolean => fields.some(({ name }) => name === SHOWS_CERTIFICATE)

const asksEntra = ({ signIn }: Pick<Form, 'signIn'>): boolean => signIn.some(({ way, fields }) => way === 'oauth' && fields.some(({ name }) => name === 'signed'))

/** The tabs, with what a newer Runtime knows behind them. */
export function waysOf({ signIn, system, fields }: Form): string[] {
  const own = signIn.map(({ way }) => way)
  if (system) return own
  // Entra is asked by OAuth, with a secret or with a certificate, and a certificate is no way of its own where the kind does not know it
  const known = [...(asksEntra({ signIn }) ? [ENTRA] : []), ...(canShowCertificate({ fields }) ? [CERTIFICATE] : []), ...own]
  return [...IN_ORDER.filter((way) => known.includes(way)), ...known.filter((way) => !IN_ORDER.includes(way))]
}

/** Of Entra. They stand for those of OAuth. */
const ENTRA_FIELDS: readonly FormField[] = [
  { name: 'tenant', type: 'text', isRequired: true, longest: 200 },
  { name: 'client_id', type: 'text', isRequired: true, longest: 2000 },
  { name: 'scope', type: 'text', isRequired: true, longest: 2000 },
  { name: 'by', type: 'choice', isRequired: true, choices: ['secret', 'certificate'] },
]
export const fieldsOfWay = ({ signIn }: Form, way: string): readonly FormField[] => (way === ENTRA ? ENTRA_FIELDS : (signIn.find((one) => one.way === way)?.fields ?? []))
export const fieldsOfPlace = ({ fields, account }: Form): readonly FormField[] => [...fields.filter(({ name }) => name !== SHOWS_CERTIFICATE), ...account]
/** Where the fields of a way have their place. Of a database, two ways can ask for the same, such as a role. */
const placeOfWay = ({ system }: Form, way: string): string => (system ? '' : way)

export const isShown = ({ values }: Pick<Draft, 'values'>, place: string): boolean => values[place] === YES
const below = (field: FormField): readonly FormField[] => (field.fields ?? []) as readonly FormField[]

/** Whoever chooses nothing gets the first one, which the page shows. */
export const chosenOf = ({ choices = [], isRequired }: FormField, value: string | undefined): string => value ?? (isRequired ? choices[0] ?? '' : '')

const CLAIMS = 'claims'
/** A claim can be a number, yes or no, or a list. It is typed as JSON then, and a text that would read like one stands in quotes. */
export function claimOf(text: string): unknown {
  try {
    return parseJson(text)
  } catch {
    return text
  }
}
export const claimText = (value: unknown): string => (typeof value === 'string' && claimOf(value) === value ? value : JSON.stringify(value))

function valueOf(field: FormField, place: string, draft: Draft): unknown {
  const text = draft.values[place]
  if (field.type === 'yes') return text === YES || undefined
  if (field.type === 'group') {
    if (text !== YES && !field.isRequired) return undefined
    const group = objectOf(below(field), place, draft)
    // it only holds together what somebody may fill in
    return text !== YES && Object.keys(group).length === 0 && !below(field).some(({ isRequired }) => isRequired) ? undefined : group
  }
  if (field.type === 'words') {
    const pairs = (draft.pairs[place] ?? []).filter(({ name, value }) => name.trim() !== '' || value !== '')
    return pairs.length === 0 ? undefined : Object.fromEntries(pairs.map(({ name, value }) => [name.trim(), field.name === CLAIMS ? claimOf(value) : value]))
  }
  if (field.type === 'entries') {
    const entries = namedIn(draft, place)
    return entries.length === 0 ? undefined : Object.fromEntries(entries.map(({ name, values }) => [name.trim(), objectOf(below(field), '', { ...draft, values })]))
  }
  if (field.type === 'list') {
    const lines = linesOf(text)
    return lines.length === 0 ? undefined : lines
  }
  if (field.type === 'choice') return chosenOf(field, text) || undefined
  if (text === undefined || text.trim() === '') return undefined
  if (field.type === 'number') return wholeNumberOf(text) ?? text
  return field.type === 'long_text' ? text : text.trim()
}
/** Those that somebody has begun to fill in. */
const namedIn = ({ entries }: Draft, place: string): Entry[] => (entries?.[place] ?? []).filter(({ name, values }) => name.trim() !== '' || Object.values(values).some((one) => one.trim() !== ''))
/** A list is typed with one on each line. */
export const linesOf = (text: string | undefined): string[] => (text ?? '').split('\n').map((line) => line.trim()).filter((line) => line !== '')
const objectOf = (fields: readonly FormField[], place: string, draft: Draft): Settings =>
  Object.fromEntries(fields.map((field): [string, unknown] => [field.name, valueOf(field, place === '' ? field.name : `${place}.${field.name}`, draft)]).filter(([, value]) => value !== undefined))

/** As the settings file writes them. */
export function settingsOf(form: Form, draft: Draft): Settings {
  const { way, more } = draft
  if (form.system) {
    const { isUsual = true } = form.signIn.find((one) => one.way === way) ?? {}
    const settings = { system: form.system.id, ...objectOf(fieldsOfPlace(form), '', draft), ...(!isUsual && { sign_in: way }), ...objectOf(fieldsOfWay(form, way), '', draft) }
    return form.asWritten?.(settings) ?? settings
  }
  const settings = {
    ...more,
    ...objectOf(fieldsOfPlace(form), '', draft),
    // a kind to which nobody signs in has no such setting
    ...(form.signIn.length > 0 && { sign_in: signInOf(form, draft) }),
    ...((way === CERTIFICATE || isShown(draft, SHOWS_CERTIFICATE)) && { [SHOWS_CERTIFICATE]: true }),
  }
  return form.asWritten?.(settings) ?? settings
}

function signInOf(form: Form, draft: Draft): unknown {
  const { way } = draft
  if (way === CERTIFICATE) return 'none'
  const given = objectOf(fieldsOfWay(form, way), way, draft)
  if (way === ENTRA) {
    const { tenant = '', by, ...client } = given as Record<string, string>
    return { oauth: { token_url: form.entra.token_url.replace('{tenant}', encodeURIComponent(tenant)), ...client, ...(by === 'certificate' && { signed: form.entra.signed }) } }
  }
  const { isOne, fields } = form.signIn.find((one) => one.way === way) ?? { isOne: false, fields: [] }
  return fields.length === 0 ? way : { [way]: isOne ? (given[fields[0]!.name] ?? '') : given }
}

/** JSON with its fields in order, so that two values can be compared. */
export const inOrder = (value: unknown): string => JSON.stringify(value, (_, one: unknown) => (isObject(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one))
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What is the same for everybody, and would have to be looked up: to read in SharePoint takes these rights. */
const BEGINS_WITH: Partial<Record<Form['kind'], Draft['values']>> = { sharepoint: { 'person.scope': 'offline_access Sites.Read.All' } }
export const emptyDraft = (form?: Form): Draft => ({ way: form?.system ? usualOf(form) : ((form && waysOf(form)[0]) ?? 'basic'), values: (form && BEGINS_WITH[form.kind]) ?? {}, pairs: {}, test: false })
const usualOf = ({ signIn }: Form): string => (signIn.find(({ isUsual }) => isUsual) ?? signIn[0])?.way ?? 'none'

/** What the page shows of settings that hold. */
export function draftOf(form: Form, written: Settings, test: boolean): Draft {
  const settings = form.asTyped?.(written) ?? written
  const values: Record<string, string> = {}
  const pairs: Record<string, Pair[]> = {}
  const entries: Record<string, Entry[]> = {}
  const put = (fields: readonly FormField[], from: Record<string, unknown>, place: string): void => {
    for (const field of fields) {
      const value = from[field.name]
      const here = place === '' ? field.name : `${place}.${field.name}`
      if (value === undefined) continue
      if (field.type === 'group') {
        values[here] = YES
        put(below(field), value as Record<string, unknown>, here)
      } else if (field.type === 'words') pairs[here] = Object.entries(value as Record<string, unknown>).map(([name, one]) => ({ name, value: field.name === CLAIMS ? claimText(one) : String(one) }))
      else if (field.type === 'entries') entries[here] = Object.entries(value as Record<string, Settings>).map(([name, one]) => ({ name, values: draftOf({ ...form, fields: below(field) as Form['fields'], signIn: [], account: [], system: null }, one, false).values }))
      else values[here] = Array.isArray(value) ? value.join('\n') : value === true ? YES : String(value)
    }
  }
  put([...form.fields, ...form.account], settings, '')
  const { sign_in: signIn, ...others } = settings
  if (form.system) {
    put(form.signIn.flatMap(({ fields }) => fields), settings, '')
    return { way: typeof signIn === 'string' ? signIn : usualOf(form), values, pairs, test }
  }
  const known = [...form.fields, ...form.account].map(({ name }) => name)
  const more = Object.fromEntries(Object.entries(others).filter(([name]) => !known.includes(name)))
  const rest = { pairs, test, ...(Object.keys(entries).length > 0 && { entries }), ...(Object.keys(more).length > 0 && { more }) }
  const [way, given] = isObject(signIn) ? Object.entries(signIn)[0]! : [String(signIn ?? (form.signIn.some(({ isUsual }) => isUsual) ? usualOf(form) : 'none')), {}]
  const own = form.signIn.find((one) => one.way === way)
  put(own?.fields ?? [], own?.isOne ? { [own.fields[0]!.name]: given } : isObject(given) ? given : {}, way)
  if (way === 'none' && settings[SHOWS_CERTIFICATE] === true) {
    delete values[SHOWS_CERTIFICATE]
    return { way: CERTIFICATE, values, ...rest }
  }
  const entra = way === 'oauth' && asksEntra(form) ? entraIn(form, given as Record<string, unknown>) : null
  if (entra) return { way: ENTRA, values: { ...values, ...Object.fromEntries(Object.entries(entra).map(([name, value]) => [`${ENTRA}.${name}`, value])) }, ...rest }
  return { way, values, ...rest }
}

/** The fields of Entra, when that is all that these settings of OAuth say. */
function entraIn({ entra }: Form, { token_url: url, client_id, scope, signed, ...more }: Record<string, unknown>): Record<string, string> | null {
  const [before, after] = entra.token_url.split('{tenant}') as [string, string]
  if (Object.keys(more).length > 0 || typeof url !== 'string' || !url.startsWith(before) || !url.endsWith(after) || typeof scope !== 'string') return null
  if (signed !== undefined && inOrder(signed) !== inOrder(entra.signed)) return null
  const tenant = decodeURIComponent(url.slice(before.length, url.length - after.length))
  return tenant === '' || tenant.includes('/') ? null : { tenant, client_id: String(client_id), scope, by: signed === undefined ? 'secret' : 'certificate' }
}

/** What has to be given as its secret. */
export function partsIn(form: Form, draft: Draft): SecretPart[] {
  return form.secretsOf?.(draft.way) ?? partsOfKind(form.kind, settingsOf(form, draft))
}

/** Where a secret goes, and how that is protected. When one of these is another one, the Runtime forgets the secret that was given for the one before. */
const WAY_OUT = ['store', 'server', 'url', 'search', 'host', 'port', 'database', 'user', 'host_key', 'next_host_key', 'agent_at', 'app', 'fields', 'made_up', 'sign_in', 'tls', 'ca', SHOWS_CERTIFICATE] as const
/** Whoever writes down what holds anyway changes nothing. */
const USUALLY: Readonly<Record<string, unknown>> = { tls: 'verify', fields: {}, [SHOWS_CERTIFICATE]: false, port: 22, sign_in: 'password' }
/** Whether another administrator has to agree. The number of a client leads nowhere (`isOtherClient`). */
export function leadsElsewhere(before: Settings, after: Settings, kind: Form['kind'] = 'http'): boolean {
  if (kind === 'document_system') return inOrder(wayOfDocuments(before)) !== inOrder(wayOfDocuments(after))
  if (before.system !== undefined) return inOrder(wayOfDatabase(before)) !== inOrder(wayOfDatabase(after))
  const at = (settings: Settings, name: string): string => inOrder((name === 'sign_in' ? without(settings.sign_in, 'client_id', PEOPLE) : settings[name]) ?? (kind === 'git' && name === 'sign_in' ? 'token' : USUALLY[name]) ?? null)
  return WAY_OUT.some((name) => at(before, name) !== at(after, name))
}
/** It signs in there in the same way as somebody else, so the Runtime forgets the secret of the one before, too. Nobody has to agree to that. */
export const isOtherClient = (before: Settings, after: Settings, kind?: Form['kind']): boolean => !leadsElsewhere(before, after, kind) && inOrder(without(before.sign_in, PEOPLE)) !== inOrder(without(after.sign_in, PEOPLE))
/** In whose names a service account works. It stays the same one, and keeps its key, whoever stands here. */
export const PEOPLE = 'acts_for'
/** `{ oauth: { client_id: … } }` without the client. */
function without(signIn: unknown, ...names: string[]): unknown {
  if (typeof signIn !== 'object' || signIn === null) return signIn ?? null
  return Object.fromEntries(Object.entries(signIn).map(([way, given]) => [way, typeof given === 'object' && given !== null ? { ...given, ...Object.fromEntries(names.map((name) => [name, null])) } : given]))
}

export type Problem = { kind: 'missing' | 'onlyNames' | 'noNumber' | 'twice' | 'noName' | 'noTenant' } | { kind: 'outside'; least: number; most: number }

/** What the page can say by itself before it asks the Runtime, by the place of the field. */
export function problemsOf(form: Form, draft: Draft): Map<string, Problem> {
  const problems = new Map<string, Problem>()
  const look = (fields: readonly FormField[], place: string): void => {
    for (const field of fields) {
      const here = place === '' ? field.name : `${place}.${field.name}`
      const value = valueOf(field, here, draft)
      if (field.type === 'group') {
        if (value !== undefined) look(below(field), here)
      } else if (field.type === 'words') {
        const names = (draft.pairs[here] ?? []).filter(({ name, value: one }) => name.trim() !== '' || one !== '').map(({ name }) => name.trim())
        if (names.includes('')) problems.set(here, { kind: 'noName' })
        else if (new Set(names).size < names.length) problems.set(here, { kind: 'twice' })
      } else if (field.type === 'entries') {
        const all = namedIn(draft, here)
        const names = all.map(({ name }) => name.trim())
        const lacks = below(field).filter(({ isRequired }) => isRequired)
        if (all.length === 0 && field.isRequired) problems.set(here, { kind: 'missing' })
        else if (names.includes('')) problems.set(here, { kind: 'noName' })
        else if (new Set(names).size < names.length) problems.set(here, { kind: 'twice' })
        else if (all.some(({ values }) => lacks.some(({ name }) => (values[name] ?? '').trim() === ''))) problems.set(here, { kind: 'onlyNames' })
      } else if (value === undefined) {
        if (field.isRequired) problems.set(here, { kind: 'missing' })
      } else if (field.type === 'number') {
        const { least = 0, most = Number.MAX_SAFE_INTEGER } = field
        if (typeof value !== 'number') problems.set(here, { kind: 'noNumber' })
        else if (value < least || value > most) problems.set(here, { kind: 'outside', least, most })
      }
    }
  }
  look(fieldsOfPlace(form), '')
  for (const here of form.needsFor?.(draft.way) ?? []) if ((draft.values[here] ?? '').trim() === '') problems.set(here, { kind: 'missing' })
  look(fieldsOfWay(form, draft.way), placeOfWay(form, draft.way))
  const tenant = draft.values[`${ENTRA}.tenant`]?.trim()
  if (draft.way === ENTRA && tenant && !/^[\w.-]+$/.test(tenant)) problems.set(`${ENTRA}.tenant`, { kind: 'noTenant' })
  return problems
}

/** Where the page shows what the Runtime says about `settings.sign_in.aws.region`. Null: no field has it. */
export function placeOf(form: Form, way: string, field: string): string | null {
  const [root, ...path] = field.split('.')
  if (root === 'secret') return field
  if (root !== 'settings') return null
  if (form.system) return path[0] === 'sign_in' ? (deepest(fieldsOfWay(form, way), path.slice(-1), '') ?? 'way') : deepest([...fieldsOfPlace(form), ...fieldsOfWay(form, way)], path, '')
  if (path[0] === 'sign_in') {
    const [, given, name = ''] = path
    if (way === ENTRA && given === 'oauth') return ({ token_url: `${ENTRA}.tenant`, client_id: `${ENTRA}.client_id`, scope: `${ENTRA}.scope` } as Record<string, string>)[name] ?? 'way'
    if (given === undefined || given !== way) return 'way'
    const own = form.signIn.find((one) => one.way === way)
    return own?.isOne ? `${way}.${own.fields[0]!.name}` : (deepest(own?.fields ?? [], path.slice(2), way) ?? 'way')
  }
  return path[0] === SHOWS_CERTIFICATE ? SHOWS_CERTIFICATE : (deepest([...form.fields, ...form.account], path, '') ?? (form.asWritten ? deepest(fieldsOfWay(form, way), path, way) : null) ?? form.besides?.(path) ?? null)
}
/** `aws.region`, and of a value in a field with names that field. */
function deepest(fields: readonly FormField[], [name, ...rest]: readonly string[], place: string): string | null {
  const field = fields.find((one) => one.name === name)
  if (!field) return null
  const here = place === '' ? field.name : `${place}.${field.name}`
  return field.type === 'group' ? (deepest(below(field), rest, here) ?? here) : here
}

/** The name of a connection, as the settings take it. */
export const NAME = /^[a-z][a-z0-9-]{0,62}$/
