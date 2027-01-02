/**
 * The form of a connection to a ready system. The Runtime says which settings the kind has. What this one system wants beside them, such as the name of the
 * site, how somebody signs in there, and what of it an area can allow, its description says (docs/agents/ready-connections.md).
 */
import { openedByFirst, openIn } from '@nexgile/agent-connectors/rights'
import type { AppDescription, Words as Said } from '@nexgile/agent-connectors/schema'
import { fieldProblems, hostSettings, isInstalled, isKeyMadeThere, mailboxesOf, secretsOfWay, type SignInWay, waysOf } from '@nexgile/agent-connectors/settings'
import { type Draft, emptyDraft, type Form, type FormField, linesOf, PEOPLE, type SecretPart } from '../http-services/form.ts'
import { type FormWords, INSTALLED, KEY_THERE, NO_WORDS, OF_APP, partWords } from '../http-services/words.ts'

/** Of the settings, what only the description has a name for. */
const OF_SYSTEM = 'fields'
/** The account over there as which a program with a certificate works. */
const USER = 'user'
/** What goes out without the yes of a person, although the catalogue wants one first. */
const ASKS_NOBODY = 'asks_nobody'
/** Who has signed the certificate of a server of the company. A system that only its maker runs has none. */
const AUTHORITY = 'ca'
/** Of the calls that the whole company has in a day, what stays for the others. Only a system that says how many are used can go by it. */
const KEPT = 'kept_for_others'

export function formOfApp(form: Form, app: AppDescription): Form {
  const own = Object.entries(app.settings ?? {}).map(([name, { optional = false }]) => ({ name, type: 'text' as const, isRequired: !optional, longest: 200 }))
  const ways: readonly string[] = waysOf(app)
  const fieldsOf = (way: string, fields: readonly FormField[]): FormField[] =>
    fields.flatMap((field) => {
      // where the program works as itself, there is no account to name
      if (field.name === USER && way === 'certificate') return app.sign_in.certificate?.account ? [{ ...field, isRequired: true }] : []
      // only where a system has mailboxes can the settings name some
      return field.name === PEOPLE && way !== 'service_account' && mailboxesOf(app, way as SignInWay) === null ? [] : [field]
    })
  return {
    ...form,
    fields: [...(own.length === 0 ? [] : [{ name: OF_SYSTEM, type: 'group' as const, isRequired: true, fields: own }]), ...form.fields.filter(({ name }) => !['actions', 'starts', ASKS_NOBODY, ...(app.pace?.says_day ? [] : [KEPT]), ...(hostSettings(app).length === 0 ? [AUTHORITY] : [])].includes(name))],
    signIn: ways.flatMap((way) => form.signIn.filter((one) => one.way === way).map((one) => ({ ...one, fields: fieldsOf(way, one.fields) }))),
    needsFor: (way) => (ways.includes(way) ? fieldProblems(app, {}, way as SignInWay).map(({ field }) => `${OF_SYSTEM}.${field}`) : []),
    // the key of a service account is a file that nobody locks with a password
    secretsOf: (way): SecretPart[] => (ways.includes(way) ? secretsOfWay(app, way as SignInWay).filter(({ name }) => name !== 'key_password' || !(way === 'service_account' || isKeyMadeThere(app, way as SignInWay))) : []),
  }
}

