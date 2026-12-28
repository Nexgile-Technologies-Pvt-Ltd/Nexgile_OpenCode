/**
 * The form of a connection to a ready system. The Runtime says which settings the kind has. What this one system wants beside them, such as the name of the
 * site, how somebody signs in there, and what of it an area can allow, its description says (docs/agents/ready-connections.md).
 */
import type { AppDescription, Words as Said } from '@nexgile/agent-connectors/schema'
import { secretsOfWay, type SignInWay, waysOf } from '@nexgile/agent-connectors/settings'
import type { TextKey } from '../i18n/index.ts'
import { type Draft, emptyDraft, type Form, type SecretPart } from '../http-services/form.ts'
import { fieldWords, type FormWords, partWords } from '../http-services/words.ts'

/** Of the settings, what only the description has a name for. */
const OF_SYSTEM = 'fields'

export function formOfApp(form: Form, app: AppDescription): Form {
  const own = Object.keys(app.settings ?? {}).map((name) => ({ name, type: 'text' as const, isRequired: true, longest: 200 }))
  const ways: readonly string[] = waysOf(app)
  return {
    ...form,
    fields: [...(own.length === 0 ? [] : [{ name: OF_SYSTEM, type: 'group' as const, isRequired: true, fields: own }]), ...form.fields.filter(({ name }) => !['actions', 'starts'].includes(name))],
    signIn: ways.flatMap((way) => form.signIn.filter((one) => one.way === way)),
    secretsOf: (way): SecretPart[] => (ways.includes(way) ? secretsOfWay(app, way as SignInWay) : []),
  }
}
export const draftForApp = (form: Form, app: AppDescription): Draft => ({ ...emptyDraft(form), more: { app: app.id } })

const WAYS: Readonly<Record<SignInWay, { label: TextKey; hint: TextKey }>> = {
  key: { label: 'connect.way.app.key', hint: 'connect.way.app.key.more' },
  program: { label: 'connect.way.app.program', hint: 'connect.way.app.program.more' },
  area: { label: 'connect.way.app.area', hint: 'connect.way.app.area.more' },
  person: { label: 'connect.way.app.person', hint: 'connect.way.app.person.more' },
}
/** Where it asks for the number of a program, whatever the way. */
const CLIENT = '.client_id'

export function wordsOfApp({ settings = {}, sign_in: { key } }: AppDescription, language: 'en' | 'de'): FormWords {
  const say = (words: Said, hint: string | null = null) => ({ label: null, hint: null, said: { label: words[language], hint } })
  return {
    way: (way) => (Object.hasOwn(WAYS, way) ? WAYS[way as SignInWay] : { label: null, hint: null }),
    field(place) {
      const own = place.startsWith(`${OF_SYSTEM}.`) ? settings[place.slice(OF_SYSTEM.length + 1)] : undefined
      if (own) return say(own.title, own.example)
      return place.endsWith(CLIENT) ? fieldWords('entra.client_id') : fieldWords(place)
    },
    part: (part) => (part.name === 'secret' || !key ? partWords(part) : say(key.title)),
  }
}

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
  // no start has the id of an action
  return heldTo({ ...draft, more: { ...more, ...lists } }, (id) => [rules.actions, rules.starts].some((list) => list === null || list.has(id)))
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
  isMailDomain: boolean
}
export function boundsOf({ actions, starts = {} }: AppDescription, rules: Rules): Bound[] {
  return [
    ...Object.entries(actions).flatMap(([id, { title, bounds = {} }]) =>
      rules.actions === null || rules.actions.has(id) ? Object.entries(bounds).map(([field, { needed = false, of }]) => ({ id, title, field, isNeeded: needed, isMailDomain: of === 'mail_domains' })) : [],
    ),
    ...Object.entries(starts).flatMap(([id, { title, only = {} }]) => (rules.starts === null || rules.starts.has(id) ? Object.keys(only).map((field) => ({ id, title, field, isNeeded: false, isMailDomain: false })) : [])),
  ]
}
export const listOf = (draft: Draft, { id, field }: Pick<Bound, 'id' | 'field'>): readonly string[] => onlyOf(draft)[id]?.[field] ?? []
export function withList(draft: Draft, { id, field }: Pick<Bound, 'id' | 'field'>, values: readonly string[]): Draft {
  const { [field]: _, ...others } = onlyOf(draft)[id] ?? {}
  const only = { ...onlyOf(draft), [id]: { ...others, ...(values.length > 0 && { [field]: values }) } }
  return heldTo({ ...draft, more: { ...draft.more, only } }, () => true)
}
