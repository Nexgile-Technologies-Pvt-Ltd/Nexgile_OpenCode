/**
 * From a description of a service to drafts for the business map: its objects, its reads and its actions (ONT-3).
 *
 * A description says what can be called. It does not say what may be repeated, what cannot be undone, or who has to say yes. So a draft of
 * an action is as careful as it can be: final, a yes for every call, the smallest limit. Everything that the file does not prove is a guess
 * with its reason or a question, beside the draft (`Find.open`). No model reads the file: its texts are data.
 */
import { checkExpression, typeOfData, whyNotInto } from '@nexgile/agent-spec/expr'
import { PACKAGE_LIMITS, type DataSchema, type NeededApproval, type ObjectData, type Source, type Validity } from '@nexgile/agent-spec/schema'
import { byRisk, canonicalText, freeId, idFrom, textDigest, type Find, type OpenPoint, type Risk } from '../entry/index.ts'
import { speaksToModel } from '../orders.ts'
import { looksPersonal } from '../from-sql/personal.ts'
import { keptsIn, withKept } from '../columns/kept.ts'
import { taxesIn, withTaxes } from '../columns/tax.ts'
import { unitsIn, withUnits } from '../columns/units.ts'
import type { FileKind } from '../kinds.ts'
import { field, fieldsOf, listOf, partOf, readApiFile, textOf, type ApiFile, type FileForm, type FileRefusal } from './file.ts'
import { cleanProse, type TakenOut } from './requests.ts'
import { answerOf, Calls, operationsOf, ownNameOf, partsOf, routeOf, type ApiOperation, type Operation, type ReadyCall } from './operations.ts'
import { isFile } from './files.ts'
import { linksBetween, type NameReason, type ThingLink, type UnclearField } from './links.ts'
import { pointOfCall, pointsOfNotes } from './points.ts'
import { findsBy, recordsOf, schemaName, thingInName, thingOf, type ApiRecord, type Records } from './records.ts'
import { isMoneyName, type Note } from './shapes.ts'
import { AFTER_DELETE, changingWord, isBankField, isRightsField, looksLikeSearch, oppositesOf, saysDone, SETS_FIELDS, sortOf, TURNS_PAGES, WAYS_BACK, type Sort } from './signs.ts'
import { agree, cleanLine, cleanText, sayNames, singular, wordsOf } from './words.ts'

/** Of a file with more operations nothing is drafted until a person chose. */
export const MOST_WITHOUT_CHOICE = 200
/** The most reads and the most actions of one choice: more do not fit into a package. */
export const MOST_CHOSEN = PACKAGE_LIMITS.entries

export interface FromOpenApi {
  /** The text of the file: JSON, YAML or XML. */
  text: string
  /** How the map names this source: `ledgerly`. The watch finds the file by it again. */
  ref: string
  /** The connection through which the service is called: a name in `connections.yaml`. */
  connection: string
  /** When the file was read, as a moment with its zone. */
  readAt: string
  /** What a person chose from the list of operations: their places, or all. Needed for a file with more than 200. */
  choose?: 'all' | readonly string[]
  /** What the person already said for all of these entries. Without it, it is asked. */
  owner?: string
  valid?: Validity
  approval?: Pick<NeededApproval, 'by' | 'deadline' | 'stand_in'>
  /** Calls can take files and give them. Without it, an operation with a file is left out. */
  files?: boolean
}

export type LeftOutCode = 'deprecated' | 'sign_in' | 'body_not_json' | 'answer_not_json' | 'soap_form' | 'bad_path' | 'other_method' | 'missing_part' | 'not_in_the_file'
/** An operation that became no draft, and why. */
export interface LeftOut { place: string; title: string; code: LeftOutCode; text: string }

/** What a person looks at before they choose an operation. `bad`: it could hurt. `care`: somebody has to think about it. */
export interface Look {
  code:
    /** A read: it changes nothing, only its name says so, its name says that it changes something, its answer comes in pages, or as a list of any length. */
    | 'only_reads' | 'reads_by_name' | 'may_change' | 'pages' | 'no_limit'
    /** An action: the same call twice happens once, or it could happen twice. */
    | 'same_key' | 'no_key'
    /** Nothing takes it back, the file has no way back, or `way_back` says which operation looks like it. */
    | 'final' | 'no_way_back' | 'way_back'
    /** An amount without a highest one, where money goes, who may do what. */
    | 'no_highest_amount' | 'bank_account' | 'rights'
  level: 'good' | 'care' | 'bad'
  /** Of `pages`, how many are on one. Of `way_back`, the place of the other operation. */
  value?: number | string
}
/** An operation in the list from which a person chooses, with what to look at. `cannot`: why it can be no entry. */
export interface OperationToChoose extends Operation { looks: Look[]; cannot: { code: LeftOutCode; text: string } | null }

/** What the file says about the service as a whole. */
export interface ServiceInFile {
  title: string | null
  form: FileForm
  /** Of OpenAPI. Null for the others. */
  version: string | null
  addresses: string[]
  /**
   * The names of what the service wants to know who calls: `X-Api-Key`. Never a value. `clientCredentials`: a sign-in that no person can use.
   * With SOAP it can stand in the message (`soap`), and a certificate belongs to the line (`tls`).
   */
  signIn: { in: string; name: string }[]
  /** Secrets that stood in examples and are gone. */
  taken: TakenOut[]
}

/** A point with the entry that it is about, for one list over all drafts. */
export type EntryPoint = OpenPoint & { entry: { kind: FileKind; id: string; title: string } | null }

export interface OpenApiDrafts {
  ok: true
  /** `openapi`: the version of the file. Null for a Postman collection and for cURL commands. */
  service: { title: string; version: string | null; openapi: string | null; addresses: string[] }
  /** Secrets that stood in examples of calls and are in no draft: where, and under which name. */
  taken: TakenOut[]
  /** For `mergeDrafts`: objects, links, reads, actions. */
  finds: Find[]
  /** Everything that is open, the highest risk first. What concerns the whole service comes with `entry: null`. */
  open: EntryPoint[]
  leftOut: LeftOut[]
  counts: { operations: number; chosen: number; objects: number; links: number; reads: number; actions: number }
}

export type OpenApiRefusal = { ok: false; code: FileRefusal | 'choose_first' | 'too_many_chosen' | 'nothing_there'; message: string; operations?: Operation[] }

const shown = ({ place, method, path, title, group, becomes, deprecated }: ApiOperation): Operation => ({ place, method, path, title, group, becomes, deprecated })

/** The list from which a person chooses. */
export function operationsIn(text: string, { files = false }: Pick<FromOpenApi, 'files'> = {}): { ok: true; operations: Operation[] } | OpenApiRefusal {
  const read = readApiFile(text, files)
  return read.ok ? { ok: true, operations: operationsOf(read.file).operations.map(shown) } : read
}

