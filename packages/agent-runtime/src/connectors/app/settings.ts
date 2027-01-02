/**
 * The settings of a connection of the kind `app`: which system of the catalogue it is, how the area signs in, and what of the system the area
 * allows. The addresses and the way to sign in come from the description of the system, so nobody writes them down here.
 *
 *     app: todoist
 *     sign_in: key                       # or channel, { program: { client_id } }, { certificate: { client_id, user } }, { area: { client_id } }, { person: { client_id } } or { service_account: { acts_for } }
 *     actions: [find-tasks, make-task]   # nothing else is possible, and no right for anything else is asked for
 *     starts: [task-finished]            # the same for what may start work. Without it, nothing does beside a list of actions
 *     # { program: { client_id, acts_for: [invoices@example.com] } } where the system has mailboxes: a program needs their names, and an account can have them beside its own
 *     asks_nobody: [write-post]          # the catalogue wants a person to say yes to it first, and this area does not
 *     only: { make-task: { project: [6XGgm6PHrGgMpCFX] }, task-finished: { project: [6XGgm6PHrGgMpCFX] } }
 */
import { z } from 'zod'
import { APPS } from '@nexgile/agent-connectors/all'
import { fieldProblems, forServer, hostSettings, isProgram, mailboxesOf, type SignInWay, unsaidFor } from '@nexgile/agent-connectors/settings'
import { type Chosen, missingRights, openIn, rightsIn, rightsNeeded, rightsOutOf, type SignedInAs } from '@nexgile/agent-connectors/rights'
import { addressesOf, filledLine, withSettings } from '@nexgile/agent-connectors/calls'
import { type ActionDescription, type AppDescription, rightsOf, stepsOf, type Words } from '@nexgile/agent-connectors/schema'
import { durationMs } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../contracts/index.ts'
import type { HttpSettings } from '../http/settings.ts'
import type { WaySettings } from '../http/way.ts'
import { type InOwnHeader, type KeyInAddress, type KeyInHeader, type OfInstalledApp, type OfProgram, type OfStatement, USUAL_TOKEN_SECONDS } from '../http/sign-ins/settings.ts'
import { addressSchema, type AppConsentSignIn, AuthoritySchema, type Elsewhere, encryptionProblem, KEPT_FOR_OTHERS, KeptForOthersSchema, line, NumberHeaderSchema, PerDaySchema, problemIn, TlsSchema } from '../settings.ts'

/** The catalogue: the descriptions by the id of the system. */
export type Apps = Readonly<Record<string, AppDescription>>

/** The key of a service account can reach everybody in the company, so only who stands here can be meant. The same holds for a program that may read every mailbox. */
const PeopleSchema = z
  .array(z.string().max(320).regex(/^[^\s@,]+@[^\s@,]+$/, 'Write the address of a person or a mailbox, such as "service-desk@example.com".'))
  .min(1, 'Name at least one person or mailbox.')
  .max(1_000)
  .describe('The addresses of the people and mailboxes in whose name it may work, and nobody else. The first one is meant when a call names none.')
const client = z.strictObject({
  client_id: line.describe('The id of the program that you have registered over there.'),
  acts_for: PeopleSchema.describe('Only where a system has mailboxes: the addresses of those in which it may work. An account of a person or of the area works in its own one too. A program has none, so without this it works in no mailbox, and the first one is meant when a call names none.').optional(),
})
/** `user`: only where the program works as an account that an administrator has allowed over there. */
const certified = client.extend({ user: line.describe('The account over there that the program works as.').optional() })
const list = z.array(line).min(1).max(1_000)

