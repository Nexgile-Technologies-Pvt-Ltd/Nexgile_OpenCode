/**
 * The form that connects a knowledge base with an index of the company (KBS-7, docs/agents/company-index.md): how the fields of a store become its
 * settings, what a test has found, and when what was tested is still what the page shows. The Runtime describes the stores.
 */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { type Draft, ENTRA, type Form, type FormField, inOrder, waysOf } from '../http-services/form.ts'
import { fieldWords, type FormWords, NO_WORDS, OF_SERVICE, type Words } from '../http-services/words.ts'
import type { PillTone } from '../ui/Pill.tsx'
import type { IndexNow, Store } from './index-names.ts'

export type IndexTest = Answer<'knowledge_bases.test_index'>
export type Found = NonNullable<IndexTest['found']>
export type Matched = Found['matched'][number]
export type OurField = Matched['ours']
type Settings = Readonly<Record<string, unknown>>

export const OUR_FIELDS = ['text', 'vector', 'title', 'address', 'rights', 'date'] as const satisfies readonly OurField[]
export const RIGHTS = ['groups', 'emails', 'roles'] as const
export type RightsIn = (typeof RIGHTS)[number]
/** As the Runtime has it: a shorter one says nothing. */
export const LEAST_REASON = 10

/** The settings name the account beside the way to sign in. The form asks for it below the way, because only some ways have one. */
const USER: FormField = { name: 'user', type: 'text', isRequired: true, longest: 2000 }

export function formOfStore({ store, fields, signIn }: Store, entra: IndexNow['entra']): Form {
  const own = (way: string) => signIn.find((one) => one.way === way)
  return {
    kind: 'index', system: null, fields, account: [], entra,
    signIn: signIn.map(({ way, hasUser, fields: inWay }, at) => ({ way, isOne: false, isUsual: at === 0, fields: [...(hasUser ? [USER] : []), ...inWay] })),
    asWritten({ sign_in: signedIn, ...settings }) {
      if (typeof signedIn !== 'object' || signedIn === null) return { ...settings, store, sign_in: signedIn }
      const [[way, given]] = Object.entries(signedIn) as [[string, Record<string, unknown>]]
      const { user, ...inWay } = given
      return { ...settings, store, ...(user !== undefined && { user }), sign_in: Object.keys(inWay).length === 0 ? way : { [way]: inWay } }
    },
    asTyped({ user, sign_in: signedIn, base: _, store: __, ...settings }) {
      const [way, given] = typeof signedIn === 'object' && signedIn !== null ? (Object.entries(signedIn)[0] as [string, object]) : [String(signedIn), {}]
      const all = { ...given, ...(user !== undefined && { user }) }
      return { ...settings, sign_in: (own(way)?.fields.length ?? 0) > 0 || own(way)?.hasUser ? { [way]: all } : way }
    },
    besides: ([name = '', ...inside]) => (['fields', 'model'].includes(name) && inside[0] !== undefined ? `${name}.${inside[0]}` : name),
  }
}

/** The usual one first, as the Runtime says it, and Microsoft Entra before the way of which it is one. */
export function waysOfStore(form: Form): string[] {
  const own = form.signIn.map(({ way }) => way)
  return waysOf(form).includes(ENTRA) ? own.flatMap((way) => (way === 'oauth' ? [ENTRA, way] : [way])) : own
}

/** `read`: search in what is there. `write`: an index of our own. */
export type Use = 'read' | 'write'
/** `signsAs`: the name that nobody has to look up in the documents of AWS. Whoever has another one writes it over this. */
export const beginning = (form: Form, use: Use, signsAs: string | null = null): Draft => ({ way: waysOfStore(form)[0]!, values: signsAs === null ? {} : { 'aws.service': signsAs }, pairs: {}, test: false, more: { use } })