function isOnlyForPrograms(flows: unknown): boolean {
  const names = Object.keys(fieldsOf(flows) ?? {})
  return names.length === 1 && names[0] === 'clientCredentials'
}

/** The same list with what to look at, and what the file says about the service. It takes longer, because each call is made once. */
export function serviceIn(text: string, { files = false }: Pick<FromOpenApi, 'files'> = {}): { ok: true; service: ServiceInFile; operations: OperationToChoose[]; missing: { path: string; text: string }[] } | OpenApiRefusal {
  const read = readApiFile(text, files)
  if (!read.ok) return read
  const { file } = read
  const { operations, missing } = operationsOf(file)
  if (operations.length === 0 && missing.length === 0) return NOTHING_THERE
  const drafts = new Drafts(file, operations, { text: '', ref: '', connection: '', readAt: '', files })
  const signIn = Object.values(fieldsOf(field(field(file.root, 'components'), 'securitySchemes')) ?? {}).flatMap((value) => {
    const part = partOf(file.root, value)
    if (!part.ok) return []
    const [type, name] = [textOf(field(part.part, 'type')), cleanLine(field(part.part, 'name'), 100)]
    return type === 'apiKey' && name !== undefined ? [{ in: textOf(field(part.part, 'in')) ?? 'header', name }] : type === 'http' ? [{ in: 'http', name: (textOf(field(part.part, 'scheme')) ?? 'basic').toLowerCase().slice(0, 40) }] : type === 'mutualTLS' ? [{ in: 'tls', name: 'certificate' }] : type === 'oauth2' || type === 'openIdConnect' ? [{ in: 'oauth2', name: isOnlyForPrograms(field(part.part, 'flows')) ? 'clientCredentials' : 'oauth2' }] : []
  })
  return {
    ok: true, missing,
    service: { title: cleanLine(field(field(file.root, 'info'), 'title'), PACKAGE_LIMITS.title) ?? null, form: file.form, version: file.form === 'openapi' ? file.version : null, addresses: addressesOf(file), signIn: signIn.filter((one, index) => signIn.findIndex((other) => other.in === one.in && other.name === one.name) === index).slice(0, 20), taken: file.taken },
    operations: operations.map((operation) => ({ ...shown(operation), ...drafts.lookAt(operation) })),
  }
}
const NOTHING_THERE: OpenApiRefusal = { ok: false, code: 'nothing_there', message: 'This file describes no operation.' }
const addressesOf = ({ root }: ApiFile): string[] => listOf(field(root, 'servers')).flatMap((server) => cleanLine(field(server, 'url'), 500) ?? []).slice(0, 20)

/** Drafts for the operations of an OpenAPI file, a Postman collection or cURL commands. The same file and the same choice give the same result. */
export async function draftFromOpenApi(input: FromOpenApi): Promise<OpenApiDrafts | OpenApiRefusal> {
  const read = readApiFile(input.text, input.files)
  if (!read.ok) return read
  const { operations, missing } = operationsOf(read.file)
  const possible = operations.filter(({ becomes, deprecated }) => becomes !== null && !deprecated)
  if (operations.length === 0 && missing.length === 0) return NOTHING_THERE
  if (input.choose === undefined && possible.length > MOST_WITHOUT_CHOICE) {
    return { ok: false, code: 'choose_first', message: `This file has ${possible.length} operations. Choose those that agents need: nobody can look at so many drafts.`, operations: operations.map(shown) }
  }
  const wanted = typeof input.choose === 'object' ? new Set(input.choose) : null
  const chosen = wanted ? operations.filter(({ place }) => wanted.has(place)) : operations
  for (const kind of ['read', 'action'] as const) {
    const count = chosen.filter(({ becomes, deprecated }) => becomes === kind && !deprecated).length
    if (count > MOST_CHOSEN) return { ok: false, code: 'too_many_chosen', message: `${count} ${kind}s were chosen. A package holds at most ${MOST_CHOSEN}.`, operations: operations.map(shown) }
  }

  const leftOut: LeftOut[] = missing.map(({ path, text }) => ({ place: path, title: path, code: 'missing_part', text }))
  if (wanted) for (const place of wanted) if (!operations.some((one) => one.place === place)) leftOut.push({ place, title: place, code: 'not_in_the_file', text: 'This operation is not in the file.' })
  const drafts = new Drafts(read.file, operations, input)
  for (const operation of chosen) { const why = drafts.take(operation); if (why) leftOut.push({ place: operation.place, title: operation.title, ...why }) }
  return await drafts.result(leftOut, chosen.length)
}

/** The last word of a field that names one thing: "OrderNo". */
const NAMES_ONE: ReadonlySet<string> = new Set('code guid id key no nr number ref reference uuid'.split(' '))
/** Words that make something new. */
const MAKES: ReadonlySet<string> = new Set('add book create insert make open order place register request reserve schedule submit'.split(' '))
const SMALLEST_LIMIT = { count_of: 'actions', max: 1, per: 'month', for: 'area' } as const

/**
 * The last look before a draft leaves: a description or a fixed value of a file can hold a key that somebody forgot in it, whatever the form of
 * the file is. Only the values: a name is needed as it is.
 */
function cleanSaid(value: unknown): unknown {
  if (typeof value === 'string') return cleanProse(value)
  if (Array.isArray(value)) return value.map(cleanSaid)
  return value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, cleanSaid(one)])) : value
}

const cleaned = (entry: Entry): Entry => ({ ...entry, ...(cleanSaid({ content: entry.content, open: entry.open, ...(entry.quote === undefined ? {} : { quote: entry.quote }) }) as Pick<Entry, 'content' | 'open' | 'quote'>) })

interface Taken { operation: ApiOperation; id: string; title: string; ready: ReadyCall }
interface Entry { kind: FileKind; place: string; quote: string | undefined; content: Record<string, unknown> & { id: string; title: string }; open: OpenPoint[] }

class Drafts {
  private readonly calls: Calls
  private readonly records: Records
  private readonly byRoute = new Map<string, ApiOperation>()
  /** A read and an action are both tools of an agent, and a policy tells tools apart by their names: the two share theirs. */
  private readonly tools = new Set<string>()
  private readonly ids: Record<FileKind, Set<string>> = { object: new Set(), link: new Set(), thing: new Set(), word: new Set(), number: new Set(), example: new Set(), read: this.tools, rule: new Set(), action: this.tools, match: new Set() }
  private readonly names = new Map<string, number>()
  private readonly takenOf = new Map<ApiOperation, Taken | null>()
  private readonly objects = new Map<ApiRecord, string>()
  /** The `POST` operations by the last word of their path, one of several: `refund`. */
  private readonly byLastWord = new Map<string, ApiOperation[]>()
  private readonly signInRoutes: ReadonlySet<string>