const OwnSchema = z.strictObject({
  app: line.describe('The system, by its id in the catalogue: "todoist".'),
  sign_in: z.union([z.enum(['key', 'channel', 'none']), z.strictObject({ program: client }), z.strictObject({ certificate: certified }), z.strictObject({ area: client }), z.strictObject({ person: client }), z.strictObject({ service_account: z.strictObject({ acts_for: PeopleSchema }) })], {
    error: 'Say how the Runtime signs in: key, none where the system knows no account, channel as the bot that answers people there, { program: { client_id: ... } } with a secret, { certificate: { client_id: ... } } with a key whose certificate the system knows, { area: { client_id: ... } } when an administrator agrees once for the whole area, { person: { client_id: ... } } when each person uses their own account, or { service_account: { acts_for: [...] } } with the people in whose name it may work.',
  }),
  fields: z.record(z.string(), line).describe('What this system needs to know beside the sign-in, such as the name of the site.').optional(),
  actions: z.array(line).max(1_000).describe('The only actions that this area allows. Without it, all of the catalogue but those that have to be named (`when_named`).').optional(),
  starts: z.array(line).max(1_000).describe('The only events and changes that may start work in this area. Without it, none when "actions" is there, and else all of the catalogue.').optional(),
  asks_nobody: z.array(line).min(1).max(1_000).describe('Actions that go out without the yes of a person, although the catalogue asks for one first, because everybody can see them, they go to many, or nothing brings back what they delete. A package can still ask.').optional(),
  only: z.record(z.string(), z.record(z.string(), list)).describe('For an action: which values a field may have, such as the addresses that a mail may go to. For a start: only these begin work, such as the tasks of one project.').optional(),
  at_once: z.int().min(1).max(200).describe('Calls at the same time. The others wait.').optional(),
  per_second: z.int().min(1).max(1_000).describe('Calls that begin within one second.').optional(),
  per_day: PerDaySchema.describe('Calls of the Runtime in a day at most, on the clock of the area. What comes after that waits for the next day.').optional(),
  kept_for_others: KeptForOthersSchema.describe('Of a hundred calls that the system has for the whole company in a day, so many stay for the other programs. Only where the system says how many are used. Without it, 10.').optional(),
  number_header: NumberHeaderSchema.optional(),
  made_up: addressSchema('http://127.0.0.1:4154').describe('Only for tests: where a made-up copy answers. The host of the system is the first part of the path there.').optional(),
  tls: TlsSchema.optional(),
  ca: AuthoritySchema.optional(),
})
export type AppSettings = z.infer<typeof OwnSchema>

const own = <T>(all: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(all, id) ? all[id] : undefined)
const named = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ')