/** What the settings of an index say that is no field of the store. */
export interface AboutIndex {
  use: Use
  index: string
  fields: Partial<Record<OurField, string>>
  rights: RightsIn | null
  everybody: string
  /** Why everybody may see all of it. Null: nobody has ticked that. */
  openReason: string | null
  /** Null: the one of the area. */
  model: { connection: string; model: string; dimensions: string; known_as?: string } | null
}
export function aboutOf({ more = {} }: Pick<Draft, 'more'>): AboutIndex {
  const { use, index, fields, rights, everybody, open_to_all: open, model } = more as Record<string, unknown>
  const its = model as { connection: string; model: string; dimensions?: number | string; known_as?: string } | undefined
  return {
    use: use === 'write' ? 'write' : 'read', index: String(index ?? ''), fields: (fields ?? {}) as AboutIndex['fields'], rights: (rights ?? null) as RightsIn | null, everybody: String(everybody ?? ''),
    openReason: open === undefined ? null : String((open as { reason?: unknown }).reason ?? ''), model: its ? { ...its, dimensions: String(its.dimensions ?? '') } : null,
  }
}
export function withAbout(draft: Draft, next: Partial<AboutIndex>): Draft {
  const { use, index, fields, rights, everybody, openReason, model } = { ...aboutOf(draft), ...next }
  if (use === 'write') return { ...draft, more: { use } }
  const { dimensions = '', ...its } = model ?? {}
  return {
    ...draft,
    more: {
      use,
      ...(index !== '' && { index }),
      ...(Object.keys(fields).length > 0 && { fields }),
      ...(fields.rights !== undefined && rights !== null && { rights }),
      ...(fields.rights !== undefined && everybody !== '' && { everybody }),
      ...(fields.rights === undefined && openReason !== null && { open_to_all: { reason: openReason } }),
      ...(model && { model: { ...its, ...(dimensions !== '' && { dimensions: /^\d+$/.test(dimensions) ? Number(dimensions) : dimensions }) } }),
    },
  }
}
export function withField(draft: Draft, ours: OurField, field: string): Draft {
  const { fields: before, rights } = aboutOf(draft)
  const { [ours]: _, ...others } = before
  const fields = field === '' ? others : { ...others, [ours]: field }
  return withAbout(draft, { fields, ...(ours === 'rights' && rights === null && { rights: 'groups' }) })
}

/** As they are sent to be tried: a reason that is still being written changes nothing about what the index holds. */
export function toTest({ open_to_all: _, index, everybody, ...settings }: Settings): Settings {
  return { ...settings, ...trimmed({ index, everybody }) }
}
export const toKeep = ({ index, everybody, ...settings }: Settings): Settings => ({ ...settings, ...trimmed({ index, everybody }) })
const trimmed = (some: Record<string, unknown>) => Object.fromEntries(Object.entries(some).flatMap(([name, value]) => (typeof value === 'string' && value.trim() !== '' ? [[name, value.trim()]] : [])))
/** Two of these are the same when the test of one says something about the other. */
export const testedAs = (settings: Settings, secret: Readonly<Record<string, string>> | null): string => inOrder([toTest(settings), secret])

/** What the test proposes stands in the form then, where nobody has matched the fields yet. */
export function withFound(draft: Draft, { found }: IndexTest): Draft {
  const { use, fields, rights } = aboutOf(draft)
  if (use === 'write' || !found || Object.keys(fields).length > 0) return draft
  const proposed = Object.fromEntries(found.matched.flatMap(({ ours, field }) => (field === null ? [] : [[ours, field]])))
  return Object.keys(proposed).length === 0 ? draft : withAbout(draft, { fields: proposed, ...(proposed.rights !== undefined && { rights: rights ?? found.rights }) })
}

/** What is missing, by the place of its field. `test`: a test looks for the fields itself. */
export function missingIn(draft: Draft, how: 'test' | 'keep'): Map<string, TextKey> {
  const { use, index, fields, openReason, model } = aboutOf(draft)
  const missing = new Map<string, TextKey>()
  if (use === 'write') return missing
  if (index.trim() === '') missing.set('index', 'connect.problem.missing')
  if (model && model.connection === '') missing.set('model.connection', 'connect.problem.missing')
  if (model && model.model.trim() === '') missing.set('model.model', 'connect.problem.missing')
  if (model && !/^\d{0,5}$/.test(model.dimensions)) missing.set('model.dimensions', 'connect.problem.noNumber')
  if (how === 'test') return missing
  if (fields.text === undefined) missing.set('fields.text', 'bases.index.problem.noText')
  if (fields.rights === undefined && (openReason ?? '').trim().length < LEAST_REASON) missing.set('open_to_all', openReason === null ? 'bases.index.problem.notOpened' : 'bases.index.problem.reason')
  return missing
}