  constructor(private readonly file: ApiFile, private readonly operations: readonly ApiOperation[], private readonly input: FromOpenApi) {
    this.calls = new Calls(file.root, file.form === 'postman' || file.form === 'curl', file.soap?.types, input.files)
    this.records = recordsOf(this.calls.shapes, operations)
    for (const operation of operations) {
      if (!operation.deprecated) {
        this.byRoute.set(`${operation.method} ${routeOf(operation.path)}`, operation)
        const last = lastWord(operation.path)
        if (operation.method === 'POST' && last !== null) this.byLastWord.set(singular(last), [...(this.byLastWord.get(singular(last)) ?? []), operation])
      }
      if (operation.name !== null) this.names.set(operation.name, (this.names.get(operation.name) ?? 0) + 1)
    }
    this.signInRoutes = signInRoutesOf(file)
  }

  /** Takes one operation as a read or an action, or says why not. */
  take(operation: ApiOperation): { code: LeftOutCode; text: string } | null {
    if (this.takenOf.get(operation)) return null
    const ready = this.readyOf(operation)
    if ('code' in ready) { if (operation.becomes !== null && !operation.deprecated && ready.code !== 'sign_in') this.takenOf.set(operation, null); return ready }
    if (operation.becomes === null) throw new Error(operation.place)
    const ids = this.ids[operation.becomes]
    const id = freeId(idFrom(ownNameOf(operation), operation.becomes), ids)
    ids.add(id)
    this.takenOf.set(operation, { operation, id, title: operation.title, ready })
    return null
  }

  /** How the operation is called, or why it can be no entry. */
  private readyOf(operation: ApiOperation): ReadyCall | { code: LeftOutCode; text: string } {
    if (operation.deprecated) return { code: 'deprecated', text: 'The file says that this operation goes away.' }
    if (operation.becomes === null) return { code: 'other_method', text: `${operation.method} neither reads nor changes anything.` }
    if (operation.becomes === 'action' && this.isSignIn(operation)) return { code: 'sign_in', text: 'This is the sign-in of the service. It belongs to the connection, and no agent needs it.' }
    return this.calls.of(operation)
  }

  /** What a person looks at before they choose this operation. */
  lookAt(operation: ApiOperation): Pick<OperationToChoose, 'looks' | 'cannot'> {
    const ready = this.readyOf(operation)
    if ('code' in ready) return { looks: [], cannot: ready }
    const { input, output, from, key } = ready
    if (operation.becomes === 'read') {
      const turns = Object.entries(from).filter(([, one]) => (one.in === 'query' || operation.soap) && TURNS_PAGES.test(one.name) && !ONLY_SORTS.test(one.name))
      const sizes = turns.filter(([, one]) => PAGE_SIZE.test(one.name)).flatMap(([own]) => { const one = input.properties[own]!; return (one.type === 'integer' ? one.maximum : undefined) ?? Number(/When it is not given: (\d{1,7})\./.exec(one.description ?? '')?.[1] ?? Number.NaN) }).filter((one) => !Number.isNaN(one))
      const looks: Look[] = [operation.soap ? { code: 'reads_by_name', level: 'care' } : changingWord(operation.path, operation.name) === null ? { code: 'only_reads', level: 'good' } : { code: 'may_change', level: 'bad' }]
      if (turns.length > 0) looks.push({ code: 'pages', level: 'good', ...(sizes[0] === undefined ? {} : { value: sizes[0] }) })
      else if (isList(output)) looks.push({ code: 'no_limit', level: 'care' })
      return { looks, cannot: null }
    }
    const { sort } = sortOf(operation.method, [partsOf(operation.path).filter((part) => !part.includes('{')).slice(-2).join(' '), operation.name ?? '', operation.title])
    const names = Object.keys(input.properties)
    const back = this.back(operation)
    return {
      looks: [
        key ? { code: 'same_key', level: 'good' } : { code: 'no_key', level: 'bad' },
        back ? { code: 'way_back', level: 'good', value: back.place } : sort === 'other' ? { code: 'no_way_back', level: 'care' } : { code: 'final', level: 'bad' },
        ...(amountsIn(input).some((name) => !hasHighest(input, name)) ? [{ code: 'no_highest_amount', level: 'care' } as const] : []),
        ...(names.some(isBankField) ? [{ code: 'bank_account', level: 'bad' } as const] : []),
        ...(names.some(isRightsField) ? [{ code: 'rights', level: 'bad' } as const] : []),
      ],
      cannot: null,
    }
  }

  private isSignIn({ path, raw }: ApiOperation): boolean {
    if (this.signInRoutes.has(path)) return true
    const content = fieldsOf(field(field(raw, 'requestBody'), 'content')) ?? {}
    return Object.values(content).some((media) => { const flat = this.calls.shapes.flat(field(media, 'schema')); return field(field(flat?.schema, 'properties'), 'grant_type') !== undefined })
  }

  /** The read at a route, when it can be called. A check needs it, so it is drafted even if nobody chose it. */
  private readAt(route: string): Taken | null {
    const operation = this.byRoute.get(`GET ${route}`)
    if (!operation) return null
    const taken = this.takenOf.get(operation)
    if (taken !== undefined) return taken
    return this.take(operation) === null ? this.takenOf.get(operation)! : null
  }

  async result(leftOut: LeftOut[], chosen: number): Promise<OpenApiDrafts> {
    const actions = [...this.takenOf.values()].filter((one): one is Taken => one?.operation.becomes === 'action').map((one) => cleaned(this.action(one)))
    // The actions may have taken more reads, for their checks. A map gives its values in the order in which they came.
    const order = new Map(this.operations.map((operation, index) => [operation, index]))
    const reads = [...this.takenOf.values()].filter((one): one is Taken => one?.operation.becomes === 'read').sort((a, b) => order.get(a.operation)! - order.get(b.operation)!).map((one) => cleaned(this.read(one)))
    // Every object that the reads and the actions need is known now, and only between those there are links
    const { links: found, unclear } = linksBetween([...this.objects.keys()])
    const objects = [...this.objects].map(([record, id]) => cleaned(this.object(record, id, unclear.filter(({ from }) => from === record))))
    const links = found.map((link) => cleaned(this.link(link)))
    const { root, form, version, taken } = this.file
    const info = field(root, 'info')
    const entries = [...objects, ...links, ...reads, ...actions]
    const finds = await Promise.all(entries.map((entry) => this.find(entry)))
    const points: EntryPoint[] = [...actions, ...objects, ...links, ...reads].flatMap(({ kind, content: { id, title }, open }) => open.map((point) => ({ ...point, entry: { kind, id, title } })))
    return {
      ok: true,
      service: {
        title: cleanLine(field(info, 'title'), PACKAGE_LIMITS.title) ?? this.input.ref,
        version: cleanLine(field(info, 'version'), 100) ?? null,
        openapi: form === 'openapi' ? version : null,
        addresses: addressesOf(this.file),
      },
      taken,
      finds,
      open: [...this.aboutTheService(), ...points].sort(byRisk),
      leftOut,
      counts: { operations: this.operations.length, chosen, objects: objects.length, links: links.length, reads: reads.length, actions: actions.length },
    }
  }

