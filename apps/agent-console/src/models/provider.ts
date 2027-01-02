/**
 * What a person fills in for a connection to models, and what the settings have for it (docs/agents/models.md). The Runtime holds the value to its own
 * rules once more: here stands only what helps to fill in the form. `scripts/__tests__/model-provider-page.test.ts` holds the two beside each other.
 */
import { isMaker, makerOf, type MakerId } from '@nexgile/agent-spec/model-makers'
import { wholeNumberOf } from '../ui/whole-number.ts'

export const PROVIDERS = ['azure-openai', 'google-vertex', 'amazon-bedrock', 'anthropic', 'openai-compatible', 'google-gemini'] as const
export type Provider = (typeof PROVIDERS)[number]
/** Those that somebody fills in by hand. The makers that are ready to choose have a page of their own (BLD-1). */
export const BY_HAND = PROVIDERS.filter((kind): kind is Exclude<Provider, 'google-gemini'> => kind !== 'google-gemini')
export const isProvider = (kind: string): kind is Provider => (PROVIDERS as readonly string[]).includes(kind)

/** `machine`: as who the program is in the cloud, without a key. `client`: as a program that the cloud knows, with its secret. */
export type Way = 'key' | 'machine' | 'client' | 'none'
/** The one that asks for the least comes first where a form begins. */
export const WAYS: Readonly<Record<Provider, readonly Way[]>> = {
  'azure-openai': ['key', 'machine', 'client'],
  'google-vertex': ['client', 'machine'],
  'amazon-bedrock': ['key', 'client', 'machine'],
  anthropic: ['key'],
  'openai-compatible': ['key', 'none'],
  'google-gemini': ['key'],
}
const BEGINS_WITH: Readonly<Record<Provider, Way>> = { 'azure-openai': 'machine', 'google-vertex': 'client', 'amazon-bedrock': 'key', anthropic: 'key', 'openai-compatible': 'key', 'google-gemini': 'key' }

export type FieldName =
  | 'address' | 'project' | 'location' | 'region'
  | 'identity' | 'tenant' | 'clientId' | 'proof' | 'isLocked' | 'isTemporary'
  | 'labels' | 'api' | 'apiVersion' | 'signInAddress' | 'audience' | 'firstAnswerWithin' | 'nextPieceWithin'
export interface Draft {
  kind: Provider
  way: Way
  /** As they are written. What is empty or missing is as usual. */
  fields: Readonly<Partial<Record<FieldName, string>>>
  /** The secrets of the area that stand for parts of its sign-in, by the names of these parts. The others are its own. */
  named?: Readonly<Partial<Record<string, string>>>
  /** Who makes the models, where that is one of the makers that are ready to choose and answer in the form of OpenAI. */
  maker?: MakerId
}
/** The one of them, whatever kind it has. */
export const makerOfDraft = ({ kind, maker }: Pick<Draft, 'kind' | 'maker'>): MakerId | null => (kind === 'google-gemini' ? 'google-gemini' : (maker ?? null))
export const YES = 'yes'

export interface FormField {
  name: FieldName
  isRequired?: true
  /** One of these. The first one is the usual one. */
  choices?: readonly string[]
  /** A box to tick. */
  isYes?: true
  /** Shown in an empty field. */
  usual?: string
}
type OfDraft = Pick<Draft, 'kind' | 'way' | 'fields' | 'named' | 'maker'>