/** Another administrator has to agree, although it leads to the same place. The Runtime decides it by the same rules (`indexAllowsMore`), and this only says so beforehand. */
export function showsOthers(before: Draft, now: Draft): boolean {
  const [was, is] = [aboutOf(before), aboutOf(now)]
  if (was.use !== is.use) return true
  if (is.use === 'write') return false
  if (is.openReason !== null) return was.openReason === null || was.index !== is.index
  return was.fields.rights !== is.fields.rights || was.rights !== is.rights || was.everybody !== is.everybody
}

const words = (label: TextKey, hint: TextKey | null = null): Words => ({ label, hint })
const WAYS: Readonly<Record<string, Words>> = {
  key: words('bases.index.way.key'), password: words('bases.index.way.password'), certificate: words('bases.index.way.certificate'), machine: words('bases.index.way.machine', 'bases.index.way.machine.more'),
  [ENTRA]: words('connect.way.entra', 'connect.way.entra.more'), oauth: words('connect.way.oauth', 'connect.way.oauth.more'), aws: words('bases.index.way.aws', 'connect.way.aws.more'), none: words('bases.index.way.none', 'bases.index.way.none.more'),
}
const FIELDS: Readonly<Record<string, Words>> = {
  url: words('bases.index.field.url'), host: words('bases.index.field.host'), port: words('bases.index.field.port'), database: words('bases.index.field.database'),
  user: words('bases.index.field.user'), identity: words('bases.index.field.identity', 'bases.index.field.identity.hint'), 'machine.audience': words('bases.index.field.audience', 'bases.index.field.audience.hint'),
  'aws.service': words('bases.index.field.service', 'bases.index.field.service.hint'),
  at_once: words('bases.index.field.at_once'), per_second: words('bases.index.field.per_second'),
  index: words('bases.index.field.index'), use: words('bases.index.use'), 'model.known_as': words('bases.index.model.knownAs'), rights: words('bases.index.field.rights'), everybody: words('bases.index.field.everybody'), open_to_all: words('bases.index.field.open_to_all'),
  'model.connection': words('bases.index.model.connection'), 'model.model': words('bases.index.model.name'), 'model.dimensions': words('bases.index.model.numbers'),
  'fields.text': words('bases.index.our.text'), 'fields.vector': words('bases.index.our.vector'), 'fields.title': words('bases.index.our.title'), 'fields.address': words('bases.index.our.address'), 'fields.rights': words('bases.index.our.rights'), 'fields.date': words('bases.index.our.date'),
}
export const OF_INDEX: FormWords = {
  ...OF_SERVICE,
  way: (way) => WAYS[way] ?? NO_WORDS,
  field: (place) => FIELDS[place] ?? FIELDS[place.slice(place.lastIndexOf('.') + 1)] ?? fieldWords(place),
  // a port is known by itself, and a database of MongoDB stands before the name of its index
  stands: (place) => (['port', 'database'].includes(place) ? 'first' : 'more'),
}

/** The settings line by line for whoever only looks at them. Which base and which store it is stands beside them already. */
export function shownOf({ t }: Pick<Texts, 't'>, { base: _, store: __, use, fields, rights, open_to_all: open, model, ...others }: Settings): Settings {
  const inside = (place: string, of: unknown): Settings => Object.fromEntries(Object.entries((of ?? {}) as Settings).map(([name, value]) => [`${place}.${name}`, value]))
  return {
    use: t(use === 'write' ? 'bases.index.use.write' : 'bases.index.use.read'), ...others, ...inside('fields', fields),
    ...(rights !== undefined && { rights: t(`bases.index.rights.${rights as RightsIn}`) }), ...(open !== undefined && { open_to_all: (open as { reason?: string }).reason ?? '' }), ...inside('model', model),
  }
}

const KINDS = { text: 'bases.index.kind.text', texts: 'bases.index.kind.texts', number: 'bases.index.kind.number', day: 'bases.index.kind.day', yes: 'bases.index.kind.yes', vector: 'bases.index.kind.vector', other: 'bases.index.kind.other', unknown: 'bases.index.kind.unknown' } as const satisfies Record<Found['fields'][number]['kind'], TextKey>
/** What the index has in a field. */
export const kindText = ({ t, language }: Pick<Texts, 't' | 'language'>, { kind, size }: Pick<Found['fields'][number], 'kind' | 'size'>): string =>
  kind === 'vector' && size !== null ? t('bases.index.numbers', { count: size, number: new Intl.NumberFormat(language).format(size) }) : t(KINDS[kind])