  private aboutTheService(): EntryPoint[] {
    return [
      ...(this.input.owner === undefined ? [{ kind: 'question' as const, code: 'owner', field: 'owner', risk: 'high' as const, entry: null, text: 'Who is responsible for what the map says about this service? Only this person or role can approve the entries.' }] : []),
      ...(this.file.soap ? this.whereItIs() : []),
      ...(this.input.valid === undefined ? [{ kind: 'question' as const, code: 'valid', field: 'valid', risk: 'middle' as const, entry: null, text: 'From which day do these entries hold, and until when?' }] : []),
    ]
  }

  /** The file has whole addresses, and a connection can have a path in its own. */
  private whereItIs(): EntryPoint[] {
    const [address] = addressesOf(this.file)
    return address === undefined ? [] : [{ kind: 'guess', code: 'address', field: 'connection', risk: 'low', entry: null, text: `Is ${address} the address of the connection "${this.input.connection}"? The draft writes the whole path behind it into each call. If the connection has the beginning of this path in its address, take it out of the calls.`, value: address, reason: 'The file says so.' }]
  }

  private async find({ kind, place, quote, content, open }: Entry): Promise<Find> {
    const { owner, valid, ref, readAt } = this.input
    const said = Object.fromEntries(Object.entries(content).filter(([, value]) => value !== undefined))
    const source: Source = {
      kind: 'service',
      ref,
      place,
      ...(quote === undefined ? {} : { quote }),
      // Of what the draft took from this place, and not of the whole file: a change elsewhere in it is no news for this entry.
      digest: await textDigest(`${kind} ${place}\n${canonicalText(said)}`),
      read_at: readAt,
      found_by: { method: 'description' },
    }
    return { kind, content: { ...said, title: content.title, source, ...(owner === undefined ? {} : { owner }), ...(valid === undefined ? {} : { valid }) }, ...(open.length > 0 ? { open } : {}) }
  }

  /** The id of the draft for a record. It is made when the first entry needs it. */
  private objectId(record: ApiRecord): string {
    let id = this.objects.get(record)
    if (id === undefined) {
      id = freeId(idFrom(record.title, 'object'), this.ids.object)
      this.ids.object.add(id)
      this.objects.set(record, id)
    }
    return id
  }

  // --- Objects ----------------------------------------------------------------------------------------------------------------------------