/** The settings as they are written, held against the catalogue. */
export const appSettingsSchema = (apps: Apps = APPS) =>
  OwnSchema.superRefine(({ app: id, sign_in, fields = {}, actions = [], starts = [], asks_nobody = [], only = {}, kept_for_others, made_up, tls, ca }, ctx) => {
    const say = (path: PropertyKey[], message: string) => ctx.addIssue({ code: 'custom', path, message })
    const app = own(apps, id)
    if (!app) return say(['app'], `The catalogue here has no system "${id}". There is ${named(Object.keys(apps))}.`)
    const ways = [...(app.sign_in.none ? ['none'] : []), ...(app.sign_in.key ? ['key'] : []), ...(app.sign_in.channel ? ['channel'] : []), ...(app.sign_in.program ? ['{ program: { client_id: ... } }'] : []), ...(app.sign_in.certificate ? [`{ certificate: { client_id: ...${app.sign_in.certificate.account ? ', user: ...' : ''} } }`] : []), ...(app.sign_in.consent ? ['{ area: { client_id: ... } }', '{ person: { client_id: ... } }'] : []), ...(app.sign_in.service_account ? ['{ service_account: { acts_for: [...] } }'] : [])]
    if (waysOf(app, sign_in) === undefined) say(['sign_in'], `${app.name} does not sign in like this. It takes ${ways.join(' or ')}.`)
    else if (typeof sign_in === 'object' && 'certificate' in sign_in) {
      const { account } = app.sign_in.certificate!
      if (account && sign_in.certificate.user === undefined) say(['sign_in', 'certificate', 'user'], `is missing: ${account.title.en}, such as "${account.example}".`)
      if (account?.pattern !== undefined && sign_in.certificate.user !== undefined && !new RegExp(account.pattern).test(sign_in.certificate.user)) say(['sign_in', 'certificate', 'user'], `is not in the form that ${app.name} needs: ${account.title.en}, such as "${account.example}".`)
      if (!account && sign_in.certificate.user !== undefined) say(['sign_in', 'certificate', 'user'], `The program works as itself at ${app.name}, so there is no user to name.`)
    }
    const [way, given] = (typeof sign_in === 'object' ? Object.entries(sign_in)[0]! : [sign_in, {}]) as [SignInWay, { acts_for?: string[] }]
    if (way !== 'service_account' && given.acts_for !== undefined && mailboxesOf(app, way) === null) say(['sign_in', way, 'acts_for'], `${app.name} has no mailboxes that somebody could name here.`)
    for (const { field, message } of fieldProblems(app, fields, way)) say(['fields', field], message)
    for (const [index, action] of actions.entries()) if (!own(app.actions, action)) say(['actions', index], own(app.not_here ?? {}, action) ? `${app.name} does not offer "${action}" to a program. ${own(app.not_here!, action)!.en}` : `${app.name} has no action "${action}". There is ${named(Object.keys(app.actions))}.`)
    for (const [index, start] of starts.entries()) if (!own(app.starts ?? {}, start)) say(['starts', index], app.starts ? `${app.name} has no start "${start}". There is ${named(Object.keys(app.starts))}.` : `Nothing of ${app.name} can start work.`)
    // whoever names an action at another interface of the vendor has to say where that is
    const elsewhere = new Map([...actions.map((id) => [id, own(app.actions, id)] as const), ...starts.map((id) => [id, own(app.starts ?? {}, id)] as const)].flatMap(([id, one]) =>
      (one ? [one.right, ...Object.values(one.right_with ?? {})] : []).flatMap((right) => rightsOf({ right })).flatMap((right) => (ownTokenFor(app, right) ? unsaidFor(app, ownTokenFor(app, right)![0], fields) : [])).map((field) => [field, id] as const)))
    for (const [field, id] of elsewhere) say(['fields', field], `is missing: ${app.settings![field]!.title.en}, such as "${app.settings![field]!.example}". "${id}" needs it.`)
    for (const [index, action] of asks_nobody.entries()) if (own(app.actions, action)?.asks_first?.some(({ because }) => because === 'for_good')) say(['asks_nobody', index], `Nobody can ever bring back what "${action}" does, so a second person always decides.`)
    for (const [index, action] of asks_nobody.entries()) if (!own(app.actions, action)?.asks_first) say(['asks_nobody', index], own(app.actions, action) ? `Nobody is asked before "${action}" anyway, unless a package says so.` : `${app.name} has no action "${action}".`)
    for (const [action, bounds] of Object.entries(only)) {
      // no start has the id of an action
      const possible = own(app.actions, action) ? (own(app.actions, action)!.bounds ?? {}) : own(app.starts ?? {}, action) ? (own(app.starts!, action)!.only ?? {}) : null
      if (possible === null) say(['only', action], `${app.name} has no action and no start "${action}".`)
      else for (const field of Object.keys(bounds)) if (!Object.hasOwn(possible, field)) say(['only', action, field], `Nobody can hold "${field}" of "${action}" to a list.${Object.keys(possible).length > 0 ? ` That is possible for ${named(Object.keys(possible))}.` : ''}`)
    }
    if (kept_for_others !== undefined && !app.pace?.says_day) say(['kept_for_others'], `${app.name} does not say how many calls of a day are used, so nobody knows when only these are left. Use "per_day".`)
    const problem = made_up === undefined ? null : encryptionProblem(made_up, tls)
    if (problem !== null) say(['made_up'], problem)
    if (ca !== undefined) {
      const hosts = hostSettings(app)
      if (hosts.length === 0) say(['ca'], `${app.name} runs at its maker and not on a server of the company, so there is no certificate of the company to name here.`)
      else if (hosts.every((field) => (fields[field] ?? '') === '')) say(['ca'], `is for a server of the company, and "fields.${hosts[0]}" names none.`)
    }
  })

/** The actions for which the area wants nobody asked, whatever the catalogue says. A list that nobody can read lets nothing through. */
export const asksNobodyIn = ({ asks_nobody }: { asks_nobody?: unknown }, { action }: JsonObject): boolean => Array.isArray(asks_nobody) && asks_nobody.includes(action)

const waysOf = (app: AppDescription, signIn: AppSettings['sign_in']) => (signIn === 'none' ? app.sign_in.none : signIn === 'key' ? app.sign_in.key : signIn === 'channel' ? app.sign_in.channel : 'program' in signIn ? app.sign_in.program : 'certificate' in signIn ? app.sign_in.certificate : 'service_account' in signIn ? app.sign_in.service_account : app.sign_in.consent)

