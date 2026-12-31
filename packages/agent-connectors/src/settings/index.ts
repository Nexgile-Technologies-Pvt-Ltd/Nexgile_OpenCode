/** What an administrator fills in for a system, such as the name of the site: whether it is right, and the addresses that it makes. */
import { withSettings } from '../calls/fill.ts'
import { referencesIn, USUAL_SETTING } from '../references.ts'
import { openedByFirst } from '../rights/index.ts'
import type { AppDescription } from '../schema/index.ts'
import { partsFor, type SecretPart } from '../secrets/index.ts'

export interface FieldProblem {
  field: string
  message: string
}

/** A host with its port and its path. It has no sign that would make another host of it, and no step upwards. */
const PLACE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\d{1,5})?(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9._~-]+)*$/
/** Nothing that stands in an address may lead to another host, whatever the pattern of the description says. A field that is the whole host says itself where it leads. */
function staysThere(field: string, value: string, texts: readonly string[]): boolean {
  const isPlace = texts.every((text) => text.split(`\${settings.${field}}`).every((_, index, parts) => index === 0 || (index === 1 && parts[0] === 'https://' && /^(?:\/|$)/.test(parts[1]!))))
  return isPlace ? PLACE.test(value) : !/[\s/?#@:\\]/.test(value)
}
const textsOf = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsOf) : [])

/** Whether a connection does without this setting: some stand only beside a key or a program, and somebody who signs in in another way has none. */
const isOptional = ({ optional = false }: { optional?: boolean }, name: string, { key, program }: AppDescription['sign_in'], way: SignInWay): boolean =>
  optional && !referencesIn(way === 'key' ? key?.as : way === 'program' ? program?.extra : null).some(([, field]) => field === name)

type OfServer = Pick<AppDescription, 'sign_in' | 'rights_page' | 'own_server'>
const isFilledIn = (value: string | undefined): boolean => value !== undefined && value !== ''

/** Whether these fields name a server of the company, in place of the system of the vendor. */
export const isOwnServer = ({ own_server: own }: Pick<AppDescription, 'own_server'>, fields: Readonly<Record<string, string>>): boolean =>
  own !== undefined && Object.hasOwn(fields, own.setting) && isFilledIn(fields[own.setting])

/**
 * The settings that are the whole host of an address, such as the server on which the company runs the system itself. Its certificate may be one that
 * only the company has signed.
 */
export const hostSettings = ({ addresses, own_server: own }: Pick<AppDescription, 'addresses' | 'own_server'>): string[] =>
  [...new Set([addresses, own?.addresses].flatMap(textsOf).flatMap((address) => /^https:\/\/\$\{settings\.(\w+)\}(?:\/|$)/.exec(address)?.[1] ?? []))]

/** The addresses that take a signature with words of its own, and no key. */
export const signsAt = ({ sign_in: { key } }: Pick<AppDescription, 'sign_in'>): string[] => (typeof key?.as === 'object' && 'signs' in key.as && key.as.signs ? key.as.signs.at : [])

/** The settings that nobody has filled in, and without which the interface at this address is not there (`own_tokens`). */
export const unsaidFor = ({ addresses }: Pick<AppDescription, 'addresses'>, name: string, fields: Readonly<Record<string, string>>): string[] =>
  [...new Set(referencesIn(addresses[name]).flatMap(([root, field]) => (root === 'settings' && !isFilledIn(fields[field!]) ? [field!] : [])))]
function withoutUnsaid<App extends Partial<Pick<AppDescription, 'addresses' | 'own_tokens'>> & Pick<AppDescription, 'sign_in'>>(app: App, fields: Readonly<Record<string, string>>): App {
  const { addresses = {}, own_tokens: own = {} } = app
  const unsaid = [...Object.keys(own), ...signsAt(app)].filter((name) => unsaidFor({ addresses }, name, fields).length > 0)
  return unsaid.length === 0 ? app : { ...app, addresses: Object.fromEntries(Object.entries(addresses).filter(([name]) => !unsaid.includes(name))) }
}