/** What a release does in a system that the area does not have yet, and whose account it wants. */
export interface Needed {
  access: string | null
  actions: readonly string[]
  starts: readonly string[]
}
export function neededIn(query: URLSearchParams): Needed | null {
  const listOf = (name: string): string[] => (query.get(name) ?? '').split(',').filter((id) => id !== '')
  const needed = { access: query.get('access'), actions: listOf('actions'), starts: listOf('starts') }
  return needed.actions.length + needed.starts.length > 0 ? needed : null
}
/** An agent with an account of its own begins with the one for the area, where an administrator agrees once. */
function wayFor({ signIn }: Form, usual: string, access: string | null): string {
  const ways = signIn.map(({ way }) => way)
  if (access === 'person') return ways.includes('person') ? 'person' : usual
  return access === 'itself' && usual === 'person' ? (ways.includes('area') ? 'area' : (ways.find((way) => way !== 'person') ?? usual)) : usual
}
/** Where a smaller key opens some of the actions, a connection begins with these. */
export function draftForApp(form: Form, app: AppDescription, needed: Needed | null = null): Draft {
  const draft: Draft = { ...emptyDraft(form), more: { app: app.id } }
  if (needed) {
    const known = (ids: readonly string[], all: object): Set<string> => new Set(ids.filter((id) => Object.hasOwn(all, id)))
    return withRules({ ...draft, way: wayFor(form, draft.way, needed.access) }, { actions: known(needed.actions, app.actions), starts: known(needed.starts, app.starts ?? {}) })
  }
  const first = openedByFirst(app)
  return first === null ? draft : withRules(draft, { actions: new Set(first), starts: new Set() })
}

/** Something that a system wants only so that it can tell by itself what is new. */
const isOnlyForEvents = ({ starts = {} }: AppDescription, setting: string): boolean => Object.values(starts).some(({ event }) => event !== undefined && JSON.stringify(event).includes(setting))
/** The first sentence is the name of the field, and what stands behind it explains it. */
function nameAndMore(text: string): { label: string; hint?: string } {
  const end = text.indexOf('. ')
  return end === -1 ? { label: text } : { label: text.slice(0, end), hint: /[.!?)]$/.test(text) ? text.slice(end + 2) : `${text.slice(end + 2)}.` }
}

export function wordsOfApp(app: AppDescription, language: 'en' | 'de'): FormWords {
  const { settings = {}, sign_in: { key, certificate, service_account } } = app
  const settingAt = (place: string): string | null => (place.startsWith(`${OF_SYSTEM}.`) ? place.slice(OF_SYSTEM.length + 1) : null)
  const say = (words: Said, example: string | null = null) => ({ label: null, hint: null, said: { label: words[language], example } })
  return {
    ...OF_APP,
    way: (way) => (isInstalled(app, way as SignInWay) ? INSTALLED : isKeyMadeThere(app, way as SignInWay) ? KEY_THERE : OF_APP.way(way)),
    more: (place) => (place === OF_SYSTEM ? 'connect.app.tells' : null),
    // what holds for the work of agents there is not hidden, such as the branches into which they may write
    stands(place, draft) {
      const setting = settingAt(place)
      return setting === null ? OF_APP.stands!(place, draft) : isOnlyForEvents(app, setting) ? 'more' : 'first'
    },
    field(place) {
      const own = settings[settingAt(place) ?? '']
      if (own) return { ...NO_WORDS, said: { ...nameAndMore(own.title[language]), example: own.example } }
      if (place === `certificate.${USER}` && certificate?.account) return say(certificate.account.title, certificate.account.example)
      return OF_APP.field(place)
    },
    part(part) {
      if (part.name === 'signing_key' && typeof key?.as === 'object' && 'signs' in key.as && key.as.signs) return say(key.as.signs.title)
      // the key of a service account is a file of the system, and no private key that somebody has made
      if (part.name === 'key' && part.isLong) return service_account && !certificate ? say(service_account.title) : partWords(part)
      return part.isLong || part.name === 'secret' || part.name === 'key_password' || !key ? partWords(part) : say(key.title)
    },
  }
}

/** Those whose rights over there hold for everybody, so only their list says for whom they work. */
const REACHES_ALL = ['service_account', 'program', 'certificate']
/** Whether a service account or a program would work for somebody, or in a mailbox, that is not on its list now. */
export function worksForMore(before: Draft, now: Draft): boolean {
  if (before.way !== now.way || !REACHES_ALL.includes(now.way)) return false
  const namesIn = ({ way, values }: Draft): string[] => linesOf(values[`${way}.${PEOPLE}`]).map((one) => one.toLowerCase())
  const were = namesIn(before)
  return namesIn(now).some((one) => !were.includes(one))
}

