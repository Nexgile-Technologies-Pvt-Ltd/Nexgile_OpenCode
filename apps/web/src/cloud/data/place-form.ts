/**
 * What somebody types to connect a database, or to change where one is (WIS-4): the fields of its system and of its way to sign in (`DATA_FORMS`), what is
 * missing, and what goes to the platform. What was typed for one system stays while somebody looks at another one.
 */
import { DATA_FORMS, DATA_LIMITS, saidByRelay, type DataConnection, type DataConnectionBody, type DataConnectionPatch, type DataFormField, type DataSystem, type DataWay, type NetworkSystem } from '@nexgile/platform-client'
import { typedNumber } from '../../format'
import { wrongKey } from './words'

/** What a relay in the company's network offers and is the database (docs/cloud/inner-systems.md). `systemId`: null while none is chosen. */
export interface Behind extends Pick<NetworkSystem, 'kind' | 'signsIn'> {
  systemId: string | null
}
/** Behind a relay, before somebody chose what. */
export const NONE_CHOSEN: Behind = { systemId: null, kind: 'tcp', signsIn: false }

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
  /** Null: the platform calls it itself. */
  behind: Behind | null
  /** The database has rules of its own about the person who asks (ACR-5), so how it hears of them can be another one. */
  saysWho: boolean
  /** Of several names that the relay has for it the one in its certificate. Empty: the platform takes the first that fits. */
  certificateName: string
}
export const EMPTY_FORM: PlaceForm = { name: '', about: '', system: 'snowflake', ways: {}, values: {}, secrets: {}, isPlain: false, behind: null, saysWho: false, certificateName: '' }

type Asked = Pick<PlaceForm, 'system' | 'ways'> & Partial<Pick<PlaceForm, 'behind' | 'saysWho'>>
export const wayOf = ({ system, ways, behind }: Asked): DataWay => (behind?.signsIn ? 'password' : (ways[system] ?? DATA_FORMS[system].ways[0]!.way))
/** What is asked for now, in its order. `more`: what most people leave as it is. */
export function fieldsOf(form: Asked): { place: DataFormField[]; signIn: DataFormField[]; secret: readonly DataFormField[]; more: DataFormField[] } {
  const { fields, ways } = DATA_FORMS[form.system]
  const way = ways.find((one) => one.way === wayOf(form))!
  const said = form.behind ? saidByRelay(form.behind) : []
  const isUsual = ({ name, isRequired }: DataFormField) => isRequired || name === 'port'
  const asked = (all: readonly DataFormField[]) => all.filter(({ name }) => !said.includes(name) && (name !== 'person_setting' || form.saysWho))
  return { place: asked(fields).filter(isUsual), signIn: asked(way.fields).filter(isUsual), secret: form.behind?.signsIn ? [] : way.secret, more: asked([...fields, ...way.fields]).filter((field) => !isUsual(field)) }
}

export const NO_FIELDS: ReturnType<typeof fieldsOf> = { place: [], signIn: [], secret: [], more: [] }

export function formOf({ name, about, system, settings, relay, rows }: Pick<DataConnection, 'name' | 'about' | 'system' | 'settings' | 'relay'> & Partial<Pick<DataConnection, 'rows'>>): PlaceForm {
  const { sign_in: way, tls, ...values } = settings ?? {}
  // one that the relay does not offer any more has to be another one
  const behind = relay && (relay.isGone ? NONE_CHOSEN : { systemId: relay.systemId, kind: relay.kind, signsIn: relay.signsIn })
  return {
    // the names may be others now, when the relay's file changed
    behind, certificateName: relay && !relay.isChanged && values.host !== undefined ? String(values.host) : '',
    name, about, system, ways: way === undefined ? {} : { [system]: way as DataWay }, values: Object.fromEntries(Object.entries(values).map(([field, value]) => [field, String(value)])), secrets: {}, isPlain: tls === 'off',
    saysWho: rows?.by === 'database' || values.person_setting !== undefined,
  }
}

const filled = (values: Readonly<Record<string, string>>, fields: readonly DataFormField[]): Array<[string, string]> => fields.flatMap(({ name }) => ((values[name] ?? '').trim() === '' ? [] : [[name, values[name]!] as [string, string]]))
/** The settings as the platform takes them: none that is empty, and a port as a number when it is one. */
function settingsOf(form: PlaceForm): Record<string, string | number> {
  const { place, signIn, more } = fieldsOf(form)
  const settings: Record<string, string | number> = Object.fromEntries(filled(form.values, [...place, ...signIn, ...more]).map(([name, value]) => [name, name === 'port' ? Number(typedNumber(value)) : value.trim()]))
  if (form.behind) return form.behind.signsIn || form.certificateName === '' ? settings : { ...settings, host: form.certificateName }
  return form.isPlain ? { ...settings, tls: 'off' } : settings
}
const secretOf = (form: PlaceForm): Record<string, string> => Object.fromEntries(filled(form.secrets, fieldsOf(form).secret))