/**
 * The description as it holds for the server that these fields name: the addresses, the pages and the way to sign in of a server that the company runs
 * itself, or those of the vendor. The actions and starts are the same.
 */
export function forServer<App extends OfServer & Partial<Pick<AppDescription, 'addresses' | 'stores' | 'headers' | 'account' | 'own_tokens'>>>(app: App, fields: Readonly<Record<string, string>>): App {
  const { own_server: own, sign_in } = app
  if (!own || !isOwnServer(app, fields)) return withoutUnsaid(app, fields)
  const { key, consent, certificate, account, headers, stores = [], rights_page } = own
  const addresses = Object.fromEntries(Object.entries(own.addresses).filter(([, address]) => referencesIn(address).every(([root, field]) => root !== 'settings' || isFilledIn(fields[field!]))))
  return {
    ...app, addresses, rights_page, stores: stores.filter((one) => Object.hasOwn(addresses, one)),
    ...(headers && { headers: { ...app.headers, ...headers } }), ...(account && app.account && { account: { ...app.account, request: account } }),
    sign_in: { ...sign_in, ...(key && { key: { ...sign_in.key!, ...key } }), ...(consent && { consent: { ...sign_in.consent!, ...consent } }), ...(certificate && { certificate: { ...sign_in.certificate!, ...certificate } }) },
  }
}

/** What is wrong with these fields for this system, each with its name. */
export function fieldProblems({ name, settings = {}, addresses, sign_in, own_server: ownServer }: Pick<AppDescription, 'name' | 'settings' | 'addresses' | 'sign_in' | 'own_server'>, fields: Readonly<Record<string, string>>, way: SignInWay): FieldProblem[] {
  const texts = textsOf([addresses, sign_in.consent, sign_in.program, sign_in.certificate, sign_in.service_account, ownServer?.addresses, ownServer?.consent, ownServer?.certificate])
  const inAddress = new Set(referencesIn(texts).map(([, field]) => field))
  const problems: FieldProblem[] = Object.keys(fields).filter((field) => !Object.hasOwn(settings, field)).map((field) => ({ field, message: `${name} has no such field.${Object.keys(settings).length === 0 ? ' It needs none.' : ` There ${Object.keys(settings).length === 1 ? 'is' : 'are'} ${Object.keys(settings).map((one) => `"${one}"`).join(', ')}.`}` }))
  for (const [field, setting] of Object.entries(settings)) {
    const { title, example, pattern = USUAL_SETTING } = setting
    const value = Object.hasOwn(fields, field) ? fields[field]! : undefined
    if (value === undefined && isOptional(setting, field, sign_in, way)) continue
    if (value === undefined || value === '') problems.push({ field, message: `is missing: ${title.en}, such as "${example}".` })
    else if (!new RegExp(pattern).test(value) || (inAddress.has(field) && !staysThere(field, value, texts))) problems.push({ field, message: `is not in the form that ${name} needs: ${title.en}, such as "${example}".` })
  }
  return problems
}

/**
 * How a connection signs in: with a key, as a program with a secret or with a certificate, with the account to which an administrator of the area
 * agreed, with that of each person, with a service account that works in the name of the people on a list, or as the bot of a channel of the area. `none`:
 * the system knows no account.
 */
export type SignInWay = 'none' | 'key' | 'channel' | 'program' | 'certificate' | 'area' | 'person' | 'service_account'

/** The ways that a system has, the one for most areas first. */
export const waysOf = ({ sign_in: { none, key, channel, program, certificate, consent, service_account } }: Pick<AppDescription, 'sign_in'>): SignInWay[] => [
  ...(none ? (['none'] as const) : []), ...(consent ? (['area', 'person'] as const) : []), ...(program ? (['program'] as const) : []), ...(certificate ? (['certificate'] as const) : []), ...(channel ? (['channel'] as const) : []), ...(key ? (['key'] as const) : []), ...(service_account ? (['service_account'] as const) : []),
]

