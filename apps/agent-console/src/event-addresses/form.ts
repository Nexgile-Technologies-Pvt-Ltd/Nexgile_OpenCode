/** What a person says about an address for events, and the setting `eventAddresses.<name>` that becomes of it (docs/agents/event-addresses.md). */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Answer } from '../api/client.ts'
import { type FormChoices, usualOf } from '../choices/chosen.ts'
import { fieldOfChoice, lostNames } from '../choices/later.ts'
import type { TextKey } from '../i18n/index.ts'
import { type Draft, inputOf, missingIn, needs, takesFiles } from '../starts/input.ts'
import { wholeNumberOf } from '../ui/whole-number.ts'

export type OneAddress = Answer<'event_addresses.get'>
export type Address = OneAddress['address']
export type Choices = Answer<'event_addresses.choices'>
export type SignForm = Choices['forms'][number]['form']
export type Look = Answer<'event_addresses.look'>
type FieldSchema = ObjectData['properties'][string]

/** Where a value of the run comes from. `empty`: it is left out. */
export type Source = 'place' | 'value' | 'empty'
export interface FieldDraft {
  from: Source
  /** `body.customer.id` */
  place: string
  /** What the run gets when nothing stands there. */
  hasOr: boolean
  or: Draft | undefined
  value: Draft | undefined
}

/** Which of several connections of the area the run of an event works with: always the same one, or the one that belongs to a word of the message. */
export interface ChoiceDraft {
  by: 'key' | 'word'
  /** Empty: nobody has chosen one yet. */
  key: string
  /** `body.branch` */
  place: string
  words: ReadonlyArray<{ word: string; key: string }>
}
export const NO_WORD = { word: '', key: '' }

export interface AddressDraft {
  /** `package/workflow`, for a new one. */
  workflow: string
  title: string
  /** The title that the settings give one of a package. The page changes only that of an address that the area has made. */
  givenTitle: string
  /** Empty: nobody has chosen one yet. `access_key`: as the package says, with an access key of the area. */
  form: SignForm | 'access_key' | ''
  organization: string
  /** Of Salesforce: it signs in with a certificate, and no key stands in the address. */
  byCertificate: boolean
  certificates: string
  names: string
  header: string
  before: string
  hash: 'sha256' | 'sha512' | 'sha1'
  encoding: 'hex' | 'base64'
  signs: string
  time: string
  user: string
  /** Where the name and the id of the event stand, for a system that is not known here. */
  event: string
  id: string
  isOnly: boolean
  take: string
  /** The run gets values out of the message, and not the message itself. */
  isMapped: boolean
  fields: Readonly<Record<string, FieldDraft>>
  /** Only what the address says itself: for every other name the usual connection holds. */
  connections: Readonly<Record<string, ChoiceDraft>>
  /** Empty: the usual limit. */
  kilobytes: string
  perMinute: string
  keepDays: string
  eachEvent: boolean
  /** The secret of the area with which the other system signs. Empty: the address has its own. */
  named: string
}

type Given = { from: string; or?: unknown } | { value: unknown }
type Chosen = { key: string } | { from: string; keys: Record<string, string> }
/** As the settings file writes it. */
export interface AddressValue {
  title?: string
  sign: { form: SignForm } & Record<string, unknown>
  event?: string
  id?: string
  take?: string[]
  input?: Record<string, Given>
  connections?: Record<string, Chosen>
  most?: { kilobytes?: number; perMinute?: number }
  keepDays?: number
  case?: 'workflow' | 'each_event'
  secret?: { named: string }
}

/** The ways that no system has a name for: the message does not say where the event and its id stand. */
export const BY_HAND: readonly string[] = ['hmac', 'header', 'basic', 'certificate']
/** Whether the other system shows who it is with a secret of this address. */
export const needsSecret = ({ form, byCertificate }: Pick<AddressDraft, 'form' | 'byCertificate'>): boolean => form !== '' && form !== 'access_key' && form !== 'certificate' && !(form === 'salesforce' && byCertificate)
export const showsPlaces = ({ form, event, id }: Pick<AddressDraft, 'form' | 'event' | 'id'>): boolean => BY_HAND.includes(form) || event !== '' || id !== ''