/** A connection with everything that the description says: the settings of the way over HTTP, and what the area allows. */
export interface OpenApp extends Pick<HttpSettings, 'url' | 'ca' | 'at_once' | 'per_second' | 'per_day' | 'number_header'>, Pick<WaySettings, 'kept_for_others' | 'says_day'> {
  sign_in: HttpSettings['sign_in'] | { person: AppConsentSignIn } | { area: AppConsentSignIn } | { oauth: OfInstalledApp } | { oauth: OfStatement } | { oauth: InOwnHeader | OfProgram } | KeyInHeader | KeyInAddress
  app: AppDescription
  /** By their names in the description. */
  addresses: Readonly<Record<string, string>>
  /** The host behind each of these addresses, for a link that the system gives. `real`: as the system writes it. */
  hosts: Readonly<Record<string, { url: string; real: string }>>
  fields: Readonly<Record<string, string>>
  /** The actions and starts that the area allows. */
  allowed: Chosen
  way: SignInWay
  /**
   * In whose names it may work. With a service account, `sign_in` holds only for a call that says for whom, and what it wants to do (`inNameOf`). A
   * program has no mailbox of its own, and an account of a person or of the area has one beside these.
   */
  acts_for?: readonly string[]
  only: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>
  /** The hosts that a field names, such as a server of the company. The authority in `ca` speaks for these alone. */
  trusted_at: readonly string[]
  /** Where a made-up copy answers in place of the system. */
  made_up?: string
  /** For each address that takes a token of its own: how the same account signs in there. Null: this way to sign in is refused there. */
  own_tokens?: Readonly<Record<string, OpenApp['sign_in'] | null>>
}

/** `https://slack.com/api` at a made-up copy: `http://127.0.0.1:4154/slack.com/api`. */
export const placed = (address: string, madeUp: string | undefined): string => (madeUp === undefined ? address : `${madeUp.replace(/\/+$/, '')}/${address.replace(/^https?:\/\//, '')}`)

function opened(apps: Apps, { app: id, sign_in, fields = {}, actions, starts, only = {}, at_once, per_second, per_day, kept_for_others, number_header, made_up, ca }: AppSettings): OpenApp {
  const there = forServer(apps[id]!, fields)
  // the page where rights are given is one of the company's own at some systems
  const app = { ...there, rights_page: withSettings(there.rights_page, fields) }
  const at = (address: string): string => placed(filledLine(address, { settings: fields }), made_up)
  const real = Object.entries(addressesOf(app.addresses, fields))
  const addresses = Object.fromEntries(real.map(([name, address]) => [name, placed(address, made_up)]))
  const hosts = Object.fromEntries(real.map(([name, address]) => [name, { real: new URL(address).origin, url: placed(new URL(address).origin, made_up) }]))
  const named = hostSettings({ addresses: there.addresses })
  const trusted_at = [...new Set(named.filter((field) => (fields[field] ?? '') !== '').map((field) => new URL(placed(`https://${fields[field]}`, made_up)).hostname))]
  // whoever lists what is allowed means everything else not to be, so no right is asked for a start that they do not name
  const allowed = openIn(app, { actions: actions === undefined ? null : new Set(actions), starts: starts !== undefined ? new Set(starts) : actions === undefined ? null : new Set<string>() })
  const pace = { at_once: at_once ?? app.pace?.at_once, per_second: per_second ?? app.pace?.per_second }
  const said = { ...(number_header !== undefined && { number_header }), ...(pace.at_once !== undefined && { at_once: pace.at_once }), ...(pace.per_second !== undefined && { per_second: pace.per_second }), ...(per_day !== undefined && { per_day }), ...(app.pace?.says_day && { says_day: app.pace.says_day, kept_for_others: kept_for_others ?? KEPT_FOR_OTHERS }) }
  const [way, given] = (typeof sign_in === 'object' ? Object.entries(sign_in)[0]! : [sign_in, {}]) as [SignInWay, { acts_for?: string[] }]
  const signIn = signInOf(app, sign_in, allowed, at, fields)
  const own_tokens = Object.fromEntries(Object.entries(app.own_tokens ?? {}).filter(([name]) => Object.hasOwn(app.addresses, name)).map(([name, { scope, not_with = [] }]) => [name, (not_with as readonly string[]).includes(way) ? null : signedInFor(signIn, filledLine(scope, { settings: fields }))]))
  return { app, url: addresses.api!, addresses, hosts, fields, allowed, only, way, trusted_at, ...(ca !== undefined && { ca }), ...said, ...(given.acts_for && { acts_for: given.acts_for }), ...(made_up !== undefined && { made_up }), sign_in: signIn, ...(app.own_tokens && { own_tokens }) }
}