/** What somebody has to give as its secret. For the bot of a channel nothing, because the area has its key already, and nothing where nobody signs in. Else a key, a password, the secret of the program that is registered over there, or the key with which it signs. */
export function secretsOfWay({ sign_in: { key, program, certificate, consent } }: Pick<AppDescription, 'sign_in'>, way: SignInWay): SecretPart[] {
  if (way === 'channel' || way === 'none') return []
  if (way === 'key') return partsFor({ sign_in: key?.as === 'user' ? 'key_as_user' : key?.as })
  if (way === 'certificate' || way === 'service_account') return partsFor({ sign_in: { oauth: { signed: { certificate_as: way === 'certificate' ? certificate?.certificate_as : undefined } } } })
  const { client_in } = (way === 'program' ? program : consent) ?? {}
  return partsFor({ sign_in: way === 'program' ? { oauth: { client_in } } : { [way]: { client_in } } })
}

const MAILBOX = 'service-desk@example.com'
const YOUR_PROGRAM = 'the-id-of-your-program'

export interface ExampleSettings {
  app: string
  sign_in: 'none' | 'key' | 'channel' | Partial<Record<Exclude<SignInWay, 'none' | 'key' | 'channel' | 'service_account'>, { client_id: string; user?: string; acts_for?: string[] }>> | { service_account: { acts_for: string[] } }
  fields?: Record<string, string>
}

/** The ways in which a program signs in without a person: also the bot of a channel is one. Whose key somebody has pasted nobody knows. */
export const isProgram = (way: SignInWay): boolean => way === 'program' || way === 'certificate' || way === 'channel'

/** Whether the settings of this way can name mailboxes, and whether nothing that needs one works without them. */
export const mailboxesOf = ({ acts_for }: Pick<AppDescription, 'acts_for'>, way: SignInWay): 'needed' | 'beside_own' | null => (acts_for === undefined || way === 'none' || way === 'key' || way === 'channel' || way === 'service_account' ? null : isProgram(way) ? 'needed' : 'beside_own')

/** It signs in as an app that is installed over there. The system has made its key, and there is no certificate that somebody has to make. */
export const isInstalled = ({ sign_in: { certificate } }: Pick<AppDescription, 'sign_in'>, way: SignInWay): boolean => way === 'certificate' && certificate?.as === 'bearer'
/** The system makes the key of this program and shows it once. So there is no certificate that anybody could give to it, and no password on the key. */
export const isKeyMadeThere = (app: Pick<AppDescription, 'sign_in'>, way: SignInWay): boolean => isInstalled(app, way) || (way === 'certificate' && app.sign_in.certificate?.makes_key !== undefined)

/** Settings in the right form, to be filled in: each field that has to be there, with its example. Without a way, the one that needs the least before a first try. */
export function exampleSettings({ id, sign_in, settings = {}, acts_for }: Pick<AppDescription, 'id' | 'sign_in' | 'settings' | 'acts_for'>, way: SignInWay = sign_in.none ? 'none' : sign_in.key ? 'key' : sign_in.program ? 'program' : sign_in.certificate ? 'certificate' : 'person'): ExampleSettings {
  const fields = Object.entries(settings).flatMap(([field, setting]) => (isOptional(setting, field, sign_in, way) ? [] : [[field, setting.example] as const]))
  return { app: id, sign_in: way === 'none' || way === 'key' || way === 'channel' ? way : way === 'service_account' ? { service_account: { acts_for: [MAILBOX] } } : { [way]: { client_id: YOUR_PROGRAM, ...(way === 'certificate' && sign_in.certificate?.account && { user: sign_in.certificate.account.example }), ...(mailboxesOf({ acts_for }, way) === 'needed' && { acts_for: [MAILBOX] }) } }, ...(fields.length > 0 && { fields: Object.fromEntries(fields) }) }
}