export const emptyDraft = (form: AddressDraft['form'] = ''): AddressDraft => ({
  workflow: '', title: '', givenTitle: '', form, organization: '', byCertificate: false, certificates: '', names: '', header: '', before: '', hash: 'sha256', encoding: 'hex', signs: '', time: '', user: '', event: '', id: '',
  isOnly: false, take: '', isMapped: true, fields: {}, connections: {}, kilobytes: '', perMinute: '', keepDays: '', eachEvent: false, named: '',
})

const textOf = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
const LIST = ', '

/** What is saved, as a form. `input`: the fields of the workflow. */
export function draftOf({ address, value: given }: Pick<OneAddress, 'address' | 'value'>, input: ObjectData): AddressDraft {
  const value = given as unknown as AddressValue | null
  // with nothing said, the message itself is what the run gets
  if (!value) return { ...emptyDraft(address.form), workflow: `${address.package}/${address.workflow}`, title: address.title ?? '', isMapped: false }
  const { form, ...sign } = value.sign
  const inSalesforce = sign.certificate as { certificates?: string[]; names?: string[] } | undefined
  const { certificates = [], names = [] } = (inSalesforce ?? sign) as { certificates?: string[]; names?: string[] }
  const fields = Object.entries(value.input ?? {}).map(([name, one]): [string, FieldDraft] => {
    const schema = Object.hasOwn(input.properties, name) ? input.properties[name] : undefined
    return [name, 'value' in one ? { ...NO_FIELD, from: 'value', value: writtenOf(schema, one.value) } : { ...NO_FIELD, from: 'place', place: one.from, hasOr: one.or !== undefined, or: writtenOf(schema, one.or) }]
  })
  return {
    ...emptyDraft(form), workflow: `${address.package}/${address.workflow}`, title: address.title ?? '', givenTitle: address.isOwn ? '' : (value.title ?? ''),
    organization: textOf(sign.organization), byCertificate: inSalesforce !== undefined, certificates: certificates.map((one) => one.trim()).join('\n'), names: names.join(LIST),
    header: textOf(sign.header), before: textOf(sign.before), hash: (sign.hash as AddressDraft['hash'] | undefined) ?? 'sha256', encoding: (sign.encoding as AddressDraft['encoding'] | undefined) ?? 'hex', signs: textOf(sign.signs), time: textOf(sign.time), user: textOf(sign.user),
    event: value.event ?? '', id: value.id ?? '', isOnly: value.take !== undefined, take: (value.take ?? []).join(LIST), isMapped: value.input !== undefined, fields: Object.fromEntries(fields),
    connections: Object.fromEntries(Object.entries(value.connections ?? {}).map(([name, said]) => [name, choiceDraft(said)])),
    kilobytes: textOf(value.most?.kilobytes), perMinute: textOf(value.most?.perMinute), keepDays: textOf(value.keepDays), eachEvent: value.case === 'each_event', named: value.secret?.named ?? '',
  }
}

const choiceDraft = (said: Chosen): ChoiceDraft => ('key' in said ? { by: 'key', key: said.key, place: '', words: [NO_WORD] } : { by: 'word', key: '', place: said.from, words: Object.entries(said.keys).map(([word, key]) => ({ word, key })) })

export const NO_FIELD: FieldDraft = { from: 'empty', place: '', hasOr: false, or: undefined, value: undefined }
/** A field that nobody has said anything about. One that the workflow needs waits for a place. */
export const fieldDraft = (name: string, input: ObjectData): FieldDraft => ({ ...NO_FIELD, from: needs(input, name) ? 'place' : 'empty' })
/** Nobody writes the number of a file down. */
export const canWrite = (schema: FieldSchema): boolean => !takesFiles(schema)

