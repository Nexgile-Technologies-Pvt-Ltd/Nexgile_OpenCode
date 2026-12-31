/**
 * What somebody types to connect a database, or to change where one is (WIS-4): the fields of its system and of its way to sign in (`DATA_FORMS`), what is
 * missing, and what goes to the platform. What was typed for one system stays while somebody looks at another one.
 */
import { DATA_FORMS, DATA_LIMITS, type DataConnection, type DataConnectionBody, type DataConnectionPatch, type DataFormField, type DataSystem, type DataWay } from '@nexgile/platform-client'
import { typedNumber } from '../../format'
import { wrongKey } from './words'

export interface PlaceForm {
  name: string
  about: string
  system: DataSystem
  /** Of each system the way that was chosen. */
  ways: Partial<Record<DataSystem, DataWay>>
  values: Readonly<Record<string, string>>
  secrets: Readonly<Record<string, string>>
  /** Without encryption, where the installation allows it for a private address. */
  isPlain: boolean
}
export const EMPTY_FORM: PlaceForm = { name: '', about: '', system: 'snowflake', ways: {}, values: {}, secrets: {}, isPlain: false }

export const wayOf = ({ system, ways }: Pick<PlaceForm, 'system' | 'ways'>): DataWay => ways[system] ?? DATA_FORMS[system].ways[0]!.way
/** What is asked for now, in its order. `more`: what most people leave as it is. */
export function fieldsOf(form: Pick<PlaceForm, 'system' | 'ways'>): { place: DataFormField[]; signIn: DataFormField[]; secret: readonly DataFormField[]; more: DataFormField[] } {
  const { fields, ways } = DATA_FORMS[form.system]
  const way = ways.find((one) => one.way === wayOf(form))!
  const isUsual = ({ name, isRequired }: DataFormField) => isRequired || name === 'port'
  return { place: fields.filter(isUsual), signIn: way.fields.filter(isUsual), secret: way.secret, more: [...fields, ...way.fields].filter((field) => !isUsual(field)) }
}

export function formOf({ name, about, system, settings }: Pick<DataConnection, 'name' | 'about' | 'system' | 'settings'>): PlaceForm {
  const { sign_in: way, tls, ...values } = settings ?? {}
  return { name, about, system, ways: way === undefined ? {} : { [system]: way as DataWay }, values: Object.fromEntries(Object.entries(values).map(([field, value]) => [field, String(value)])), secrets: {}, isPlain: tls === 'off' }
}

const filled = (values: Readonly<Record<string, string>>, fields: readonly DataFormField[]): Array<[string, string]> => fields.flatMap(({ name }) => ((values[name] ?? '').trim() === '' ? [] : [[name, values[name]!] as [string, string]]))
/** The settings as the platform takes them: none that is empty, and a port as a number when it is one. */
function settingsOf(form: PlaceForm): Record<string, string | number> {
  const { place, signIn, more } = fieldsOf(form)
  const settings: Record<string, string | number> = Object.fromEntries(filled(form.values, [...place, ...signIn, ...more]).map(([name, value]) => [name, name === 'port' ? Number(typedNumber(value)) : value.trim()]))
  return form.isPlain ? { ...settings, tls: 'off' } : settings
}
const secretOf = (form: PlaceForm): Record<string, string> => Object.fromEntries(filled(form.secrets, fieldsOf(form).secret))

/** Where the secret goes: when one of these is another, the platform wants the secret again (`place.ts` there). */
const GOES_TO = ['host', 'port', 'tls', 'ca', 'token_url', 'sign_in_url'] as const
/** The secret that is there goes on being good: it goes to the same server in the same way. */
export function keepsSecret(form: PlaceForm, { settings, secretSetAt }: Pick<DataConnection, 'settings' | 'secretSetAt'>): boolean {
  const next = settingsOf(form)
  return secretSetAt !== null && settings !== null && settings.sign_in === wayOf(form) && GOES_TO.every((name) => settings[name] === next[name])
}

/** What is missing or cannot be right, by the name of the field: the key of its words. */
export function wrongIn(form: PlaceForm, before: DataConnection | null): Record<string, string> {
  const { place, signIn, secret, more } = fieldsOf(form)
  const wrong: Record<string, string> = {}
  if (form.name.trim() === '') wrong.name = 'web.data.wrong.missing'
  for (const { name, isRequired } of [...place, ...signIn]) if (isRequired && (form.values[name] ?? '').trim() === '') wrong[name] = 'web.data.wrong.missing'
  const port = typedNumber(form.values.port ?? '')
  if ([...place, ...signIn].some(({ name }) => name === 'port') && port !== '' && !(/^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65_535)) wrong.port = wrongKey('port')
  for (const { name } of [...place, ...signIn, ...more]) if ((form.values[name] ?? '').length > DATA_LIMITS.settingChars) wrong[name] = wrongKey(name)
  const isKept = before !== null && keepsSecret(form, before) && Object.keys(secretOf(form)).length === 0
  for (const { name, isRequired } of secret) {
    if (!isKept && isRequired && (form.secrets[name] ?? '').trim() === '') wrong[name] = before === null ? 'web.data.wrong.missing' : 'web.data.wrong.secretAgain'
    if ((form.secrets[name] ?? '').length > DATA_LIMITS.secretChars) wrong[name] = wrongKey(name)
  }
  return wrong
}

export const newBody = (form: PlaceForm): DataConnectionBody => ({ name: form.name.trim(), about: form.about.trim(), system: form.system, way: wayOf(form), settings: settingsOf(form), secret: secretOf(form) })
/** Only what is another than before. Null: nothing is. */
export function changedBody(form: PlaceForm, before: DataConnection): DataConnectionPatch | null {
  const [settings, secret, { sign_in: way, ...old }] = [settingsOf(form), secretOf(form), before.settings ?? {}]
  const names = new Set([...Object.keys(settings), ...Object.keys(old)])
  const isMoved = way !== wayOf(form) || [...names].some((name) => settings[name] !== old[name])
  const hasSecret = Object.keys(secret).length > 0
  const [name, about] = [form.name.trim(), form.about.trim()]
  const body: DataConnectionPatch = {
    expectedVersion: before.version,
    ...(name !== before.name && { name }), ...(about !== before.about && { about }),
    ...((isMoved || hasSecret) && { place: { way: wayOf(form), settings, relaySystemId: before.relay?.systemId ?? null, ...(hasSecret && { secret }) } }),
  }
  return Object.keys(body).length === 1 ? null : body
}
