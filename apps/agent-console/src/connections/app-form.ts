/**
 * The form of a connection to a ready system. The Runtime says which settings the kind has. What this one system wants beside them, such as the name of the
 * site, how somebody signs in there, and what of it an area can allow, its description says (docs/agents/ready-connections.md).
 */
import type { AppDescription, Words as Said } from '@nexgile/agent-connectors/schema'
import { fieldProblems, isInstalled, isKeyMadeThere, mailboxesOf, secretsOfWay, type SignInWay, waysOf } from '@nexgile/agent-connectors/settings'
import { type Draft, emptyDraft, type Form, type FormField, linesOf, PEOPLE, type SecretPart } from '../http-services/form.ts'
import { type FormWords, INSTALLED, KEY_THERE, OF_APP, partWords } from '../http-services/words.ts'

/** Of the settings, what only the description has a name for. */
const OF_SYSTEM = 'fields'
/** The account over there as which a program with a certificate works. */
const USER = 'user'
/** What goes out without the yes of a person, although the catalogue wants one first. */
const ASKS_NOBODY = 'asks_nobody'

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
    fields: [...(own.length === 0 ? [] : [{ name: OF_SYSTEM, type: 'group' as const, isRequired: true, fields: own }]), ...form.fields.filter(({ name }) => !['actions', 'starts', ASKS_NOBODY].includes(name))],
    signIn: ways.flatMap((way) => form.signIn.filter((one) => one.way === way).map((one) => ({ ...one, fields: fieldsOf(way, one.fields) }))),
    needsFor: (way) => (ways.includes(way) ? fieldProblems(app, {}, way as SignInWay).map(({ field }) => `${OF_SYSTEM}.${field}`) : []),
    // the key of a service account is a file that nobody locks with a password
    secretsOf: (way): SecretPart[] => (ways.includes(way) ? secretsOfWay(app, way as SignInWay).filter(({ name }) => name !== 'key_password' || !(way === 'service_account' || isKeyMadeThere(app, way as SignInWay))) : []),
  }
}
export const draftForApp = (form: Form, app: AppDescription): Draft => ({ ...emptyDraft(form), more: { app: app.id } })

export function wordsOfApp(app: AppDescription, language: 'en' | 'de'): FormWords {
  const { settings = {}, sign_in: { key, certificate, service_account } } = app
  const say = (words: Said, example: string | null = null) => ({ label: null, hint: null, said: { label: words[language], example } })
  return {
    ...OF_APP,
    way: (way) => (isInstalled(app, way as SignInWay) ? INSTALLED : isKeyMadeThere(app, way as SignInWay) ? KEY_THERE : OF_APP.way(way)),
    more: (place) => (place === OF_SYSTEM ? 'connect.app.tells' : null),
    field(place) {
      const own = place.startsWith(`${OF_SYSTEM}.`) ? settings[place.slice(OF_SYSTEM.length + 1)] : undefined
      if (own) return say(own.title, own.example)
      if (place === `certificate.${USER}` && certificate?.account) return say(certificate.account.title, certificate.account.example)
      return OF_APP.field(place)
    },
    part(part) {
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

/** What the area allows. Null: everything that the catalogue has. */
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

/** The allowed actions before which a person has to say yes. */
export const waitingIn = ({ actions }: AppDescription, rules: Rules): string[] => Object.entries(actions).flatMap(([id, { asks_first: asks = [] }]) => (asks.length > 0 && (rules.actions === null || rules.actions.has(id)) ? [id] : []))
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
  of: 'values' | 'mail_domains' | 'paths'
}
export function boundsOf({ actions, starts = {} }: AppDescription, rules: Rules): Bound[] {
  return [
    ...Object.entries(actions).flatMap(([id, { title, bounds = {} }]) =>
      rules.actions === null || rules.actions.has(id) ? Object.entries(bounds).map(([field, { needed = false, of }]) => ({ id, title, field, isNeeded: needed, of })) : [],
    ),
    ...Object.entries(starts).flatMap(([id, { title, only = {} }]) => (rules.starts === null || rules.starts.has(id) ? Object.keys(only).map((field) => ({ id, title, field, isNeeded: false, of: 'values' as const })) : [])),
  ]
}
export const listOf = (draft: Draft, { id, field }: Pick<Bound, 'id' | 'field'>): readonly string[] => onlyOf(draft)[id]?.[field] ?? []
export function withList(draft: Draft, { id, field }: Pick<Bound, 'id' | 'field'>, values: readonly string[]): Draft {
  const { [field]: _, ...others } = onlyOf(draft)[id] ?? {}
  const only = { ...onlyOf(draft), [id]: { ...others, ...(values.length > 0 && { [field]: values }) } }
  return heldTo({ ...draft, more: { ...draft.more, only } }, () => true)
}