/** Where it leads. */
export function placeFields({ kind, maker }: Pick<Draft, 'kind' | 'maker'>): FormField[] {
  const whose = makerOfDraft({ kind, ...(maker && { maker }) })
  // the Runtime knows where a maker is
  if (whose) return [{ name: 'address', usual: usualAddress(whose) }]
  if (kind === 'google-vertex') return [{ name: 'project', isRequired: true }, { name: 'location', isRequired: true }]
  if (kind === 'amazon-bedrock') return [{ name: 'region', isRequired: true }]
  return kind === 'anthropic' ? [] : [{ name: 'address', isRequired: true }]
}
export const usualAddress = (maker: MakerId): string => makerOf(maker).addresses.find(({ address }) => address !== null)!.address!
/** What its way to sign in asks for, without the secrets. */
export function wayFields({ kind, way, fields }: OfDraft): FormField[] {
  if (kind === 'azure-openai' && way === 'machine') return [{ name: 'identity' }]
  if (kind === 'azure-openai' && way === 'client') return [{ name: 'tenant', isRequired: true }, { name: 'clientId', isRequired: true }, { name: 'proof', choices: ['secret', 'certificate'] }, ...(fields.proof === 'certificate' ? [{ name: 'isLocked', isYes: true } as const] : [])]
  return kind === 'amazon-bedrock' && way === 'client' ? [{ name: 'isTemporary', isYes: true }] : []
}
/** What only some need. */
export function moreFields({ kind, way, fields, maker }: OfDraft): FormField[] {
  const ofKind: FormField[] =
    kind === 'azure-openai'
      ? [
          { name: 'api', choices: ['responses', 'chat', 'messages'] },
          ...((fields.api ?? '') === '' || fields.api === 'responses' ? [{ name: 'apiVersion', usual: 'v1' } as const] : []),
          ...(way === 'key' ? [] : [{ name: 'signInAddress' } as const]),
          ...(way === 'client' ? [{ name: 'audience' } as const] : []),
        ]
      : kind === 'openai-compatible'
        ? [{ name: 'api', choices: maker && makerOf(maker).api === 'responses' ? ['responses', 'chat'] : ['chat', 'responses'] }]
        : kind === 'google-gemini'
          ? []
          : [{ name: 'address' }]
  return [...ofKind, { name: 'firstAnswerWithin', usual: '120' }, { name: 'nextPieceWithin', usual: '120' }]
}
/** Of every one. It stands beside the place: agents ask for it. */
const LABELS: FormField = { name: 'labels' }
export const fieldsOf = (draft: OfDraft): FormField[] => [...placeFields(draft), LABELS, ...wayFields(draft), ...moreFields(draft)]

export type PartName = 'key' | 'secret' | 'certificate' | 'password' | 'accessKeyId' | 'secretAccessKey' | 'sessionToken' | 'serviceAccount'
/** A file, or more than one line. */
export const isLong = (part: string): boolean => part === 'certificate' || part === 'serviceAccount'
/** The secrets that it needs. An administrator gives all of them together. */
export function partsOf({ kind, way, fields }: OfDraft): PartName[] {
  if (way === 'key') return ['key']
  if (way !== 'client') return []
  if (kind === 'google-vertex') return ['serviceAccount']
  if (kind === 'amazon-bedrock') return ['accessKeyId', 'secretAccessKey', ...(fields.isTemporary === YES ? ['sessionToken' as const] : [])]
  return fields.proof === 'certificate' ? ['certificate', ...(fields.isLocked === YES ? ['password' as const] : [])] : ['secret']
}

/** The parts that somebody types here: those for which no secret of the area stands. */
export const ownPartsOf = (draft: OfDraft): PartName[] => partsOf(draft).filter((part) => draft.named?.[part] === undefined)

/** What stands in the settings in the place of a secret that an administrator gives. */
const STORED = 'stored'
type Values = Readonly<Record<string, unknown>>

