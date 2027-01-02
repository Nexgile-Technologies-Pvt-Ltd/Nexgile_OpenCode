/**
 * The form that connects a knowledge base with an index of the company (KBS-7, docs/agents/company-index.md): how the fields of a store become its
 * settings, what a test has found, and when what was tested is still what the page shows. The Runtime describes the stores.
 */
import type { Answer } from '../api/client.ts'
import { inWords } from '../i18n/in-words.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { type Draft, ENTRA, type Form, type FormField, inOrder, waysOf } from '../http-services/form.ts'
import { fieldWords, type FormWords, NO_WORDS, OF_SERVICE, type Words } from '../http-services/words.ts'
import { visible } from '../ui/outside.ts'
import type { PillTone } from '../ui/Pill.tsx'
import { wholeNumberOf } from '../ui/whole-number.ts'
import type { IndexNow, Store, Use } from './index-names.ts'

export type IndexTest = Answer<'knowledge_bases.test_index'>
export type Found = NonNullable<IndexTest['found']>
export type Matched = Found['matched'][number]
export type OurField = Matched['ours']
export type There = Answer<'knowledge_bases.list_indexes'>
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
  /** Of an index of our own: why the texts of the documents may lie there, too. Null: nobody has ticked that. */
  textsReason: string | null
  /** The store decides who sees what, and is asked in the name of each person. */
  asPerson: boolean
  /** Null: the one of the area. */
  model: { connection: string; model: string; dimensions: string; known_as?: string } | null
}
const reasonIn = (of: unknown): string => String((of as { reason?: unknown }).reason ?? '')
export function aboutOf({ more = {} }: Pick<Draft, 'more'>): AboutIndex {
  const { use, index, fields, rights, everybody, open_to_all: open, model, ask_as_person: asPerson, texts } = more as Record<string, unknown>
  const its = model as { connection: string; model: string; dimensions?: number | string; known_as?: string } | undefined
  return {
    use: use === 'write' ? 'write' : 'read', index: String(index ?? ''), fields: (fields ?? {}) as AboutIndex['fields'], rights: (rights ?? null) as RightsIn | null, everybody: String(everybody ?? ''),
    asPerson: asPerson === true, openReason: open === undefined ? null : reasonIn(open), textsReason: texts === undefined ? null : reasonIn(texts), model: its ? { ...its, dimensions: String(its.dimensions ?? '') } : null,
  }
}
export function withAbout(draft: Draft, next: Partial<AboutIndex>): Draft {
  const { use, index, fields: all, rights, everybody, openReason, textsReason, model, asPerson } = { ...aboutOf(draft), ...next }
  if (use === 'write') return { ...draft, more: { use, ...(textsReason !== null && { texts: { reason: textsReason } }) } }
  const { rights: held, ...others } = all
  // the store itself holds the rights then, and no field of it does
  const fields: AboutIndex['fields'] = asPerson || held === undefined ? others : all
  const { dimensions = '', ...its } = model ?? {}
  return {
    ...draft,
    more: {
      use,
      ...(index !== '' && { index }),
      ...(Object.keys(fields).length > 0 && { fields }),
      ...(fields.rights !== undefined && rights !== null && { rights }),
      ...(fields.rights !== undefined && everybody !== '' && { everybody }),
      ...(fields.rights === undefined && !asPerson && openReason !== null && { open_to_all: { reason: openReason } }),
      ...(asPerson && { ask_as_person: true }),
      ...(model && { model: { ...its, ...(dimensions !== '' && { dimensions: wholeNumberOf(dimensions) ?? dimensions }) } }),
    },
  }
}
export function withField(draft: Draft, ours: OurField, field: string): Draft {
  const { fields: before, rights } = aboutOf(draft)
  const { [ours]: _, ...others } = before
  const fields = field === '' ? others : { ...others, [ours]: field }
  return withAbout(draft, { fields, ...(ours === 'rights' && rights === null && { rights: 'groups' }) })
}