/** Where the secret goes: when one of these is another, the platform wants the secret again (`place.ts` there). */
const GOES_TO = ['host', 'port', 'tls', 'ca', 'token_url', 'sign_in_url'] as const
/** Behind a relay nobody typed the port, and the platform wrote both beside the rest. */
const isSaid = ({ behind, certificateName }: PlaceForm, name: string): boolean => behind !== null && (name === 'port' || (name === 'host' && (behind.signsIn || certificateName === '')))
/** Behind the same machine of the same relay as before, or behind none. */
const isSameWay = ({ behind }: PlaceForm, relay: DataConnection['relay']): boolean => (behind?.systemId ?? null) === (relay?.systemId ?? null) && !(behind && (behind.systemId === null || relay?.isChanged))
/** The secret that is there goes on being good: it goes to the same server in the same way. */
export function keepsSecret(form: PlaceForm, { settings, secretSetAt, relay }: Pick<DataConnection, 'settings' | 'secretSetAt' | 'relay'>): boolean {
  const next = settingsOf(form)
  return secretSetAt !== null && settings !== null && isSameWay(form, relay) && settings.sign_in === wayOf(form) && GOES_TO.every((name) => isSaid(form, name) || settings[name] === next[name])
}

export const nameWrongIn = ({ name }: PlaceForm): Record<string, string> => (name.trim() === '' ? { name: 'web.data.wrong.missing' } : {})
/** What is missing or cannot be right, by the name of the field: the key of its words. */
export function wrongIn(form: PlaceForm, before: DataConnection | null): Record<string, string> {
  const { place, signIn, secret, more } = fieldsOf(form)
  const wrong = nameWrongIn(form)
  if (form.behind?.systemId === null) wrong.relaySystemId = wrongKey('relaySystemId')
  for (const { name, isRequired } of [...place, ...signIn]) if (isRequired && (form.values[name] ?? '').trim() === '') wrong[name] = 'web.data.wrong.missing'
  const port = typedNumber(form.values.port ?? '')
  if ([...place, ...signIn].some(({ name }) => name === 'port') && port !== '' && !(/^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65_535)) wrong.port = wrongKey('port')
  for (const { name } of [...place, ...signIn, ...more]) if ((form.values[name] ?? '').length > DATA_LIMITS.settingChars) wrong[name] = wrongKey(name)
  const isKept = before !== null && keepsSecret(form, before) && Object.keys(secretOf(form)).length === 0
  for (const { name, isRequired } of secret) {
    if (!isKept && isRequired && (form.secrets[name] ?? '').trim() === '') wrong[name] = before === null || before.secretSetAt === null ? 'web.data.wrong.missing' : 'web.data.wrong.secretAgain'
    if ((form.secrets[name] ?? '').length > DATA_LIMITS.secretChars) wrong[name] = wrongKey(name)
  }
  return wrong
}

export const newBody = (form: PlaceForm): DataConnectionBody => ({ name: form.name.trim(), about: form.about.trim(), system: form.system, way: wayOf(form), settings: settingsOf(form), secret: secretOf(form), ...(form.behind && { relaySystemId: form.behind.systemId }) })
/** Only what is another than before. Null: nothing is. `isFixed`: this person cannot change where it is, so nothing of that is sent. */
export function changedBody(form: PlaceForm, before: DataConnection, isFixed = false): DataConnectionPatch | null {
  const [settings, secret, { sign_in: way, ...old }] = [settingsOf(form), secretOf(form), before.settings ?? {}]
  const names = new Set([...Object.keys(settings), ...Object.keys(old)])
  const isOtherName = form.behind !== null && !form.behind.signsIn && form.certificateName !== String(old.host ?? '')
  const isMoved = !isSameWay(form, before.relay) || way !== wayOf(form) || isOtherName || [...names].some((name) => !isSaid(form, name) && settings[name] !== old[name])
  const hasSecret = Object.keys(secret).length > 0
  const [name, about] = [form.name.trim(), form.about.trim()]
  const body: DataConnectionPatch = {
    expectedVersion: before.version,
    ...(name !== before.name && { name }), ...(about !== before.about && { about }),
    ...(!isFixed && (isMoved || hasSecret) && { place: { way: wayOf(form), settings, relaySystemId: form.behind?.systemId ?? null, ...(hasSecret && { secret }) } }),
  }
  return Object.keys(body).length === 1 ? null : body
}