  private object(record: ApiRecord, id: string, unclear: readonly UnclearField[]): Entry {
    const { title, schema, key, notes, from } = record
    const personal = Object.entries(schema.properties).filter(([name, { description }]) => looksPersonal({ name: title }, { name, ...(description === undefined ? {} : { comment: description }) })).map(([name]) => name)
    const { kepts, guess: ofKept } = keptsIn(schema.properties)
    const properties = Object.fromEntries(Object.entries(schema.properties).map(([name, one]) => [name, withKept(one, kepts[name])]))
    const { taxes, guess: ofTax } = taxesIn(properties)
    const { units, guess: ofUnit } = unitsIn(properties)
    const fields = withUnits(withTaxes(Object.fromEntries(Object.entries(properties).map(([name, one]) => [name, personal.includes(name) ? { ...one, personal: true } : one])), taxes), units)
    const open: OpenPoint[] = []
    if (ofTax !== null) open.push({ kind: 'guess', code: 'tax', field: 'fields', risk: 'middle', ...ofTax })
    if (ofUnit !== null) open.push({ kind: 'guess', code: 'unit', field: 'fields', risk: 'middle', ...ofUnit })
    if (ofKept !== null) open.push({ kind: 'guess', code: 'kept_in', field: 'fields', risk: 'middle', ...ofKept })
    if (key) open.push({ kind: 'guess', code: 'object_key', field: 'key', risk: 'middle', text: `Is ${sayNames(key.fields)} what makes one ${title.toLowerCase()} different from all others?`, value: key.fields, reason: key.reason })
    else open.push({ kind: 'question', code: 'object_key', field: 'key', risk: 'middle', text: `Which fields make one ${title.toLowerCase()} different from all others? The file does not say it.` })
    if (personal.length > 0) open.push({ kind: 'guess', code: 'personal', field: 'fields', risk: 'middle', text: `Which fields say something about a person? The draft marks ${sayNames(personal)}. Mark the others too: they are kept out of records and of the texts for a model where the area wants that.`, value: personal, reason: 'Their names or descriptions say so.' })
    for (const { field: name, could } of unclear) open.push({ kind: 'question', code: 'two_targets', field: 'fields', risk: 'middle', text: `Which of these does \`${name}\` name: ${could.map((one) => `"${one.title}" of \`${one.from.place}\``).join(', ')}? The draft has no link for it.` })
    return { kind: 'object', place: from.place, quote: undefined, content: { id, title, description: cleanDescription(schema.description), key: key?.fields, fields }, open: [...open, ...pointsOfNotes(notes, 'fields')] }
  }

  // --- Links ------------------------------------------------------------------------------------------------------------------------------

  private link({ from, field: name, to, key, role, reason, many }: ThingLink): Entry {
    const [fromId, toId] = [this.objects.get(from)!, this.objects.get(to)!]
    const id = freeId(idFrom(`${fromId} ${role ?? ''} ${toId}`, 'link'), this.ids.link)
    this.ids.link.add(id)
    const why: Record<NameReason, string> = {
      parameter: `\`${to.from.place}\` finds one by a parameter of this name.`,
      name: 'Its name says so.',
      told: 'Its name and its description say so.',
      self: 'Its name points to another one of the same kind.',
    }
    return {
      kind: 'link',
      // With the field, because a thing can have several links, and each of them has to be found again
      place: `${from.from.place} ${name}`,
      quote: undefined,
      content: { id, title: titleOfLink(from.title, to.title, role), from: { object: fromId, fields: [name] }, to: { object: toId, fields: [key] }, many },
      open: [{ kind: 'guess', code: 'guessed_link', risk: 'middle', text: `The file does not say how these two belong together. Is \`${name}\` of "${from.title}" the \`${key}\` of "${to.title}"? No value was compared.`, reason: why[reason] }],
    }
  }

  // --- Reads ------------------------------------------------------------------------------------------------------------------------------

  private read({ operation, id, ready }: Taken): Entry {
    const { raw, path, method } = operation
    const route = routeOf(path)
    const gives = method === 'GET' || operation.soap !== undefined
    const name = gives ? schemaName(this.calls.shapes, raw) : null
    const record = gives ? ((name === null ? undefined : this.records.ofSchema.get(name)) ?? this.records.ofRoute.get(route)) : undefined
    const { description, points } = this.words(operation)
    const word = operation.soap ? null : changingWord(path, operation.name)
    const open: OpenPoint[] = []
    if (word !== null) open.push({ kind: 'warning', code: 'get_that_changes', risk: 'high', text: `The name of this read says "${word}", so it may change something in the service. A read needs no yes and is repeated when an answer is lost. Ask the people of the service. If it changes something, take this entry out: an action cannot be a ${method} here.` })
    const failed = this.failedAnswer(ready.output, 'low')
    return {
      kind: 'read',
      place: operation.place,
      quote: this.quote(operation),
      content: { id, title: operation.title, description, object: record && this.objectId(record), connection: this.input.connection, call: { ...ready.call, ...(failed ? { is_error: failed.value } : {}) }, input: ready.input, output: ready.output ?? undefined },
      open: [...open, ...points, ...(failed ? [failed] : []), ...ready.calls.map(pointOfCall), ...pointsOfNotes(ready.inputNotes, 'input'), ...pointsOfNotes(newBeside(record, ready.outputNotes), 'output')],
    }
  }

  // --- Actions ----------------------------------------------------------------------------------------------------------------------------

  private action(taken: Taken): Entry {
    const { operation, id, title, ready } = taken
    const { input, output, key } = ready
    const { sort, word } = sortOf(operation.method, [partsOf(operation.path).filter((part) => !part.includes('{')).slice(-2).join(' '), operation.name ?? '', title])
    const names = Object.keys(input.properties)
    const bank = names.filter(isBankField)
    const rights = names.filter(isRightsField)
    const amounts = amountsIn(input)
    const risk: Risk = sort === 'other' && bank.length + rights.length + amounts.length === 0 ? 'middle' : 'high'
    const lower: Risk = risk === 'high' ? 'middle' : 'low'
    const object = this.changedObject(operation)
    const check = this.check(taken)
    const order = this.sameOrder(ready, operation.soap !== undefined)
    const failed = this.failedAnswer(output, lower)
    const { description, points } = this.words(operation)
    const says = `"${title}"`
    const open: OpenPoint[] = [
      this.wayBack(taken, sort, word, risk),
      {
        kind: 'question', code: 'who_approves', field: 'approval', risk,
        text: this.input.approval ? `Does ${says} need a yes every time, or only in some cases, such as above an amount? The draft asks every time.` : `Who says yes before ${says} happens, within what time, and who is asked when nobody answers? The draft asks every time. Say it too if some calls need no yes.`,
      },
      {
        kind: 'question', code: 'limit', field: 'limit', risk,
        text: `How ${amounts.length > 0 ? 'much, and how often,' : 'often'} may ${says} happen? The draft allows it once in a month for the whole area.${amounts.length > 0 ? ` ${sayNames(amounts)} ${agree(amounts, 'looks', 'look')} like the amount, so a limit in money is possible.` : ''}`,
      },
      { kind: 'guess', code: 'same_order', field: 'key', risk, text: `When are two calls of ${says} the same order, so that the second one does not happen? The draft says: ${order.says}.`, value: order.key, reason: order.reason },
      ...(object.id === undefined ? [{ kind: 'question', code: 'object', field: 'object', risk: lower, text: `What does ${says} change? The file has no read that shows such a thing.` } as const] : object.guessed ? [{ kind: 'guess', code: 'object', field: 'object', risk: 'low', text: `Does ${says} change this: ${object.title}?`, value: object.id, reason: object.guessed } as const] : []),
      check.point(lower),
      // the number of a message asks the same, and says how
      ...(key || ready.calls.some(({ code }) => code === 'message_number') ? [] : [{ kind: 'question', code: 'repeat', field: 'key_sent_as', risk: lower, text: `Does the service notice when the same call of ${says} comes twice? The file says nothing about it. So when an answer is lost, the program never sends it again by itself.` } as const]),
      ...(failed ? [failed] : []),
      ...this.twoWays(operation, says, risk),
      ...(bank.length > 0 ? [{ kind: 'warning', code: 'bank_account', field: 'input', risk: 'high', text: `${sayNames(bank)} ${agree(bank, 'says', 'say')} where money goes. Changing a bank account is how fraud is done. Is an agent allowed to do that at all?` } as const] : []),
      ...(rights.length > 0 ? [{ kind: 'warning', code: 'rights', field: 'input', risk: 'high', text: `${sayNames(rights)} ${agree(rights, 'says', 'say')} who may do what. Is an agent allowed to change that at all?` } as const] : []),
      ...(looksLikeSearch(operation.path, operation.name) && sort === 'other' ? [{ kind: 'guess', code: 'only_a_search', risk: 'low', text: `${says} may be a search that changes nothing. Then make a read of it, with the method POST.`, reason: 'Its name says so.' } as const] : []),
      ...points,
      ...ready.calls.map(pointOfCall),
      ...pointsOfNotes(ready.inputNotes, 'input'),
      ...pointsOfNotes(newBeside(object.record, ready.outputNotes), 'output'),
    ]
    return {
      kind: 'action',
      place: operation.place,
      quote: this.quote(operation),
      content: {
        id, title, description, object: object.id, connection: this.input.connection,
        call: { ...ready.call, ...(failed ? { is_error: failed.value } : {}) },
        input, output: output ?? undefined,
        effect: 'final', undo: null,
        key: order.key, key_sent_as: key ?? 'none',
        check: check.value,
        limit: SMALLEST_LIMIT,
        approval: { when: 'always', ...this.input.approval },
      },
      open,
    }
  }

  /** What an action changes: what the route in front of it gives, or what the answer is called. */
  private changedObject({ path, method, raw, name, soap }: ApiOperation): { id?: string; title?: string; record?: ApiRecord; guessed?: string } {
    const route = routeOf(path)
    const give = (record: ApiRecord | undefined, guessed?: string) => record && { id: this.objectId(record), title: record.title, record, ...(guessed === undefined ? {} : { guessed }) }
    const exact = give(this.records.ofRoute.get(route))
    if (exact) return exact
    const answer = schemaName(this.calls.shapes, raw)
    if (soap) {
      const thing = thingInName(name ?? '')
      return give(this.records.records.find((record) => record.title === thing), 'The names are the same.') ?? give(answer === null ? undefined : this.records.ofSchema.get(answer), 'The answer has this form.') ?? {}
    }
    const last = partsOf(path).at(-1) ?? ''
    // A new thing under another one, `/customers/{id}/notes`, is named by its answer. A word for what is done, `/cancel`, is not.
    if (method === 'POST' && singular(last) !== last && answer !== null) { const made = give(this.records.ofSchema.get(answer), 'The answer has this form.'); if (made) return made }
    for (let shorter = route.replace(/[/:][^/:]*$/, ''); shorter !== ''; shorter = shorter.replace(/[/:]?[^/:]*$/, '')) {
      const before = give(this.records.ofRoute.get(shorter), `Its path begins with \`${path.split('/').slice(0, shorter.split('/').length).join('/')}\`.`)
      if (before) return before
    }
    if (answer !== null) { const made = give(this.records.ofSchema.get(answer), 'The answer has this form.'); if (made) return made }
    const thing = thingOf(last)
    return give(this.records.records.find((record) => record.title === thing), 'The names are the same.') ?? {}
  }

  /** The case, what the path names, and what else always has a value and names something: the smallest number of times that an order can happen. */
  private sameOrder({ input, from }: ReadyCall, isSoap: boolean): { key: string[]; says: string; reason: string } {
    const named = (input.required ?? []).filter((name) => {
      const one = input.properties[name]!
      // a key cannot be made while a part of it is empty
      if ((one.type !== 'string' && one.type !== 'integer') || one.nullable) return false
      // with SOAP nothing stands in an address, so only the name says it: "OrderNumber"
      if (isSoap && !('enum' in one && one.enum) && !('format' in one && one.format)) return NAMES_ONE.has(wordsOf(name).at(-1) ?? '')
      return from[name]?.in === 'path' || (one.type === 'string' && one.format === undefined && one.enum === undefined && /(?:^|_)id$|[a-z]Id$/.test(name))
    }).slice(0, PACKAGE_LIMITS.keyParts - 1)
    return {
      key: ['${run.caseId}', ...named.map((name) => `\${input.${name}}`)],
      says: named.length > 0 ? `the same case with the same ${sayNames(named)}` : 'the same case, so it happens once in a case',
      reason: named.length > 0 ? 'These inputs name what it is about. An amount or a text in the key would let a second, slightly different order through.' : 'No input names what it is about.',
    }
  }

  private wayBack({ operation, title }: Taken, sort: Sort, word: string, risk: Risk): OpenPoint {
    const back = this.back(operation)
    if (back) {
      // An action that nobody chose is only named.
      const value = this.takenOf.get(back)?.id
      return {
        kind: 'guess', code: 'way_back', field: 'undo', risk,
        text: `Can "${title}" be taken back? "${back.title}" (\`${back.place}\`) looks like the way back. Does it take back everything ("reversible"), or does it only make up for it ("compensated")? Until you say so, the draft says that nothing takes it back.`,
        ...(value === undefined ? {} : { value }), reason: operation.soap ? 'The two names belong together.' : 'The two paths belong together.',
      }
    }
    const reason = sort === 'money' ? `The word "${word}" says that money moves.` : sort === 'delete' ? 'What is deleted is gone.' : sort === 'message' ? `The word "${word}" says that somebody gets a message, and nobody can call that back.` : sort === 'rights' ? `The word "${word}" says that it is about who may do what.` : 'Nothing in the file looks like a way back.'
    const old = operation.method === 'PUT' || operation.method === 'PATCH' ? ' The same call with the old values would set it back, but nothing does that by itself.' : ''
    return { kind: 'guess', code: 'effect', field: 'effect', risk, text: `Can "${title}" be taken back, and with what? The draft says no.${old}`, value: 'final', reason }
  }

  private back(operation: ApiOperation): ApiOperation | null {
    const { method, path } = operation
    if (operation.soap) return this.backOfSoap(operation)
    const route = routeOf(path)
    const here = (methods: readonly string[], at: string) => methods.map((one) => this.byRoute.get(`${one} ${at}`)).find((one) => one !== undefined && one !== operation) ?? null
    const writes = ['POST', 'PUT', 'PATCH', 'DELETE']
    const last = route.split(/[/:]/).at(-1)!
    if (method === 'DELETE') {
      for (const word of AFTER_DELETE) { const found = here(writes, `${route}/${word}`); if (found) return found }
      return null
    }
    // `/issues/{id}/lock`: another word at the same thing, or the same address with DELETE.
    if (/\}[/:][^/:{}]+$/.test(route)) {
      const [verb = ''] = wordsOf(last)
      for (const word of oppositesOf(verb)) { const found = here(writes, `${route.slice(0, -last.length)}${word}`); if (found) return found }
      const found = here(['DELETE'], route)
      if (found) return found
      // It makes the same thing as another route, and that one has a way back.
      const [twin] = this.twins(operation)
      if (twin) return this.back(twin)
    }
    if (method === 'PUT') return here(['DELETE'], route)
    if (method !== 'POST' || last === '{}') return null
    const one = `${route}/{}`
    const removed = here(['DELETE'], one)
    if (removed) return removed
    for (const word of WAYS_BACK) { const found = here(writes, `${one}/${word}`) ?? here(writes, `${one}:${word}`); if (found) return found }
    return null
  }

  /** `CancelDelivery` for `CreateDelivery`: another word for the same thing. */
  private backOfSoap({ name, path }: ApiOperation): ApiOperation | null {
    const [verb = ''] = wordsOf(name ?? '')
    const same = this.operations.filter((one) => one.soap && one.becomes === 'action' && one.path !== path && !one.deprecated && thingInName(one.name ?? '') === thingInName(name ?? ''))
    const wanted = verb === 'delete' ? AFTER_DELETE : [...oppositesOf(verb), ...(MAKES.has(verb) ? WAYS_BACK : [])]
    // `CancelMove` for `MoveDelivery`
    const ofTheWord = this.operations.find((one) => one.soap && one.becomes === 'action' && !one.deprecated && WAYS_BACK.includes(wordsOf(one.name ?? '')[0] ?? '') && thingInName(one.name ?? '').toLowerCase() === verb)
    if (ofTheWord) return ofTheWord
    for (const word of wanted) { const found = same.find((one) => wordsOf(one.name ?? '')[0] === word); if (found) return found }
    return null
  }

  /** The read of SOAP that shows one of what an action changes, and needs only what the action has too. */
  private readOfSoap(operation: ApiOperation, ready: ReadyCall): Taken | null {
    const { title } = this.changedObject(operation)
    for (const one of this.operations) {
      if (!one.soap || one.becomes !== 'read' || one.deprecated || findsBy(this.calls.shapes, one) === null) continue
      const record = this.records.ofRoute.get(routeOf(one.path))
      if (record === undefined || record.title !== title) continue
      const taken = this.takenOf.get(one) ?? (this.take(one) === null ? this.takenOf.get(one)! : null)
      if (taken && this.withInputs(taken, ready)) return taken
    }
    return null
  }

  /** The read that can see afterwards whether it happened, and what is true then. Only what follows from the names is filled in. */
  private check(taken: Taken): { value: Record<string, unknown> | undefined; point(risk: Risk): OpenPoint } {
    const { operation, title, ready } = taken
    const route = routeOf(operation.path)
    const question = (text: string, value?: Record<string, unknown>) => ({ value, point: (risk: Risk): OpenPoint => ({ kind: 'question', code: 'check', field: 'check', risk, text }) })
    const ask = `How does one see afterwards that "${title}" happened?`
    const verb = /\}[/:]([^/:{}]+)$/.exec(route)?.[1]
    const thing = verb === undefined ? route : route.slice(0, -verb.length - 1)
    const one = operation.soap ? this.readOfSoap(operation, ready) : thing.endsWith('}') ? this.readAt(thing) : null
    const single = one ?? (operation.method === 'PUT' || operation.method === 'PATCH' ? this.readAt(route) : null)
    const seen = single && this.withInputs(single, ready)
    if (single && seen) {
      const [firstWord = ''] = wordsOf(verb ?? operation.name ?? '')
      const expect = this.expectation(operation, firstWord, ready, single.ready.output, seen.names)
      if (expect) {
        return {
          value: { read: single.id, ...seen.with, expect: expect.text },
          point: (risk) => ({ kind: 'guess', code: 'check', field: 'check', risk, text: `${ask} The draft looks with "${single.title}" and expects: ${expect.says}. Is that always so, and at once?`, value: expect.text, reason: expect.reason }),
        }
      }
      if (operation.method === 'DELETE') return question(`${ask} "${single.title}" would find nothing then, and a read that fails proves nothing. Is there a list in which it is missing, or a field that says it?`)
      return question(`${ask} "${single.title}" (\`${single.operation.place}\`) can look. What is different there then? An example: a status, or the changed field.`, { read: single.id, ...seen.with })
    }
    // Something new: a list that can be searched by what was sent. Whether an entry in it is the new one, only a person can say.
    const lists = [route, ...this.twins(operation).map((twin) => routeOf(twin.path))]
    for (const at of lists) {
      const list = at.endsWith('}') ? null : this.readAt(at)
      const found = list && this.withInputs(list, ready)
      if (list && found && found.names.length > 0) {
        return question(`${ask} "${list.title}" (\`${list.operation.place}\`) can be searched by ${sayNames(found.names)}. But an older entry can look the same: which field shows that it is the one from this order?`, { read: list.id, ...found.with })
      }
      if (list) return question(`${ask} "${list.title}" (\`${list.operation.place}\`) cannot be searched by what was sent. Is there another way to find it, such as a reference of yours that the service keeps?`)
    }
    return question(`${ask} The file has no read that shows it. Without one, a lost answer always needs a person.`)
  }

  /** The inputs of a read, filled from the inputs of the action. Null when the read needs one that the action does not have. */
  private withInputs(read: Taken, action: ReadyCall): { with: { with?: Record<string, string> }; names: string[] } | null {
    const filled: Record<string, string> = {}
    for (const [name, { in: place, name: original }] of Object.entries(read.ready.from)) {
      const parts = Object.entries(action.from)
      const same = parts.find(([, one]) => one.name === original) ?? (place === 'path' ? parts.filter(([, one]) => one.in === 'path')[Object.values(read.ready.from).filter((one) => one.in === 'path').findIndex((one) => one.name === original)] : undefined)
      const needed = read.ready.input.required?.includes(name) === true
      if (!same || (TURNS_PAGES.test(original) && !needed)) { if (needed) return null; continue }
      const [own] = same
      const [from, to] = [action.input.properties[own]!, read.ready.input.properties[name]!]
      const certain = action.input.required?.includes(own) === true
      if (from.type === 'object' || from.type === 'array' || isFile(from) || !certain || whyNotInto(typeOfData(from), to) !== null) { if (needed) return null; continue }
      filled[name] = `\${input.${own}}`
    }
    return { with: Object.keys(filled).length > 0 ? { with: filled } : {}, names: Object.keys(filled) }
  }

  /** What is true in the answer of the read after the action, when names say it, and only when the expression fits the two shapes. */
  private expectation(operation: ApiOperation, verb: string, { input, from }: ReadyCall, output: DataSchema | null, asked: readonly string[]): { text: string; says: string; reason: string } | null {
    if (output?.type !== 'object') return null
    const fits = (text: string) => { const { errors } = checkExpression(text, { input: typeOfData(input), output: typeOfData(output) }, { result: 'boolean' }); return errors.length === 0 && text.length <= PACKAGE_LIMITS.expression }
    const sure = (name: string, text: string) => (output.required?.includes(name) && output.properties[name]!.nullable !== true ? text : `(not is_missing(\${output.${name}}) and ${text})`)
    for (const [name, schema] of Object.entries(output.properties)) {
      if (schema.type === 'string' && schema.enum && /^(?:.*_)?(?:status|state|phase)$|(?:Status|State)$/i.test(name)) {
        const done = schema.enum.filter((value) => saysDone(verb, value))
        const text = done.length === 1 ? sure(name, `\${output.${name}} == ${JSON.stringify(done[0])}`) : ''
        if (text !== '' && fits(text)) return { text, says: `\`${name}\` is "${done[0]}"`, reason: `The word "${verb}" and the value "${done[0]}" belong together.` }
      }
      if (schema.type === 'boolean' && saysDone(verb, name)) {
        const text = sure(name, `\${output.${name}} == true`)
        if (fits(text)) return { text, says: `\`${name}\` is true`, reason: `The word "${verb}" and the field "${name}" belong together.` }
      }
    }
    if (operation.soap ? !SETS_FIELDS.has(verb) : operation.method !== 'PUT' && operation.method !== 'PATCH') return null
    // A change of fields: each field that was sent has the value that was sent.
    const sent = Object.entries(from).filter(([own, one]) => one.in === 'body' && !(operation.soap && asked.includes(own)))
    const same = sent.flatMap(([own, { name }]) => {
      const [a, b] = [input.properties[own], Object.hasOwn(output.properties, name) ? output.properties[name] : undefined]
      if (!a || !b || a.type !== b.type || a.type === 'object' || a.type === 'array' || isFile(a) || isFile(b)) return []
      const equal = `\${output.${name}} == \${input.${own}}`
      const shows = sure(name, equal)
      const text = input.required?.includes(own) && a.nullable !== true ? shows : `(is_missing(\${input.${own}}) or ${shows})`
      return fits(text) ? [{ name, text }] : []
    })
    const text = same.map((one) => one.text).join(' and ')
    if (same.length === 0 || same.length < sent.length || !fits(text)) return null
    return { text, says: `${sayNames(same.map(({ name }) => name))} ${same.length === 1 ? 'is' : 'are'} as ${same.length === 1 ? 'it was' : 'they were'} sent`, reason: 'The read shows the same fields.' }
  }

  /** Other routes that make the same thing: `POST /refunds` and `POST /invoices/{id}/refund`. */
  private twins({ method, path }: ApiOperation): ApiOperation[] {
    if (method !== 'POST') return []
    const last = lastWord(path)
    if (last === null) return []
    const alone = !path.includes('{')
    // One makes it by itself, the other at the thing that it is for, with one word for what is done.
    const byItself = (one: string) => !one.includes('{')
    const atSomething = (one: string) => /\}[/:][^/{}]+$/.test(one) && singular(lastWord(one)!) === lastWord(one)
    return (this.byLastWord.get(singular(last)) ?? []).filter((other) => other.path !== path && (alone ? atSomething(other.path) : atSomething(path) && byItself(other.path)))
  }

  private twoWays(operation: ApiOperation, says: string, risk: Risk): OpenPoint[] {
    const [other] = this.twins(operation)
    if (!other) return []
    return [{ kind: 'warning', code: 'two_ways', risk, text: `"${other.title}" (\`${other.place}\`) seems to do the same as ${says}. With both, the same thing can happen twice without anybody noticing. Which one should agents use? Take the other one out.` }]
  }

  /** An answer with a good code that says that it failed. */
  private failedAnswer(output: DataSchema | null, risk: Risk): (OpenPoint & { value: string }) | null {
    if (output?.type !== 'object') return null
    const { properties } = output
    const named = (...names: string[]) => names.flatMap((name) => Object.keys(properties).find((one) => one.toLowerCase() === name) ?? [])
    const flag = named('ok', 'success', 'succeeded', 'successful').find((name) => properties[name]!.type === 'boolean')
    const error = named('error', 'errors', 'error_message', 'errormessage').find((name) => !output.required?.includes(name))
    const text = flag !== undefined ? (output.required?.includes(flag) && properties[flag]!.nullable !== true ? `\${output.${flag}} == false` : `not is_missing(\${output.${flag}}) and \${output.${flag}} == false`) : error !== undefined ? `not is_missing(\${output.${error}})` : null
    if (text === null || checkExpression(text, { output: typeOfData(output) }, { result: 'boolean' }).errors.length > 0) return null
    return { kind: 'guess', code: 'failed_answer', field: 'call.is_error', risk, text: `An answer with a good code has the field \`${flag ?? error}\`. Does it say that the call failed? The draft takes it so${flag === undefined ? ' when the field is there' : ` when it is false`}.`, value: text, reason: 'Its name says so.' }
  }

  // --- Words of the file -------------------------------------------------------------------------------------------------------------------

  /** The exact words with which the file names the operation. */
  private quote({ raw }: ApiOperation): string | undefined {
    return cleanText(field(raw, 'summary') ?? field(raw, 'description'), 1_000)
  }

  private words(operation: ApiOperation): { description?: string; points: OpenPoint[] } {
    const points: OpenPoint[] = []
    const said = [textOf(field(operation.raw, 'summary')), textOf(field(operation.raw, 'description'))].map((text) => cleanText(text, PACKAGE_LIMITS.description))
    if (said.some((text) => text !== undefined && speaksToModel(text))) points.push({ kind: 'warning', code: 'orders', risk: 'high', text: 'The description of this operation speaks to a model instead of a developer. The draft leaves this text out and does nothing that it says. Read it in the file, and ask where it comes from.' })
    if (operation.name !== null && (this.names.get(operation.name) ?? 0) > 1) points.push({ kind: 'warning', code: 'same_name', risk: 'low', text: `Several operations of the file are called "${cleanLine(operation.name, 100)}". They are told apart by their paths.` })
    const [root, own] = [field(this.file.root, 'servers'), field(operation.raw, 'servers')]
    if (listOf(own).length > 0 && JSON.stringify(own) !== JSON.stringify(root)) points.push({ kind: 'warning', code: 'other_address', field: 'connection', risk: 'middle', text: `This operation has an address of its own: ${sayNames(listOf(own).flatMap((server) => cleanLine(field(server, 'url'), 200) ?? []), 3)}. It needs a connection of its own.` })
    const description = said[1] !== undefined && !speaksToModel(said[1]) ? said[1] : undefined
    return { ...(description === undefined ? {} : { description }), points }
  }
}