/** `before`: what a test has matched, for the index that stood there then. True: another one stands there, and nobody has changed anything of it. */
export function isOnlyProposed({ index, fields, rights, everybody }: AboutIndex, before: AboutIndex | null): boolean {
  return before !== null && before.index.trim() !== index.trim() && inOrder([fields, rights, everybody]) === inOrder([before.fields, before.rights, before.everybody])
}

/** As they are sent to be tried: a reason that is still being written changes nothing about what the index holds. */
export function toTest({ open_to_all: _, texts, index, everybody, ...settings }: Settings): Settings {
  return { ...settings, ...(texts !== undefined && { texts: {} }), ...trimmed({ index, everybody }) }
}
export const toKeep = ({ index, everybody, ...settings }: Settings): Settings => ({ ...settings, ...trimmed({ index, everybody }) })
const trimmed = (some: Record<string, unknown>) => Object.fromEntries(Object.entries(some).flatMap(([name, value]) => (typeof value === 'string' && value.trim() !== '' ? [[name, value.trim()]] : [])))
/** Two of these are the same when the test of one says something about the other. */
export const testedAs = (settings: Settings, secret: Readonly<Record<string, string>> | null): string => inOrder([toTest(settings), secret])

/** What the test proposes stands in the form then, where nobody has matched the fields yet. */
export function withFound(draft: Draft, { found }: IndexTest): Draft {
  const { use, fields, rights } = aboutOf(draft)
  if (use === 'write' || !found || Object.keys(fields).length > 0) return draft
  const proposed = Object.fromEntries(found.matched.flatMap(({ ours, field }) => (field === null || (ours === 'rights' && found.isPersonal) ? [] : [[ours, field]])))
  return Object.keys(proposed).length === 0 ? draft : withAbout(draft, { fields: proposed, ...(proposed.rights !== undefined && { rights: rights ?? found.rights }) })
}

/** What is missing, by the place of its field. `test`: a test looks for the fields itself. */
export function missingIn(draft: Draft, how: 'test' | 'keep', { texts }: Pick<Store, 'texts'>): Map<string, TextKey> {
  const { use, index, fields, openReason, textsReason, model, asPerson } = aboutOf(draft)
  const missing = new Map<string, TextKey>()
  if (use === 'write') {
    if (textsReason === null && texts === 'must') missing.set('texts', 'bases.index.problem.needsTexts')
    if (how === 'keep' && textsReason !== null && textsReason.trim().length < LEAST_REASON) missing.set('texts', 'bases.index.problem.reason')
    return missing
  }
  if (index.trim() === '') missing.set('index', 'connect.problem.missing')
  if (model && model.connection === '') missing.set('model.connection', 'connect.problem.missing')
  if (model && model.model.trim() === '') missing.set('model.model', 'connect.problem.missing')
  if (model && !/^\d{0,5}$/.test(model.dimensions)) missing.set('model.dimensions', 'connect.problem.noNumber')
  if (how === 'test') return missing
  if (fields.text === undefined) missing.set('fields.text', 'bases.index.problem.noText')
  if (fields.rights === undefined && !asPerson && (openReason ?? '').trim().length < LEAST_REASON) missing.set('open_to_all', openReason === null ? 'bases.index.problem.notOpened' : 'bases.index.problem.reason')
  return missing
}

/** What the chosen way does, before somebody presses anything. `isFiles`: the store takes texts alone and makes the vectors itself. `hasDocuments`: there is no choice, because nobody would find them in an index of somebody else. */
export function useText(use: Use, { isFiles, hasDocuments }: { isFiles: boolean; hasDocuments: boolean }): TextKey {
  if (hasDocuments) return isFiles ? 'bases.index.use.files' : 'bases.index.use.documents'
  if (use === 'read') return 'bases.index.use.read.more'
  return isFiles ? 'bases.index.use.write.files' : 'bases.index.use.write.more'
}