/**
 * The page of the system on which somebody makes a key, or registers a program and gives it its rights. At some systems it is one of the
 * company's own (`isExample`): before anybody has said the name of the site, its address can only be shown with an example.
 */
export function setUpPage(app: Pick<AppDescription, 'settings'> & OfServer, way: SignInWay, own: Readonly<Record<string, string>> = {}): PageThere {
  const { sign_in, rights_page } = forServer(app, own)
  return pageThere(app, (way === 'key' ? sign_in.key?.from : way === 'service_account' ? sign_in.service_account?.page : way === 'certificate' ? sign_in.certificate?.page : null) ?? rights_page, own)
}
export interface PageThere {
  address: string
  isExample: boolean
}

/** A page that the description names, as somebody opens it. `own`: what somebody has said already of the fields that stand in its address. */
export function pageThere({ settings = {} }: Pick<AppDescription, 'settings'>, page: string, own: Readonly<Record<string, string>> = {}): PageThere {
  const examples = Object.fromEntries(Object.entries(settings).map(([field, { example }]) => [field, example]))
  const isKnown = referencesIn(page).every(([, field]) => (own[field] ?? '') !== '')
  return { address: withSettings(page, isKnown ? own : examples).replaceAll('{client}', ''), isExample: !isKnown }
}

/**
 * The page on which the user as whom a program works agrees to that, with everything that stands in its address. Null: this system asks no user.
 * `isExample`: a field of its address is empty or not right yet, or nobody has said which program it is.
 */
export function agreePage(app: Pick<AppDescription, 'name' | 'sign_in' | 'settings' | 'addresses'>, { own = {}, client = '', callback, madeUp }: { own?: Readonly<Record<string, string>> | undefined; client?: string | undefined; callback: string; /** Where a made-up copy answers in place of the system. */ madeUp?: string | undefined }): PageThere | null {
  const page = app.sign_in.certificate?.agree
  if (page === undefined) return null
  const wrong = new Set(fieldProblems(app, own, 'certificate').map(({ field }) => field))
  const isKnown = client !== '' && referencesIn(page).every(([, field]) => !wrong.has(field!))
  const { address } = pageThere(app, page.replace('{client}', encodeURIComponent(isKnown ? client : YOUR_PROGRAM)).replace('{callback}', encodeURIComponent(callback)), isKnown ? own : {})
  return { address: isKnown && madeUp ? `${madeUp.replace(/\/+$/, '')}/${address.replace('https://', '')}` : address, isExample: !isKnown }
}
/** The same as somebody writes it into the settings file of the Runtime, below `connections` of the area. The secret lies outside, and the file names the place. */
export function settingsText(app: Pick<AppDescription, 'id' | 'sign_in' | 'settings' | 'acts_for' | 'rights' | 'actions'>, { name, way }: { name: string; way: SignInWay }): string {
  const { sign_in, fields = {} } = exampleSettings(app, way)
  const lines = Object.entries(fields).map(([field, value]) => `      ${field}: ${JSON.stringify(value)}`)
  return [
    `${name}:`,
    '  kind: app',
    '  settings:',
    `    app: ${app.id}`,
    `    sign_in: ${typeof sign_in === 'string' ? sign_in : `{ ${way}: { ${Object.entries((sign_in as Record<string, object>)[way]!).map(([field, value]) => `${field}: ${Array.isArray(value) ? `[${value.join(', ')}]` : /^\d+$/.test(String(value)) ? `"${value}"` : value}`).join(', ')} } }`}`,
    ...(lines.length > 0 ? ['    fields:', ...lines] : []),
    // the smallest key opens only these
    ...(way === 'key' && app.sign_in.key?.first ? [`    actions: [${openedByFirst(app)!.join(', ')}]`] : []),
    ...(secretsOfWay(app, way).length === 0 ? [] : [`  secret: { env: ${name.toUpperCase().replaceAll('-', '_')}_${way === 'key' || way === 'service_account' || way === 'certificate' ? 'KEY' : 'SECRET'} }`]),
  ].join('\n')
}