const titleOfLink = (from: string, to: string, role: string | null): string => cleanLine(`${from} → ${to}${role === null ? '' : ` (${role})`}`, PACKAGE_LIMITS.title)!

/** The last word of a path in small letters, or null when a parameter stands there. */
function lastWord(path: string): string | null {
  const last = partsOf(path).at(-1) ?? ''
  const word = last.includes('{') ? (/\}:([^{}]+)$/.exec(last)?.[1] ?? '') : last
  return word === '' ? null : word.toLowerCase()
}

/** The fields that look like an amount of money: `amount`, and `amount_money.amount` one level inside. */
const amountsIn = (group: ObjectData, inside = ''): string[] =>
  Object.entries(group.properties).filter(([name]) => isMoneyName(name)).flatMap(([name, one]) => (one.type === 'integer' || (one.type === 'string' && one.format === 'decimal') ? [`${inside}${name}`] : one.type === 'object' && inside === '' ? amountsIn(one, `${name}.`) : []))

/** Of an amount, whether the file says how high it can be. */
function hasHighest(input: ObjectData, name: string): boolean {
  let at: DataSchema | undefined = input
  for (const part of name.split('.')) at = at?.type === 'object' ? at.properties[part] : undefined
  return at !== undefined && 'maximum' in at && at.maximum !== undefined
}