/** Why another administrator has to agree, although it leads to the same place. Null: nobody has to. The Runtime decides it by the same rules (`indexAllowsMore`), and this only says so beforehand. */
export function secondFor(before: Draft, now: Draft): TextKey | null {
  const [was, is] = [aboutOf(before), aboutOf(now)]
  if (was.use === 'write' && is.use === 'write' && was.textsReason === null && is.textsReason !== null) return 'bases.index.second.texts'
  return showsOthers(was, is) ? 'bases.index.second' : now.test && !before.test ? 'bases.index.second.forTests' : null
}
function showsOthers(was: AboutIndex, is: AboutIndex): boolean {
  if (was.use !== is.use) return true
  if (is.use === 'write') return false
  if (was.asPerson !== is.asPerson) return true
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
  index: words('bases.index.field.index'), use: words('bases.index.use'), 'model.known_as': words('bases.index.model.knownAs'), rights: words('bases.index.field.rights'), everybody: words('bases.index.field.everybody'), open_to_all: words('bases.index.field.open_to_all'), texts: words('bases.index.texts'), ask_as_person: words('bases.index.field.rights.by'),
  'model.connection': words('bases.index.model.connection'), 'model.model': words('bases.index.model.name'), 'model.dimensions': words('bases.index.model.numbers'),
  'fields.text': words('bases.index.our.text'), 'fields.vector': words('bases.index.our.vector'), 'fields.title': words('bases.index.our.title'), 'fields.address': words('bases.index.our.address'), 'fields.rights': words('bases.index.our.rights'), 'fields.date': words('bases.index.our.date'),
}
const OF_INDEX: FormWords = {
  ...OF_SERVICE,
  way: (way) => WAYS[way] ?? NO_WORDS,
  field: (place) => FIELDS[place] ?? FIELDS[place.slice(place.lastIndexOf('.') + 1)] ?? fieldWords(place),
  // a port is known by itself, and a database of MongoDB stands before the name of its index
  stands: (place) => (['port', 'database'].includes(place) ? 'first' : 'more'),
}
/** At Google a project and a region say where it is, and it has other words for the ways to sign in. */
const AT_GOOGLE: Readonly<Record<string, Words>> = {
  machine: words('bases.index.google.machine', 'bases.index.google.machine.more'), key: words('bases.index.google.key', 'bases.index.google.key.more'),
  project: words('bases.index.google.project'), region: words('bases.index.google.region'), url: words('bases.index.google.url', 'bases.index.google.url.hint'),
}
/** What an index is called where it is. */
const INDEXES: Readonly<Record<string, TextKey>> = {
  'vertex-ai-search': 'bases.index.called.dataStore', 'rag-engine': 'bases.index.called.corpus', pgvector: 'bases.index.called.table', yugabytedb: 'bases.index.called.table', singlestore: 'bases.index.called.table',
  neo4j: 'bases.index.called.label', arangodb: 'bases.index.called.collection',
}
export function wordsOf(store: string): FormWords {
  const called = INDEXES[store]
  const own: FormWords = { ...OF_INDEX, field: (place) => (place === 'index' && called ? words(called) : OF_INDEX.field(place)) }
  if (!IN_A_PROJECT.has(store)) return own
  return { ...own, way: (way) => AT_GOOGLE[way] ?? own.way(way), field: (place) => AT_GOOGLE[place] ?? own.field(place), part: (part) => (part.name === 'key' ? words('bases.index.google.file', 'bases.index.google.file.hint') : own.part(part)) }
}
const IN_A_PROJECT: ReadonlySet<string> = new Set(['vertex-ai-search', 'rag-engine'])