/** It leads to a made-up copy, and nobody has said so where tests are allowed. The Runtime saves no such one. */
export const isUnmarkedCopy = ({ values, test }: Draft): boolean => !test && (values.made_up ?? '').trim() !== ''

/** What the area allows. Null: everything that the catalogue has, but for what has to be named (`when_named`). */
export interface Rules {
  actions: ReadonlySet<string> | null
  starts: ReadonlySet<string> | null
}
const setOf = (value: unknown): ReadonlySet<string> | null => (Array.isArray(value) ? new Set(value.map(String)) : null)
/** Beside a list of actions, nothing may start work unless a list names it. */
export function rulesIn({ more = {} }: Draft): Rules {
  const [actions, starts] = [setOf(more.actions), setOf(more.starts)]
  return { actions, starts: starts ?? (actions === null ? null : new Set()) }
}
export function withRules(draft: Draft, rules: Rules): Draft {
  const { actions: _, starts: __, ...more } = draft.more ?? {}
  const lists = Object.fromEntries((['actions', 'starts'] as const).flatMap((kind) => (rules[kind] === null ? [] : [[kind, [...rules[kind]].sort()]])))
  // no start has the id of an action, and what nobody may do asks nobody anyway
  const free = [...asksNobodyIn(draft)].filter((id) => rules.actions === null || rules.actions.has(id))
  return heldTo(withNobodyAsked({ ...draft, more: { ...more, ...lists } }, free), (id) => [rules.actions, rules.starts].some((list) => list === null || list.has(id)))
}

/** The actions that these rules allow, in the order of the catalogue. */
export function allowedBy(app: Pick<AppDescription, 'actions'>, rules: Rules): string[] {
  const { actions } = openIn(app, rules)
  return Object.keys(app.actions).filter((id) => actions === null || actions.has(id))
}
/** What nobody allows without naming it, because it is more private than the rest. */
export const toBeNamed = ({ actions }: Pick<AppDescription, 'actions'>): string[] => Object.keys(actions).filter((id) => actions[id]!.when_named)

/** The allowed actions before which a person has to say yes, and which an administrator can let go without it. */
export const waitingIn = (app: Pick<AppDescription, 'actions'>, rules: Rules): string[] =>
  allowedBy(app, rules).filter((id) => { const { asks_first: asks = [] } = app.actions[id]!; return asks.length > 0 && asks.every(({ because }) => because !== 'for_good') })
export const asksNobodyIn = ({ more = {} }: Draft): ReadonlySet<string> => setOf(more[ASKS_NOBODY]) ?? new Set()
export function withNobodyAsked(draft: Draft, ids: Iterable<string>): Draft {
  const { [ASKS_NOBODY]: _, ...more } = draft.more ?? {}
  const all = [...ids].sort()
  return { ...draft, more: { ...more, ...(all.length > 0 && { [ASKS_NOBODY]: all }) } }
}
/** Whether something would go out without a person that waits for one now. */
export function asksFewer(before: Draft, now: Draft): boolean {
  const were = asksNobodyIn(before)
  return [...asksNobodyIn(now)].some((id) => !were.has(id))
}

type Only = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>
const onlyOf = ({ more }: Draft): Only => (more?.only ?? {}) as Only
/** What is not allowed any more needs no list. */
function heldTo(draft: Draft, isAllowed: (id: string) => boolean): Draft {
  const { only: _, ...more } = draft.more ?? {}
  const left = Object.entries(onlyOf(draft)).filter(([id, lists]) => isAllowed(id) && Object.keys(lists).length > 0)
  return { ...draft, more: { ...more, ...(left.length > 0 && { only: Object.fromEntries(left) }) } }
}