/** A value that is saved, as somebody would write it into the form. */
function writtenOf(schema: FieldSchema | undefined, value: unknown): Draft | undefined {
  if (value === null || value === undefined) return undefined
  if (Array.isArray(value)) return value.map((one) => writtenOf(schema?.type === 'array' ? schema.items : undefined, one))
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, writtenOf(schema?.type === 'object' ? schema.properties[name] : undefined, one)]))
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'string' && schema?.type === 'string' && schema.format === 'date-time' && !Number.isNaN(Date.parse(value))) return localOf(new Date(value))
  return String(value)
}
/** The field of the browser shows a moment in the time of the person, without a zone. */
const localOf = (at: Date): string => new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/** What is wrong, by its place: `workflow`, `title`, `sign.form`, `sign.header`, `event`, `take`, `most.perMinute`, `connections.supplier`, `connections.supplier.from`, `connections.supplier.keys`, and `input.order` for a value of the run. */
export type Problems = ReadonlyMap<string, TextKey>
export interface Read {
  /** What is saved. Null: it says nothing else than the package, so there is nothing to keep. */
  value: AddressValue | null
  /** What the form can say by itself. With one of them, nothing is saved. */
  problems: Problems
}

const listOf = (text: string): string[] => [...new Set(text.split(/[,\n]/).map((one) => one.trim()).filter((one) => one !== ''))]
export const certificatesOf = (text: string): string[] => text.split(/(?<=-----END CERTIFICATE-----)/).map((one) => one.trim()).filter((one) => one !== '')

/** `isOwn`: the area has made it, or makes it now. `choices`: what its workflow has to choose. */
export function read(draft: AddressDraft, input: ObjectData, isOwn: boolean, choices: readonly FormChoices[] = []): Read {
  const problems = new Map<string, TextKey>()
  const title = draft.title.trim()
  if (isOwn && draft.workflow === '') problems.set('workflow', 'addresses.form.workflow.missing')
  if (isOwn && title === '') problems.set('title', 'addresses.form.title.missing')
  const sign = signOf(draft, problems)
  const shown = showsPlaces(draft)
  const event = shown ? draft.event.trim() : ''
  const id = shown ? draft.id.trim() : ''
  const take = draft.isOnly ? listOf(draft.take) : []
  if (draft.isOnly && take.length === 0) problems.set('take', 'addresses.form.take.missing')
  if (draft.isOnly && event === '' && BY_HAND.includes(draft.form)) problems.set('event', 'addresses.form.event.missing')
  const number = (place: 'most.kilobytes' | 'most.perMinute' | 'keepDays', text: string, least: number): number | undefined => {
    if (text.trim() === '') return undefined
    const value = wholeNumberOf(text)
    if (value !== null && value >= least) return value
    problems.set(place, 'addresses.form.number.wrong')
    return undefined
  }
  const kilobytes = number('most.kilobytes', draft.kilobytes, 1)
  const perMinute = number('most.perMinute', draft.perMinute, 1)
  const keepDays = number('keepDays', draft.keepDays, 0)
  const fields = draft.isMapped ? fieldsOf(draft, input, problems) : {}
  const connections = connectionsOf(draft, choices, problems)

  const rest = {
    ...(isOwn ? { title } : draft.givenTitle !== '' && { title: draft.givenTitle }),
    ...(event !== '' && { event }), ...(id !== '' && { id }), ...(take.length > 0 && { take }),
    ...(draft.isMapped && { input: fields }),
    ...(Object.keys(connections).length > 0 && { connections }),
    ...((kilobytes !== undefined || perMinute !== undefined) && { most: { ...(kilobytes !== undefined && { kilobytes }), ...(perMinute !== undefined && { perMinute }) } }),
    ...(keepDays !== undefined && { keepDays }),
    ...(isOwn && draft.eachEvent && { case: 'each_event' as const }),
    ...(draft.named !== '' && needsSecret(draft) && { secret: { named: draft.named } }),
  }
  if (!isOwn) {
    const isAsPackage = Object.keys(rest).length === 0 && (draft.form === 'standard' || draft.form === 'access_key')
    if (isAsPackage) return { value: null, problems }
    if (draft.form === 'access_key') problems.set('sign.form', 'addresses.form.sign.notWithKey')
  }
  return { value: { sign, ...rest }, problems }
}