/** What a store gives without a field of its own for it stands in brackets, which no field there can have. */
const GIVEN: Readonly<Record<string, TextKey>> = { '(text)': 'bases.index.given.text', '(title)': 'bases.index.given.title', '(address)': 'bases.index.given.address', '(row)': 'bases.index.given.row' }
const givenText = ({ t }: Pick<Texts, 't'>, name: string): string | null => (Object.hasOwn(GIVEN, name) ? t(GIVEN[name]!) : null)
export const fieldText = (texts: Pick<Texts, 't'>, name: string): string => givenText(texts, name) ?? visible(name)

/** The settings line by line for whoever only looks at them. Which base and which store it is stands beside them already. */
export function shownOf({ t }: Pick<Texts, 't'>, { base: _, store: __, use, fields, rights, open_to_all: open, model, ask_as_person: asPerson, texts, ...others }: Settings): Settings {
  const named = Object.fromEntries(Object.entries((fields ?? {}) as Record<string, string>).map(([ours, name]) => [ours, givenText({ t }, name) ?? name]))
  const inside = (place: string, of: unknown): Settings => Object.fromEntries(Object.entries((of ?? {}) as Settings).map(([name, value]) => [`${place}.${name}`, value]))
  return {
    use: t(use === 'write' ? 'bases.index.use.write' : 'bases.index.use.read'), ...others, ...inside('fields', named),
    ...(rights !== undefined && { rights: t(`bases.index.rights.${rights as RightsIn}`) }), ...(open !== undefined && { open_to_all: reasonIn(open) }), ...(texts !== undefined && { texts: reasonIn(texts) }), ...(asPerson === true && { ask_as_person: t('bases.index.asPerson.is') }), ...inside('model', model),
  }
}

const KINDS = { text: 'bases.index.kind.text', texts: 'bases.index.kind.texts', number: 'bases.index.kind.number', day: 'bases.index.kind.day', yes: 'bases.index.kind.yes', vector: 'bases.index.kind.vector', other: 'bases.index.kind.other', unknown: 'bases.index.kind.unknown' } as const satisfies Record<Found['fields'][number]['kind'], TextKey>
/** What the index has in a field. */
export const kindText = ({ t, language }: Pick<Texts, 't' | 'language'>, { kind, size }: Pick<Found['fields'][number], 'kind' | 'size'>): string =>
  kind === 'vector' && size !== null ? t('bases.index.numbers', { count: size, number: new Intl.NumberFormat(language).format(size) }) : inWords(t, KINDS, kind)

const NOT_THERE = { text: 'bases.index.none.text', vector: 'bases.index.none.vector', title: 'bases.index.none.title', address: 'bases.index.none.address', rights: 'bases.index.none.rights', date: 'bases.index.none.date' } as const satisfies Record<OurField, TextKey>
/** What stands in the last column: what was found in the field, or what is not right with it. */
export function foundText(texts: Pick<Texts, 't' | 'language'>, { ours, field, kind, size, problem, isUsable }: Matched, { read, model, can }: Pick<Found, 'read' | 'model' | 'can'>): { tone: PillTone; text: string } {
  const { t } = texts
  if (field === null) return { tone: ours === 'text' ? 'bad' : 'info', text: t(ours === 'vector' && can.question ? 'bases.index.none.vector.itself' : NOT_THERE[ours]) }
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
  away: 'bases.index.why.away', system_away: 'bases.index.why.away', connection_lost: 'bases.index.why.away', bad_connection: 'bases.index.why.away', not_reachable: 'bases.index.why.away', proxy_refused: 'bases.index.why.away', host_refused: 'bases.index.why.away', check_away: 'bases.index.why.away', busy: 'bases.index.why.busy', too_many_calls: 'bases.index.why.busy', day_used_up: 'bases.index.why.busy', timeout: 'bases.index.why.slow', too_slow: 'bases.index.why.slow', not_trusted: 'bases.index.why.not_trusted', sign_in_needed: 'bases.index.why.sign_in', no_login: 'bases.index.why.sign_in', no_secret: 'bases.index.why.sign_in', bad_secret: 'bases.index.why.sign_in', sign_in_not_possible: 'bases.index.why.sign_in', no_right: 'bases.index.why.no_right', not_allowed: 'bases.index.why.no_right', no_index: 'bases.index.why.no_index', personal: 'bases.index.why.personal', not_personal: 'bases.index.why.not_personal', no_person: 'bases.index.why.no_person', stopped: 'bases.index.why.stopped',
}
export const whyText = (code: string | null): TextKey => (code !== null && Object.hasOwn(WHY, code) ? WHY[code]! : 'bases.index.why.other')