/** A field that an area can hold to a list, such as the domains to which a mail may go. */
export interface Bound {
  /** Of the action, or of the start. */
  id: string
  title: Said
  field: string
  /** Nothing goes there without a list. */
  isNeeded: boolean
  /** What lies in a value of the list may go too, such as a thread in its channel. */
  hasInside: boolean
  of: 'values' | 'mail_domains' | 'paths'
}
export function boundsOf(app: AppDescription, rules: Rules): Bound[] {
  const { actions, starts = {} } = app
  return [
    ...allowedBy(app, rules).flatMap((id) => {
      const { title, bounds = {} } = actions[id]!
      return Object.entries(bounds).map(([field, { needed = false, within, of }]) => ({ id, title, field, isNeeded: needed, hasInside: within !== undefined, of }))
    }),
    ...Object.entries(starts).flatMap(([id, { title, only = {} }]) => (rules.starts === null || rules.starts.has(id) ? Object.keys(only).map((field) => ({ id, title, field, isNeeded: false, hasInside: false, of: 'values' as const })) : [])),
  ]
}
/** From this many on, one list for all of them stands in the place of one for each: nobody writes the same repository into 45 boxes. */
const MANY = 4
/**
 * What names the same field in many actions of the catalogue, whether they are allowed now or not. The same name can mean something else in another
 * action, so the title has to be the same too. One that needs a list stands only with others that need one. A start is never among them.
 */
export function sharedBy({ actions }: AppDescription, { id, field, isNeeded, of }: Bound): string | null {
  const titleOf = (one: string): string | null => {
    const bound = actions[one]?.bounds?.[field]
    return bound?.of === of && (bound.needed ?? false) === isNeeded ? JSON.stringify((actions[one]!.input.properties?.[field] as { title?: unknown } | undefined)?.title ?? null) : null
  }
  const title = titleOf(id)
  return title !== null && Object.keys(actions).filter((one) => titleOf(one) === title).length >= MANY ? `${field}/${of}/${title}${isNeeded ? '/needed' : ''}` : null
}
export const isAlike = (draft: Draft, bounds: readonly Bound[]): boolean => new Set(bounds.map((bound) => JSON.stringify([...listOf(draft, bound)].sort()))).size <= 1
/** What stands in one of the lists or in more of them, for whoever makes one list of many. */
export const listOfAll = (draft: Draft, bounds: readonly Bound[]): string[] => [...new Set(bounds.flatMap((bound) => listOf(draft, bound)))]
export const withListFor = (draft: Draft, bounds: readonly Bound[], values: readonly string[]): Draft => bounds.reduce((all, bound) => withList(all, bound, values), draft)
/** An action that is allowed now too gets the list that all others have, so that it does not reach further than they do. */
export function heldAlike(app: AppDescription, before: Draft, now: Draft): Draft {
  const groups = Map.groupBy(boundsOf(app, rulesIn(before)), (bound) => sharedBy(app, bound))
  return boundsOf(app, rulesIn(now)).reduce((draft, bound) => {
    const others = groups.get(sharedBy(app, bound)) ?? []
    const isNew = !others.some(({ id }) => id === bound.id)
    return isNew && sharedBy(app, bound) !== null && others.length > 0 && isAlike(before, others) ? withList(draft, bound, listOf(before, others[0]!)) : draft
  }, now)
}
export const listOf = (draft: Draft, { id, field }: Pick<Bound, 'id' | 'field'>): readonly string[] => onlyOf(draft)[id]?.[field] ?? []
export function withList(draft: Draft, { id, field }: Pick<Bound, 'id' | 'field'>, values: readonly string[]): Draft {
  const { [field]: _, ...others } = onlyOf(draft)[id] ?? {}
  const only = { ...onlyOf(draft), [id]: { ...others, ...(values.length > 0 && { [field]: values }) } }
  return heldTo({ ...draft, more: { ...draft.more, only } }, () => true)
}