/** The same account with a token for another interface of the vendor. A key or a bot has no such one. */
function signedInFor(signIn: OpenApp['sign_in'], scope: string): OpenApp['sign_in'] | null {
  if (typeof signIn !== 'object') return null
  if ('person' in signIn) return { person: { ...(signIn.person as AppConsentSignIn), forScope: scope } }
  if ('area' in signIn) return { area: { ...signIn.area, forScope: scope } }
  return 'oauth' in signIn ? ({ oauth: { ...signIn.oauth, scope } } as OpenApp['sign_in']) : null
}

/** What its rights depend on. */
export const signedInAs = ({ way, acts_for }: Pick<OpenApp, 'way' | 'acts_for'>): SignedInAs => ({ isProgram: isProgram(way), hasMailboxes: way !== 'service_account' && acts_for !== undefined })

function signInOf(app: AppDescription, signIn: AppSettings['sign_in'], allowed: Chosen, at: (address: string) => string, fields: Readonly<Record<string, string>>): OpenApp['sign_in'] {
  if (signIn === 'none') return 'none'
  if (typeof signIn === 'string') {
    const { as } = app.sign_in.key!
    if (as === 'user') return 'key_as_user'
    if (typeof as !== 'object') return as
    if ('basic' in as) return { basic: { user: filledLine(as.basic, { settings: fields }) } }
    if ('path' in as) return as
    if (as.with === undefined && as.in_address === undefined && as.signs === undefined && as.asks_itself === undefined) return { header: as.header }
    const [before, after] = (as.with ?? '${key}').split('${key}').map((part) => filledLine(part, { settings: fields })) as [string, string]
    // one that stands on a setting which nobody has filled in is not there
    const below = (names: readonly string[]): string[] => names.flatMap((one) => (Object.hasOwn(app.addresses, one) ? [at(app.addresses[one]!).replace(/\/+$/, '')] : []))
    return { header: as.header, around: [before, after], ...(as.in_address && { in_address: { name: as.in_address.name, below: below(as.in_address.at) } }), ...(as.signs && { signs: { below: below(as.signs.at) } }), ...(as.asks_itself !== undefined && { asks_itself: { at: `${below(['api'])[0]}${as.asks_itself}` } }) }
  }
  if ('program' in signIn) {
    const { token_url, client_in, scope: given, asks_rights, audience, in_header, extra = {} } = app.sign_in.program!
    const scope = [...new Set([...(given === undefined ? [] : [filledLine(given, { settings: fields })]), ...(asks_rights ? rightsNeeded(app, allowed, { isProgram: true, hasMailboxes: signIn.program.acts_for !== undefined }) : [])])].join(' ')
    const asksBeside = Object.fromEntries(Object.entries(extra).map(([name, value]) => [name, filledLine(value, { settings: fields })]))
    return { oauth: { token_url: at(token_url), client_id: signIn.program.client_id, ...(client_in && { client_in }), ...(scope !== '' && { scope }), ...(audience !== undefined && { audience }), ...(in_header !== undefined && { in_header }), ...(Object.keys(extra).length > 0 && { asksBeside }) } }
  }
  if ('certificate' in signIn) {
    const { token_url, as, algorithm, certificate_as, audience = token_url, seconds, scope, scope_in, answer, statement } = app.sign_in.certificate!
    const { client_id, user } = signIn.certificate
    // the address says for whom the app wants to work, and the statement only who it is
    if (as === 'bearer') return { oauth: { token_url: at(token_url.replace('${account}', encodeURIComponent(user!))), client_id, signed: { as, algorithm, ...(seconds && { seconds }), answer: answer! } } }
    if (as === 'saml') {
      const { issuer, says, beside = {} } = statement!
      const filled = (words: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(words).map(([name, one]) => [name, one === '${client}' ? client_id : filledLine(one, { settings: fields })]))
      return { oauth: { token_url: at(token_url), client_id, signed: { as, issuer, subject: user!, audience, seconds: seconds ?? USUAL_TOKEN_SECONDS, says: filled(says), beside: filled(beside), ...(certificate_as && { certificate_as }) } } }
    }
    // the system reads its own address in the token, also when a made-up copy of it answers
    const says: Record<string, string> = scope === undefined ? {} : { scope: filledLine(scope, { settings: fields }) }
    const signed = { as, algorithm, audience: filledLine(audience, { settings: fields }), ...(certificate_as && { certificate_as }), ...(seconds && { seconds }), ...(user !== undefined && { subject: user }), ...(scope_in === 'token' && { claims: says }) }
    return { oauth: { token_url: at(token_url), client_id, ...(scope_in !== 'token' && says), signed } }
  }
  // the file with the key says which account it is
  if ('service_account' in signIn) return { oauth: { token_url: at(app.sign_in.service_account!.token_url), client_id: NO_OWNER, signed: { as: 'grant', algorithm: 'RS256' } } }
  const { authorize_url, token_url, client_in, between_rights = ' ', always = [], extra, scope: given, told_in, asks_in, asks_rights, optional_as: optionalAs, pkce, answer_at, renews_itself: own } = app.sign_in.consent!
  const { client_id, acts_for } = 'area' in signIn ? signIn.area : signIn.person
  const needed = asks_rights === false ? [] : rightsNeeded(app, allowed, { hasMailboxes: acts_for !== undefined })
  const elsewhere = elsewhereOf(app, needed, fields)
  const optional = optionalAs === undefined ? [] : needed.filter((right) => app.rights[right]?.larger_plan !== undefined)
  const scope = given === undefined ? [...new Set([...always, ...needed.filter((right) => !isElsewhere(app, right))])].join(between_rights) : filledLine(given, { settings: fields })
  const consent = { authorize_url: at(authorize_url), token_url: at(token_url), client_id, ...(client_in && { client_in }), ...(scope !== '' && { scope }), ...(extra && { extra }), ...(optional.length > 0 && { optional: { as: optionalAs!, rights: optional } }), ...(elsewhere && { elsewhere }), ...(told_in === 'nowhere' && { saysNoRights: true as const, ...(rightsLackingIn({ app, allowed, way: 'area' in signIn ? 'area' : 'person', acts_for }, scope) !== null && { asksOtherwise: true as const }) }), ...(told_in === 'permissions' && { rightsIn: told_in }), ...(asks_in === 'json' && { asksInJson: true as const }), ...(pkce === false && { knowsNoPkce: true as const }), ...(answer_at && { answerAt: stepsOf(answer_at) }), ...(own && { renewsItself: { change: { ...own.change, url: at(own.change.url) }, renew: { ...own.renew, url: at(own.renew.url) }, afterMs: durationMs(own.after)! } }) }
  return 'area' in signIn ? { area: consent } : { person: consent }
}