/** What a test that went well says: how long the store took, how much is there, and that a search finds something. */
export function resultText({ t, language }: Pick<Texts, 't' | 'language'>, { found, wrote }: IndexTest): string {
  const number = (count: number): string => new Intl.NumberFormat(language).format(count)
  if (wrote) return wrote.foundAfterMs === null ? t('bases.index.wrote.later', { ms: number(wrote.ms) }) : t('bases.index.wrote', { ms: number(wrote.ms), after: number(wrote.foundAfterMs) })
  if (!found) return ''
  const { parts, questions } = found
  if (questions.asked === 0) return t('bases.index.right.empty')
  return [
    questions.ms === null ? t('bases.index.right.answered') : t('bases.index.right.ms', { ms: number(questions.ms) }),
    ...(parts === null ? [] : [t('bases.index.right.parts', { count: parts, number: number(parts) })]),
    t('bases.index.right.questions', { count: questions.found }),
  ].join(', ')
}

const OF = { files: 'bases.index.of.files', website: 'bases.index.of.website', rows: 'bases.index.of.rows' } as const satisfies Record<NonNullable<Found['of']>, TextKey>
export const ofText = ({ t }: Pick<Texts, 't'>, of: NonNullable<Found['of']>): string => inWords(t, OF, of)

/** `1,204 documents, 9,810 parts`: what the store says of it. Null: nothing. */
export function sizeText({ t, language }: Pick<Texts, 't' | 'language'>, { documents, parts }: Pick<Found, 'documents' | 'parts'>): string | null {
  const number = (count: number): string => new Intl.NumberFormat(language).format(count)
  const all = [...(documents === null ? [] : [t('bases.index.seen.documents', { count: documents, number: number(documents) })]), ...(parts === null ? [] : [t('bases.index.right.parts', { count: parts, number: number(parts) })])]
  return all.length === 0 ? null : all.join(', ')
}

const NOTES: Readonly<Record<string, TextKey>> = { own_order: 'bases.index.note.own_order', only_snippets: 'bases.index.note.only_snippets', not_one_piece: 'bases.index.note.not_one_piece', own_model: 'bases.index.note.own_model', no_fields: 'bases.index.note.no_fields' }
/** Null: the Runtime is newer than these words, and has its own. */
export const noteText = ({ t }: Pick<Texts, 't'>, code: string): string | null => (Object.hasOwn(NOTES, code) ? t(NOTES[code]!) : null)

/** Who holds what somebody may not see, and whether anybody does. */
export function rightsText({ t }: Pick<Texts, 't'>, { isPersonal, matched }: Pick<Found, 'isPersonal' | 'matched'>): { tone: PillTone; text: string } {
  if (isPersonal) return { tone: 'good', text: t('bases.index.seen.rights.there') }
  return matched.some(({ ours, field }) => ours === 'rights' && field !== null) ? { tone: 'info', text: t('bases.index.seen.rights.here') } : { tone: 'bad', text: t('bases.index.seen.rights.none') }
}

/** Where somebody looks, whatever they do with it then: a list of the indexes there says nothing about another place. */
export function placeAsked({ index: _, fields: __, rights: ___, everybody: ____, open_to_all: _____, ask_as_person: ______, model: _______, texts: ________, ...place }: Settings, secret: Readonly<Record<string, string>> | null): string {
  return inOrder([place, secret])
}