/** As the settings file writes it. What is as usual is left out. */
export function valueOf(draft: Draft): Values {
  const { kind, way } = draft
  const shown = new Set(fieldsOf(draft).map(({ name }) => name))
  const text = (name: FieldName): string => (shown.has(name) ? (draft.fields[name] ?? '').trim() : '')
  const said = (...names: FieldName[]): Values => Object.fromEntries(names.flatMap((name) => (text(name) === '' ? [] : [[name, text(name)]])))
  const secretOf = (part: PartName): unknown => (draft.named?.[part] === undefined ? STORED : { named: draft.named[part] })
  const stored = Object.fromEntries(partsOf(draft).map((part) => [part, secretOf(part)]))
  const numbers = (['firstAnswerWithin', 'nextPieceWithin'] as const).flatMap((name) => (text(name) === '' || text(name) === '120' ? [] : [[name, wholeNumberOf(text(name))]]))
  const labels = labelsIn(text('labels'))
  const access = kind === 'azure-openai' ? (way === 'machine' ? (text('identity') === '' ? 'machine' : { identity: text('identity') }) : { ...said('tenant', 'clientId'), ...stored }) : way === 'machine' ? 'machine' : stored
  const signIn = kind === 'openai-compatible' || kind === 'google-gemini' || kind === 'anthropic' || (kind === 'azure-openai' && way === 'key') ? { key: way === 'none' ? 'none' : secretOf('key') } : { access }
  const usual = fieldsOf(draft).flatMap(({ name, choices, usual }) => (text(name) !== '' && text(name) === (usual ?? choices?.[0]) ? [name] : []))
  const others = Object.fromEntries(Object.entries(said('address', 'project', 'location', 'region', 'api', 'apiVersion', 'signInAddress', 'audience')).filter(([name]) => !usual.includes(name as FieldName)))
  return { kind, ...(kind === 'openai-compatible' && draft.maker && { maker: draft.maker }), ...others, ...signIn, ...(labels.length > 0 && { labels }), ...Object.fromEntries(numbers) }
}

export function draftOf(value: Values): Draft {
  const kind = value.kind as Provider
  const access = value.access as string | Values | undefined
  const inside: Values = typeof access === 'object' ? access : {}
  const isMachine = access === 'machine' || 'identity' in inside
  const way: Way = value.key === 'none' ? 'none' : value.key !== undefined || 'key' in inside ? 'key' : isMachine ? 'machine' : 'client'
  const texts = { ...value, ...inside }
  const names = ['address', 'project', 'location', 'region', 'api', 'apiVersion', 'signInAddress', 'audience', 'firstAnswerWithin', 'nextPieceWithin', 'identity', 'tenant', 'clientId'] as const
  const fields: Draft['fields'] = {
    ...Object.fromEntries(names.flatMap((name) => (texts[name as keyof typeof texts] === undefined ? [] : [[name, String(texts[name as keyof typeof texts])]]))),
    ...(Array.isArray(value.labels) && value.labels.length > 0 && { labels: value.labels.join(', ') }),
    ...('certificate' in inside && { proof: 'certificate' }),
    ...('password' in inside && { isLocked: YES }),
    ...('sessionToken' in inside && { isTemporary: YES }),
  }
  const whose = kind === 'openai-compatible' && typeof value.maker === 'string' && isMaker(value.maker) ? { maker: value.maker } : {}
  const usual = Object.fromEntries(fieldsOf({ kind, way, fields, ...whose }).map((field) => [field.name, field.usual ?? field.choices?.[0]]))
  const named = Object.fromEntries(partsOf({ kind, way, fields }).flatMap((part) => namedIn(texts[part as keyof typeof texts]).map((name) => [part, name])))
  return { kind, way, ...whose, fields: Object.fromEntries(Object.entries(fields).filter(([name, text]) => text !== usual[name])), ...(Object.keys(named).length > 0 && { named }) }
}
const namedIn = (place: unknown): string[] => (typeof place === 'object' && place !== null && 'named' in place && typeof place.named === 'string' ? [place.named] : [])
/** With another secret of the area for this part. Null: it gets its own. */
export function withNamed(draft: Draft, part: string, name: string | null): Draft {
  const { [part]: _, ...others } = draft.named ?? {}
  return { ...draft, named: name === null ? others : { ...others, [part]: name } }
}
export const emptyDraft = (kind: Provider): Draft => ({ kind, way: BEGINS_WITH[kind], fields: {} })

/** `eu, no-training`: with commas, spaces or lines between them. */
export const labelsIn = (text: string): string[] => text.split(/[\s,;]+/).filter((label) => label !== '')