type WithOwnTokens = Pick<AppDescription, 'addresses' | 'own_tokens'>
const ownTokenFor = ({ own_tokens: own = {} }: WithOwnTokens, right: string) => Object.entries(own).find(([, { rights_begin: begin }]) => right.startsWith(begin)) ?? null
const isElsewhere = (app: WithOwnTokens, right: string): boolean => ownTokenFor(app, right) !== null
/** The rights at other interfaces of the vendor, each with the words for the page on which somebody agrees. */
function elsewhereOf(app: WithOwnTokens, needed: readonly string[], fields: Readonly<Record<string, string>>): Elsewhere | null {
  if (!app.own_tokens) return null
  const asked = needed.flatMap((right): Array<[string, string]> => {
    const [name, own] = ownTokenFor(app, right) ?? []
    return own && Object.hasOwn(app.addresses, name!) ? [[right, filledLine(own.asked_as, { settings: fields }) + right.slice(own.rights_begin.length)]] : []
  })
  return { begins: Object.values(app.own_tokens).map(({ rights_begin: begin }) => begin), asked: Object.fromEntries(asked) }
}

/** What stands in a grant when a key came without the name of its account. No service has one like this. */
const NO_OWNER = 'the-key-names-no-account'

/** The settings of a service account for work in the name of one person, with no more rights than these. */
export function inNameOf(open: OpenApp, person: string, rights: readonly string[]): OpenApp {
  const { app, allowed, sign_in } = open
  const { oauth } = sign_in as { oauth: OAuthSettings }
  // Google reads the rights in what is signed, and nowhere else: https://developers.google.com/identity/protocols/oauth2/service-account#authorizingrequests
  const claims = { scope: rightsOutOf(app, rights, rightsNeeded(app, allowed)).join(' ') }
  return { ...open, sign_in: { oauth: { ...oauth, signed: { ...oauth.signed!, subject: person, claims } } } }
}
type OAuthSettings = Extract<HttpSettings['sign_in'], { oauth: unknown }>['oauth']