/** Inputs that say how many come at once, and those that only sort. */
const PAGE_SIZE = /^(?:count|first|limit|max_?results|page_?size|per_?page|size|take|\$?top)$/i
const ONLY_SORTS = /^(?:direction|expand|fields|include|order|order_?by|pretty|sort|sort_?(?:by|order))$/i
/** A list, alone or as the one list in a page. */
const isList = (output: DataSchema | null): boolean => output?.type === 'array' || (output?.type === 'object' && Object.keys(output.properties).length <= 8 && Object.values(output.properties).filter((one) => one.type === 'array' && one.items.type === 'object').length === 1 && !Object.keys(output.properties).some((name) => /^(?:id|uuid|key|number)$/i.test(name)))

const SAID_ONCE: ReadonlySet<string> = new Set(['currency', 'smallest_unit', 'long_number', 'longest_number'])
/** The notes about an answer without those that the draft of its object says already about the same field. */
const newBeside = (record: ApiRecord | undefined, notes: readonly Note[]): Note[] =>
  notes.filter(({ code, field: at }) => !record?.notes.some((one) => one.code === code && one.field === at.split('.').at(-1)) || !SAID_ONCE.has(code))

const cleanDescription = (text: string | undefined): string | undefined => (text === undefined || speaksToModel(text) ? undefined : text)

/** Paths at which the file says that a token is given. */
function signInRoutesOf({ root }: ApiFile): Set<string> {
  const paths = new Set<string>()
  for (const scheme of Object.values(fieldsOf(field(field(root, 'components'), 'securitySchemes')) ?? {})) {
    for (const flow of Object.values(fieldsOf(field(scheme, 'flows')) ?? {})) {
      const address = textOf(field(flow, 'tokenUrl'))
      if (address !== null) paths.add(address.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').replace(/[?#].*$/, ''))
    }
  }
  return paths
}