const inOrder = (value: unknown): unknown => (Array.isArray(value) ? value.map(inOrder) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([name, inner]) => [name, inOrder(inner)])) : value)
const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(inOrder(one)) === JSON.stringify(inOrder(other))
export const isSameDraft = (one: Draft, other: Draft): boolean => isSame(valueOf(one), valueOf(other))
const pick = (value: Values, names: readonly string[]): unknown[] => names.map((name) => value[name] ?? null)

/** Where the texts of runs go. Another administrator agrees before that is another place, and the key goes with the one before. */
export const leadsElsewhere = (from: Draft, to: Draft): boolean => !isSame(pick(valueOf(from), ['kind', 'address', 'region', 'project', 'location']), pick(valueOf(to), ['kind', 'address', 'region', 'project', 'location']))
/** Labels are a promise about where the data goes, so another administrator agrees to a new one. */
export const newLabels = (from: Draft, to: Draft): string[] => labelsIn(to.fields.labels ?? '').filter((label) => !labelsIn(from.fields.labels ?? '').includes(label))
/** What is kept was given for one client. As another one, it needs another secret. */
export const signsInOtherwise = (from: Draft, to: Draft): boolean => !isSame(pick(valueOf(from), ['key', 'access', 'signInAddress']), pick(valueOf(to), ['key', 'access', 'signInAddress']))

export const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
export type Problem = 'missing' | 'address' | 'seconds' | 'region' | 'location' | 'project' | 'word' | 'labels'
const FORMS: Partial<Record<FieldName, [RegExp, Problem]>> = {
  region: [/^[a-z]{2}(-[a-z]+)+-\d$/, 'region'],
  location: [/^[a-z]+(-[a-z]+\d+)?$/, 'location'],
  project: [/^[a-z][a-z0-9.:-]{3,99}$/, 'project'],
  tenant: [/^\S{1,500}$/, 'word'],
  clientId: [/^\S{1,500}$/, 'word'],
  identity: [/^\S{1,500}$/, 'word'],
}
const ADDRESSES: readonly FieldName[] = ['address', 'signInAddress', 'audience']

/** What can be said about it without the Runtime, by the name of its field. */
export function problemsOf(draft: Draft): Map<FieldName, Problem> {
  const found = new Map<FieldName, Problem>()
  for (const { name, isRequired } of fieldsOf(draft)) {
    const text = (draft.fields[name] ?? '').trim()
    if (text === '') {
      if (isRequired) found.set(name, 'missing')
      continue
    }
    const problem = problemOf(name, text)
    if (problem) found.set(name, problem)
  }
  return found
}
function problemOf(name: FieldName, text: string): Problem | null {
  const form = FORMS[name]
  if (form) return form[0].test(text) ? null : form[1]
  if (ADDRESSES.includes(name)) {
    const url = URL.parse(text)
    if (!url || !/^https?:$/.test(url.protocol) || /[?#]/.test(text) || url.username !== '' || url.password !== '') return 'address'
    return null
  }
  if (name === 'firstAnswerWithin' || name === 'nextPieceWithin') {
    const seconds = wholeNumberOf(text) ?? 0
    return seconds >= 1 && seconds <= 3600 ? null : 'seconds'
  }
  if (name !== 'labels') return null
  const labels = labelsIn(text)
  return labels.length <= 20 && new Set(labels).size === labels.length && labels.every((label) => NAME.test(label)) ? null : 'labels'
}

/** At which field of the form stands what the Runtime says about `value.access.tenant` or `keys.key`? Null: at none that is shown. */
export function placeOf(draft: Draft, path: string): string | null {
  const [root, ...steps] = path.split('.')
  if (root === 'keys') return steps.length === 1 && (partsOf(draft) as string[]).includes(steps[0]!) ? `keys.${steps[0]}` : null
  if (root !== 'value') return null
  const names = new Set<string>(fieldsOf(draft).map(({ name }) => name))
  const field = steps.find((step) => names.has(step))
  if (field) return field
  return steps[0] === 'access' || steps[0] === 'key' ? 'way' : steps[0] === 'kind' ? 'kind' : null
}