/** For the way over HTTP: what the settings say, together with what the description says. */
export const openAppSchema = (apps: Apps = APPS): z.ZodType<OpenApp> => appSettingsSchema(apps).transform((settings) => opened(apps, settings))

/** The connection as the calls see it, or null when the settings are not right. */
export function openApp(settings: unknown, apps: Apps = APPS): OpenApp | null {
  const result = openAppSchema(apps).safeParse(settings)
  return result.success ? result.data : null
}

/** What these actions and starts need beside what this access may do, or null: nothing, or nobody says what it may do. `granted` is in the words of the service. */
export function rightsLackingIn({ app, allowed, way, acts_for }: Pick<OpenApp, 'app' | 'allowed' | 'way' | 'acts_for'>, granted: string | null, chosen: Chosen = allowed): Lacking | null {
  if (granted === null) return null
  const missing = missingRights(app, rightsNeeded(app, chosen, signedInAs({ way, acts_for })), rightsIn(granted))
  return missing.length === 0 ? null : { system: app.name, rights: missing.map((right) => ({ right, title: app.rights[right]?.title ?? { en: right, de: right } })), page: way === 'service_account' ? app.sign_in.service_account!.page : app.rights_page }
}

/** What helps where this interface does not take a program with a secret. */
export const otherWays = ({ own_tokens: own = {} }: Pick<AppDescription, 'own_tokens'>, at: string): string => `${own[at]?.not_with?.includes('certificate') ? '' : 'a certificate in place of the secret, or with '}the account of a person or of the area`

/** The allowed actions and starts at another interface of the vendor that does not take this way to sign in, such as a program with a secret at SharePoint. */
export function closedToSignIn({ app, allowed: { actions, starts }, own_tokens: tokens = {} }: Pick<OpenApp, 'app' | 'allowed' | 'own_tokens'>): { names: string[]; at: string } | null {
  const at = Object.keys(app.own_tokens ?? {}).find((name) => Object.hasOwn(tokens, name) && tokens[name] === null)
  if (at === undefined) return null
  const of = <One extends Pick<ActionDescription, 'right' | 'right_with'>>(all: Readonly<Record<string, One>> = {}, some: ReadonlySet<string> | null): string[] => Object.entries(all).filter(([id, { right, right_with: more = {} }]) =>
    (some === null || some.has(id)) && [right, ...Object.values(more)].some((one) => rightsOf({ right: one }).some((name) => ownTokenFor(app, name)?.[0] === at))).map(([id]) => id)
  const names = [...of(app.actions, actions), ...of(app.starts, starts)]
  return names.length === 0 ? null : { names, at }
}

/** Rights that an access does not have. */
export interface Lacking {
  /** The name of the system. */
  system: string
  rights: Array<{ /** As the system calls it. */ right: string; title: Words }>
  /** Where an administrator of that system gives them. */
  page: string
}

/** The request that an action begins with: its method, and its path at a made-up copy, such as `/api.todoist.com/api/v1/tasks/{task}`. Null: the description has none for it. */
export function requestLineOf(settings: unknown, { action: id, version }: { action?: unknown; version?: unknown }, apps: Apps = APPS): { method: string; path: string } | null {
  const open = openApp(settings, apps)
  const request = open && typeof id === 'string' && typeof version === 'string' ? actionIn(open.app, { action: id, version })?.request : undefined
  if (!open || !request) return null
  const { host, pathname } = new URL(addressesOf(open.app.addresses, open.fields)[request.at ?? 'api']!)
  return { method: request.method, path: `/${host}${pathname.replace(/\/$/, '')}${request.path}` }
}

/** The action in the version that a package was tested with. `settings`: what the links in its answer need of them. */
export function actionIn(app: AppDescription, { action, version }: { action: string; version: string }, settings: Readonly<Record<string, string>> = {}): ActionDescription | null {
  const all = Object.hasOwn(app.actions, action) ? [app.actions[action]!, ...(Object.hasOwn(app.older ?? {}, action) ? app.older![action]! : [])] : []
  const found = all.find((one) => one.version === version)
  if (!found) return null
  const { answer, look } = found
  return { ...found, ...(answer && { answer: withSettings(answer, settings) }), ...(look && { look: { ...look, answer: withSettings(look.answer, settings) } }) }
}

/** What a person has to repair in the settings, or null. */
export const appSettingsProblem = (settings: unknown, apps: Apps = APPS): string | null => problemIn(appSettingsSchema(apps), settings)