function signOf(draft: AddressDraft, problems: Map<string, TextKey>): AddressValue['sign'] {
  const { form } = draft
  if (form === '' || form === 'access_key') {
    if (form === '') problems.set('sign.form', 'addresses.form.sign.missing')
    return { form: 'standard' }
  }
  const text = (place: 'organization' | 'header' | 'user', missing: TextKey): string => {
    const written = draft[place].trim()
    if (written === '') problems.set(`sign.${place}`, missing)
    return written
  }
  const certificate = (at: string): Record<string, unknown> => {
    const certificates = certificatesOf(draft.certificates)
    const names = listOf(draft.names)
    if (certificates.length === 0) problems.set(`${at}certificates`, 'addresses.form.certificates.missing')
    return { certificates, ...(names.length > 0 && { names }) }
  }
  switch (form) {
    case 'salesforce': return { form, organization: text('organization', 'addresses.form.organization.missing'), ...(draft.byCertificate && { certificate: certificate('sign.certificate.') }) }
    case 'certificate': return { form, ...certificate('sign.') }
    case 'basic': return { form, user: text('user', 'addresses.form.user.missing') }
    case 'header': return { form, header: text('header', 'addresses.form.header.missing').toLowerCase(), ...(draft.before !== '' && { before: draft.before }) }
    case 'hmac': return {
      form, header: text('header', 'addresses.form.header.missing').toLowerCase(), ...(draft.hash !== 'sha256' && { hash: draft.hash }), ...(draft.encoding !== 'hex' && { encoding: draft.encoding }),
      ...(draft.before !== '' && { before: draft.before }), ...(draft.signs.trim() !== '' && { signs: draft.signs.trim() }), ...(draft.time.trim() !== '' && { time: draft.time.trim() }),
    }
    default: return { form }
  }
}

function connectionsOf({ connections }: AddressDraft, choices: readonly FormChoices[], problems: Map<string, TextKey>): Record<string, Chosen> {
  const usual = usualOf(choices)
  const said: Record<string, Chosen> = {}
  const isThere = (name: string, key: string): boolean => choices.find((one) => one.name === name)?.choices.some((one) => one.key === key) ?? false
  for (const { name } of choices) {
    const at = fieldOfChoice(name)
    const draft = connections[name]
    if (!draft) {
      if (usual[name] === undefined) problems.set(at, 'starts.form.choice.missing')
      continue
    }
    if (draft.by === 'key') {
      if (!isThere(name, draft.key)) problems.set(at, draft.key === '' ? 'starts.form.choice.missing' : 'starts.form.choice.wrong')
      if (draft.key !== '') said[name] = { key: draft.key }
      continue
    }
    const place = draft.place.trim()
    if (place === '') problems.set(`${at}.from`, 'addresses.form.place.missing')
    const written = wordsOf(draft)
    if (written.length === 0) problems.set(`${at}.keys`, 'addresses.choice.words.missing')
    else if (new Set(written.map(({ word }) => word)).size < written.length) problems.set(`${at}.keys`, 'addresses.choice.words.twice')
    else if (written.some(({ word, key }) => word === '' || !isThere(name, key))) problems.set(`${at}.keys`, 'addresses.choice.words.half')
    said[name] = { from: place, keys: Object.fromEntries(written.map(({ word, key }) => [word, key])) }
  }
  // a name that the workflow does not have any more stays until somebody takes it out: the Runtime says what is wrong with it
  for (const name of lostNames(choices, connections)) said[name] = connections[name]!.by === 'key' ? { key: connections[name]!.key } : { from: connections[name]!.place, keys: Object.fromEntries(connections[name]!.words.map(({ word, key }) => [word, key])) }
  return said
}
/** The lines in which something stands. */
export const wordsOf = ({ words }: Pick<ChoiceDraft, 'words'>): Array<{ word: string; key: string }> => words.map(({ word, key }) => ({ word: word.trim(), key })).filter(({ word, key }) => word !== '' || key !== '')