const NOT_THERE = { text: 'bases.index.none.text', vector: 'bases.index.none.vector', title: 'bases.index.none.title', address: 'bases.index.none.address', rights: 'bases.index.none.rights', date: 'bases.index.none.date' } as const satisfies Record<OurField, TextKey>
/** What stands in the last column: what was found in the field, or what is not right with it. */
export function foundText(texts: Pick<Texts, 't' | 'language'>, { ours, field, kind, size, problem, isUsable }: Matched, { read, model }: Pick<Found, 'read' | 'model'>): { tone: PillTone; text: string } {
  const { t } = texts
  if (field === null) return { tone: ours === 'text' ? 'bad' : 'info', text: t(NOT_THERE[ours]) }
  const what = kind === null ? '' : kindText(texts, { kind, size })
  if (problem === null) {
    if (ours !== 'vector' || !model || model.fits === null) return { tone: 'good', text: what }
    return model.fits ? { tone: 'good', text: t('bases.index.fits', { what }) } : { tone: 'bad', text: t('bases.index.fitsNot', { what }) }
  }
  const tone = isUsable ? 'info' : 'bad'
  if (problem === 'other_kind') return { tone, text: t('bases.index.wrong.other_kind', { what }) }
  if (problem === 'other_size') return { tone, text: t('bases.index.wrong.other_size', { what, count: model?.size ?? 0 }) }
  if (problem === 'empty') return { tone, text: t('bases.index.wrong.empty', { count: read }) }
  return { tone, text: t(`bases.index.wrong.${problem}`) }
}

/** Fields whose kind fits come first, by name. All of them can be chosen: the store does not always say what is in one. */
export const inOrderOfUse = (fields: Found['fields'], ours: OurField): Found['fields'] => {
  const fits = ({ kind }: Found['fields'][number]): boolean => (ours === 'vector' ? kind === 'vector' : ours === 'date' ? ['day', 'text', 'number', 'unknown'].includes(kind) : ['text', 'texts', 'unknown'].includes(kind))
  return [...fields].sort((a, b) => Number(fits(b)) - Number(fits(a)) || a.name.localeCompare(b.name))
}

/** Why a test did not go well, in the language of the person. What the Runtime says stands below it. */
const WHY: Readonly<Record<string, TextKey>> = {
  no_text: 'bases.index.why.no_text', fields: 'bases.index.why.fields', other_model: 'bases.index.why.other_model', finds_nothing: 'bases.index.why.finds_nothing', nothing_to_compare: 'bases.index.why.nothing_to_compare',
  away: 'bases.index.why.away', system_away: 'bases.index.why.away', connection_lost: 'bases.index.why.away', bad_connection: 'bases.index.why.away', not_reachable: 'bases.index.why.away', proxy_refused: 'bases.index.why.away', check_away: 'bases.index.why.away', busy: 'bases.index.why.busy', too_many_calls: 'bases.index.why.busy', day_used_up: 'bases.index.why.busy', timeout: 'bases.index.why.slow', too_slow: 'bases.index.why.slow', not_trusted: 'bases.index.why.not_trusted', sign_in_needed: 'bases.index.why.sign_in', no_login: 'bases.index.why.sign_in', no_secret: 'bases.index.why.sign_in', bad_secret: 'bases.index.why.sign_in', sign_in_not_possible: 'bases.index.why.sign_in', no_right: 'bases.index.why.no_right', not_allowed: 'bases.index.why.no_right', no_index: 'bases.index.why.no_index', stopped: 'bases.index.why.stopped',
}
export const whyText = (code: string | null): TextKey => (code !== null && Object.hasOwn(WHY, code) ? WHY[code]! : 'bases.index.why.other')

/** What a test that went well says: how long the store took, how much is there, and that a search finds something. */
export function resultText({ t, language }: Pick<Texts, 't' | 'language'>, { found, wrote }: IndexTest): string {
  const number = (count: number): string => new Intl.NumberFormat(language).format(count)
  if (wrote) return t('bases.index.wrote', { ms: number(wrote.ms), after: number(wrote.foundAfterMs) })
  if (!found) return ''
  const { parts, questions } = found
  if (questions.asked === 0) return t('bases.index.right.empty')
  return [
    questions.ms === null ? t('bases.index.right.answered') : t('bases.index.right.ms', { ms: number(questions.ms) }),
    ...(parts === null ? [] : [t('bases.index.right.parts', { count: parts, number: number(parts) })]),
    t('bases.index.right.questions', { count: questions.found }),
  ].join(', ')
}