function fieldsOf({ fields }: AddressDraft, input: ObjectData, problems: Map<string, TextKey>): NonNullable<AddressValue['input']> {
  const found: NonNullable<AddressValue['input']> = {}
  const written = (name: string, draft: Draft | undefined): { value: unknown } | null => {
    const schema = input.properties[name]!
    // nothing written into a text is an empty text: it says "nothing", and that is what somebody wants there
    if (schema.type === 'string' && !schema.enum && schema.format === undefined && (draft ?? '') === '' && (schema.minLength ?? 0) === 0) return { value: '' }
    const made = inputOf({ ...input, properties: { [name]: schema }, required: [name] }, { [name]: draft })
    for (const place of made.unclear) problems.set(`input.${place}`, 'inbox.field.unclear')
    if (made.unclear.length > 0) return null
    const missing = missingIn(schema, made.input[name], name)
    for (const place of missing) problems.set(`input.${place}`, 'starts.field.missing')
    return missing.length === 0 ? { value: made.input[name] } : null
  }
  for (const name of Object.keys(input.properties)) {
    const { from, place, hasOr, or, value } = fields[name] ?? fieldDraft(name, input)
    if (from === 'empty') {
      if (needs(input, name)) problems.set(`input.${name}`, 'addresses.form.place.missing')
      continue
    }
    if (from === 'value') {
      const one = written(name, value)
      if (one) found[name] = one
      continue
    }
    if (place.trim() === '') {
      problems.set(`input.${name}`, 'addresses.form.place.missing')
      continue
    }
    const other = hasOr ? written(name, or) : null
    found[name] = { from: place.trim(), ...(other && { or: other.value }) }
  }
  return found
}

/** The place in the form of a field that the Runtime names: `value.sign.certificates.0`, `input.order.from`. */
export function placeOf(field: string): string {
  const [first = '', ...rest] = field.replace(/^value\.?/, '').split('.')
  if (first === '') return 'workflow'
  if (first === 'sign') return ['sign', ...(rest.length === 0 ? ['form'] : rest.filter((part) => !/^\d+$/.test(part)))].join('.')
  if (first === 'take') return 'take'
  // a word can have points in it, so what is wrong with one stands at the words
  if (first === 'connections') return ['connections', rest[0], rest[1] === 'keys' || rest[1] === 'from' ? rest[1] : undefined].filter(Boolean).join('.')
  // `input.order.value` is the field `order`, and `input.papers.value.0` its first row
  if (first === 'input') return ['input', rest[0], ...rest.slice(1).filter((part, at) => at > 0 || !['value', 'or', 'from'].includes(part))].filter(Boolean).join('.')
  return [first, ...rest].join('.')
}

/** Whether both drafts would keep the same. */
export const isSame = (a: AddressDraft, b: AddressDraft, input: ObjectData, isOwn: boolean, choices: readonly FormChoices[] = []): boolean => {
  const whole = (draft: AddressDraft): string => {
    const { value, problems } = read(draft, input, isOwn, choices)
    // of what is not right yet, the words themselves
    return JSON.stringify([value && sorted(value), problems.size > 0 ? draft : null])
  }
  return whole(a) === whole(b)
}
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, sorted(one)])) : value
