/**
 * From a schema of an OpenAPI file to a shape of the package format, which is much smaller: no references, no alternatives, no free names.
 *
 * What does not fit is never dropped in silence. Each time there is a note with the field, and the draft says it to the person. A shape
 * has at most a few levels, so that somebody can read it and a circle ends.
 */
import { characterCount, DECIMAL_PATTERN, fieldNameProblem, PACKAGE_LIMITS, type DataSchema, type ObjectData, type TextData } from '@nexgile/agent-spec/schema'
import { speaksToModel } from '../orders.ts'
import { field, fieldsOf, follow, listOf, textOf, type Fields, type MissingRef, type Value } from './file.ts'
import { fileField, heldBy } from './files.ts'
import { cleanText, wordsOf } from './words.ts'

/**
 * Whether a file has a place (FIL-8). `json`: as Base64, inside of JSON. `parts`: also as a part of a form. Null: every file is left out, as a draft
 * did before calls could take one.
 */
export type Files = 'json' | 'parts' | null

/** `input`: what is sent. `output`: what comes back. A password is only sent, the number of a new record only comes back. */
export type Use = 'input' | 'output'

export type NoteCode =
  /** The same shape inside itself. */
  | 'circle'
  /** Several groups of fields are possible, and the draft has the fields of all. */
  | 'several_shapes'
  /** Several kinds of value are possible, and the draft has one of them. */
  | 'several_kinds'
  /** A list of choices with an empty one, which the format does not have: what comes back is any text. */
  | 'empty_choice'
  /** One of several fields has to be there, and the format cannot say that. */
  | 'one_of_them'
  /** The file does not name the fields, or says nothing about the value. */
  | 'no_names'
  | 'bad_name'
  | 'too_deep'
  | 'too_many'
  | 'missing_part'
  /** The bytes of a file. */
  | 'file'
  /** A file as Base64 in a list, where no call can name it by itself. */
  | 'file_in_list'
  /** Base64 that looks like a file, and Base64 that does not. */
  | 'base64_file'
  | 'base64_text'
  /** The file says that this field goes away. */
  | 'deprecated'
  /** Whole numbers that can have up to 19 digits, and those that have more than a program holds exactly. */
  | 'long_number'
  | 'longest_number'
  /** An amount beside a field that names a currency. */
  | 'currency'
  /** A whole number beside a currency, which may count cents. */
  | 'smallest_unit'
  /** Its description speaks to a model. */
  | 'orders'

export interface Note {
  code: NoteCode
  /** Where in the shape: `lines[].amount`. Empty for the whole. */
  field: string
  /** The file says that this field has to be there. */
  needed: boolean
  /** What the draft took, or what is missing. */
  more?: string
}

export interface Shape {
  /** Null when nothing could be said. */
  schema: DataSchema | null
  notes: Note[]
  missing: MissingRef[]
  /** The name that the file gives this schema: `Invoice`. For a list, that of its items is in `itemName`. */
  name: string | null
}

export const MOST_LEVELS = 5
/** Lists that stand directly in one another: a table is a list of lists. */
const MOST_LISTS = 3
export const MOST_FIELDS = 400
/** Schemas looked at for one shape. More are only in a file that was made to take time. */
const MOST_STEPS = 20_000
/** Characters of the description of a field. */
const FIELD_TEXT = 500
/** A longer pattern helps nobody who reads the description. */
const LONGEST_PATTERN = 120
/** So many choices stand in a description. */
const MOST_SAID = 12

type Kind = 'text' | 'integer' | 'number' | 'boolean' | 'list' | 'group' | 'nothing' | 'unknown'
const SCALARS: readonly Kind[] = ['text', 'integer', 'number', 'boolean']
const KIND_OF_TYPE: Record<string, Kind> = { string: 'text', integer: 'integer', number: 'number', boolean: 'boolean', array: 'list', object: 'group', null: 'nothing' }
const TYPE_OF_KIND: Partial<Record<Kind, string>> = { text: 'string', integer: 'integer', number: 'number', boolean: 'boolean', list: 'array' }
const SAY_KIND: Record<Kind, string> = { text: 'a text', integer: 'a whole number', number: 'a number', boolean: 'true or false', list: 'a list', group: 'a group of fields', nothing: 'nothing', unknown: 'anything' }

/** Words in the name of a field that holds money. */
const MONEY_WORDS = new Set(['amount', 'balance', 'charge', 'cost', 'credit', 'debit', 'discount', 'due', 'fee', 'gross', 'net', 'paid', 'payment', 'price', 'refund', 'refundable', 'refunded', 'subtotal', 'sum', 'tax', 'total'])
const MONEY_UNITS = new Set(['cent', 'cents', 'eur', 'minor', 'money', 'usd', 'units', 'value'])
/** `totalAmount`, `price` and `amount_in_cents`, but not `paymentTerms` or `amountType`. */
export function isMoneyName(name: string): boolean {
  const words = wordsOf(name)
  const last = words.at(-1) ?? ''
  return MONEY_WORDS.has(last) || (MONEY_UNITS.has(last) && words.some((word) => MONEY_WORDS.has(word)))
}
const CURRENCY_NAMES = ['currency', 'currencycode', 'currency_code']

const put = (target: Fields, name: string, value: Value) => { if (name !== '__proto__') target[name] = value }
const safeWhole = (value: unknown): number | undefined => (typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined)
const texts = (value: unknown): string[] => listOf(value).filter((item): item is string => typeof item === 'string')
const numbers = (...values: unknown[]): number[] => values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))

/** In 3.0 `exclusiveMinimum` is true or false beside `minimum`, in 3.1 it is the number itself. Here it is always the number. */
function withLimits(schema: Fields): Fields {
  let result = schema
  for (const [limit, beyond] of [['minimum', 'exclusiveMinimum'], ['maximum', 'exclusiveMaximum']] as const) {
    if (typeof field(result, beyond) !== 'boolean') continue
    const { [limit]: number, [beyond]: isBeyond, ...rest } = result
    result = number === undefined ? rest : { ...rest, [isBeyond === true ? beyond : limit]: number }
  }
  return result
}

/** Of two such limits the larger one says more, and of the others the smaller one. */
const AT_LEAST: ReadonlySet<string> = new Set(['minimum', 'exclusiveMinimum', 'minLength', 'minItems'])
const AT_MOST: ReadonlySet<string> = new Set(['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems'])

/** All conditions of both: what `allOf` means. */
function both(left: Fields, right: Fields): Fields {
  const result: Fields = { ...left }
  for (const [name, value] of Object.entries(right)) {
    const before = field(left, name)
    if (before === undefined) put(result, name, value)
    else if (name === 'properties') {
      const properties: Fields = { ...fieldsOf(before) }
      for (const [inner, schema] of Object.entries(fieldsOf(value) ?? {})) { const known = field(properties, inner); put(properties, inner, known === undefined ? schema : { allOf: [known, schema] }) }
      put(result, name, properties)
    } else if (name === 'required') put(result, name, [...new Set([...texts(before), ...texts(value)])])
    else if (name === 'enum') put(result, name, listOf(before).filter((item) => listOf(value).includes(item)))
    else if (name === 'oneOf' || name === 'anyOf') put(result, name, [...listOf(before), ...listOf(value)])
    else if (name === 'nullable') put(result, name, before === true && value === true)
    else if (typeof before === 'number' && typeof value === 'number' && AT_LEAST.has(name)) put(result, name, Math.max(before, value))
    else if (typeof before === 'number' && typeof value === 'number' && AT_MOST.has(name)) put(result, name, Math.min(before, value))
    else put(result, name, value)
  }
  return result
}

/** What fits every one of these, which are all texts, all numbers, all yes or no, or all lists. The limits of one of them say nothing about the others. */
function anyOfThem(schemas: readonly Fields[], kind: Kind): Fields {
  // "The name of the company" is wrong about a person
  const said = new Set(schemas.map((one) => field(one, 'description') ?? null))
  const about: Fields = { type: TYPE_OF_KIND[kind] ?? null, ...(said.size === 1 && !said.has(null) ? { description: [...said][0]! } : {}) }
  if (kind === 'list') return { ...about, items: { anyOf: schemas.map((one) => field(one, 'items') ?? {}) } }
  const values = schemas.map((one) => (field(one, 'const') !== undefined ? [field(one, 'const')!] : listOf(field(one, 'enum'))))
  const formats = new Set(schemas.map((one) => field(one, 'format') ?? null))
  return { ...about, ...(formats.size === 1 && !formats.has(null) ? { format: [...formats][0]! } : {}), ...(values.every((one) => one.length > 0) ? { enum: [...new Set(values.flat())] } : {}) }
}

/** The kind of a schema without references. `also` names the others that it allows. */
function kindOf(schema: Fields): { kind: Kind; also: Kind[] } {
  const named = field(schema, 'type')
  const kinds: Kind[] = [...new Set((typeof named === 'string' ? [named] : texts(named)).map((type) => KIND_OF_TYPE[type] ?? 'unknown'))].filter((kind) => kind !== 'nothing')
  if (kinds.length > 1) {
    const kind = kinds.length === 2 && kinds.includes('integer') && kinds.includes('number') ? 'number' : (SCALARS.find((one) => kinds.includes(one)) ?? kinds[0]!)
    return { kind, also: kind === 'number' ? kinds.filter((one) => one !== 'number' && one !== 'integer') : kinds.filter((one) => one !== kind) }
  }
  if (kinds.length === 1) return { kind: kinds[0]!, also: [] }
  if (named !== undefined && listOf(named).length + (typeof named === 'string' ? 1 : 0) > 0) return { kind: 'nothing', also: [] }
  // Without a type, the other words say it.
  const has = (...names: string[]) => names.some((name) => field(schema, name) !== undefined)
  if (has('properties')) return { kind: 'group', also: [] }
  if (has('items')) return { kind: 'list', also: [] }
  const all = [...listOf(field(schema, 'enum')), ...(has('const') ? [field(schema, 'const')!] : [])]
  const values = all.filter((value) => value !== null)
  if (all.length > 0 && values.length === 0) return { kind: 'nothing', also: [] }
  if (values.length > 0) {
    if (values.every((value) => typeof value === 'string')) return { kind: 'text', also: [] }
    if (values.every((value) => typeof value === 'boolean')) return { kind: 'boolean', also: [] }
    if (values.every((value) => typeof value === 'number')) return { kind: values.every((value) => Number.isInteger(value)) ? 'integer' : 'number', also: [] }
  }
  if (has('pattern', 'minLength', 'maxLength') || ['date', 'date-time', 'email', 'uri', 'uuid', 'binary'].includes(textOf(field(schema, 'format')) ?? '')) return { kind: 'text', also: [] }
  if (has('minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf')) return { kind: 'number', also: [] }
  if (has('additionalProperties', 'minProperties')) return { kind: 'group', also: [] }
  return { kind: 'unknown', also: [] }
}

function mayBeNull(schema: Fields): boolean {
  const type = field(schema, 'type')
  return field(schema, 'nullable') === true || field(schema, 'x-nullable') === true || type === 'null' || listOf(type).includes('null') || listOf(field(schema, 'enum')).includes(null) || field(schema, 'const') === null
}

/**
 * True for a pattern that only fits decimal numbers with a point, such as `^(0|[1-9]\d{0,8})\.\d{2}$`. The pattern is only read, never
 * used: one from a hostile file could take hours.
 */
export function fitsOnlyDecimals(pattern: string): boolean {
  if (pattern.length > 200 || !pattern.startsWith('^') || !pattern.endsWith('$')) return false
  const parts = pattern.slice(1, -1).replace(/\\d|\[0-9\]|\[1-9\]/g, '9').replace(/\\\.|\[\.\]/g, 'P')
  if ((parts.match(/P/g) ?? []).length !== 1 || !parts.includes('9')) return false
  // Digits, a sign in front, brackets, alternatives and how often.
  return /^(\\?-\??|\[-\]\??|\(\\?-\)\??|\[\+-\]\?|\[-\+\]\?)?[0-9P()|?*+{},:]+$/.test(parts)
}

/** A number of the file as a decimal text: 0.01 is "0.01". Nothing when it does not fit. */
function decimalOf(value: unknown): string | undefined {
  return typeof value === 'number' && DECIMAL_PATTERN.test(String(value)) ? String(value) : undefined
}

/**
 * True when the file itself shows an exact number that no amount can hold, such as `example: 48.1371079` or steps of 1e-7. A JSON number with
 * more than 15 digits is no such one: it comes from calculating, and the connector rounds it.
 */
function isFinerThanAmounts(schema: Fields): boolean {
  const shown = ['example', 'default', 'multipleOf', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'].map((name) => field(schema, name))
  return [...shown, ...listOf(field(schema, 'examples'))].some((value) => {
    if (typeof value === 'string') return /^-?\d{1,18}\.\d{7,}$/.test(value)
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) >= 1e15 || DECIMAL_PATTERN.test(String(value))) return false
    return String(value).replace(/e.*$/, '').replace(/[-.]/g, '').replace(/^0+/, '').length <= 15
  })
}

/** The description with one more sentence, for what the format cannot say. The sentence is never cut off, but the description before it. */
function withWords(description: string | undefined, words: string): string | undefined {
  const before = description === undefined ? undefined : cleanText(description, Math.max(0, FIELD_TEXT - characterCount(words) - 2))
  return cleanText(before === undefined ? words : `${before.replace(/([^.!?…])$/, '$1.')} ${words}`, FIELD_TEXT)
}

interface Base {
  description?: string
  nullable?: true
}

interface Flat {
  schema: Fields
  /** The parts of the file that this schema is, to see a circle. */
  is: object[]
  name: string | null
}

interface Place {
  field: string
  needed: boolean
  level: number
  /** It is an item, or lies inside of one. */
  isInList?: boolean
  /** A list whose items are looked at. A form can have several parts with one name, but no list in a list. */
  isItem?: boolean
}

class Walk {
  readonly notes: Note[] = []
  readonly missing: MissingRef[] = []
  tooMany = false
  private fields = 0
  private steps = 0
  private readonly inside: object[] = []

  constructor(
    private readonly root: Fields,
    private readonly use: Use,
    private readonly levels: number,
    private readonly anyNameOnTop: boolean,
    private readonly asWritten: boolean,
    private readonly files: Files = null,
  ) {}

  private note(code: NoteCode, { field: at, needed }: Pick<Place, 'field' | 'needed'>, more?: string): void {
    this.notes.push({ code, field: at, needed, ...(more === undefined ? {} : { more }) })
  }

  /** The schema with everything that its references and `allOf` say. Null when a part of it is not in the file. */
  flat(value: unknown, at: Place, depth = 0): Flat | null {
    if (++this.steps > MOST_STEPS || depth > 30) { this.tooMany = true; return null }
    const given = fieldsOf(value)
    if (!given) return { schema: value === false ? { type: 'null' } : {}, is: [], name: null }
    const { $ref: ref, allOf: all, ...own } = withLimits(given)
    const parts: Flat[] = []
    if (typeof ref === 'string') {
      const target = follow(this.root, ref)
      if (!target.ok) {
        this.missing.push(target.missing)
        this.note('missing_part', at, target.missing.ref)
        return null
      }
      const inner = this.flat(target.value, at, depth + 1)
      if (!inner) return null
      const here = fieldsOf(target.value)
      parts.push({ schema: inner.schema, is: here ? [here, ...inner.is] : inner.is, name: target.name || inner.name })
    }
    for (const one of listOf(all)) {
      const inner = this.flat(one, at, depth + 1)
      if (!inner) return null
      parts.push(inner)
    }
    const speaking = parts.filter(({ schema }) => ['properties', 'items', 'oneOf', 'anyOf', 'enum'].some((name) => field(schema, name) !== undefined))
    const only = field(own, 'properties') === undefined ? (parts.length === 1 ? parts[0] : speaking.length === 1 ? speaking[0] : undefined) : undefined
    return { schema: [...parts.map((part) => part.schema), own].reduce(both, {}), is: only?.is ?? [], name: only?.name ?? null }
  }

  convert(value: unknown, at: Place): DataSchema | null {
    const flat = this.flat(value, at)
    return flat && this.within(flat, at, () => this.shape(flat.schema, at))
  }

  /** Does `work` inside of a part of the file, or notes that the part stands inside itself. */
  private within(flat: Flat, at: Place, work: () => DataSchema | null): DataSchema | null {
    if (flat.is.some((part) => this.inside.includes(part))) { this.note('circle', at); return null }
    const before = this.inside.length
    this.inside.push(...flat.is)
    const result = work()
    this.inside.length = before
    return result
  }

  private shape(schema: Fields, at: Place): DataSchema | null {
    if (this.tooMany) return null
    const choices = [...listOf(field(schema, 'oneOf')), ...listOf(field(schema, 'anyOf'))]
    if (choices.length > 0) return this.oneOfSeveral(schema, choices, at)
    const { kind, also } = kindOf(schema)
    if (also.length > 0) this.note('several_kinds', at, SAY_KIND[kind])
    const base = this.base(schema, at)
    // 3.1 names the kind of a file, and often no type
    if (this.files !== null && (kind === 'text' || (kind === 'unknown' && field(schema, 'contentMediaType') !== undefined))) {
      const file = this.file(schema, base, at)
      if (file !== undefined) return file
    }
    switch (kind) {
      case 'text': return this.text(schema, base, at)
      case 'integer': return this.whole(schema, base, at)
      case 'number': {
        // what is sent has to be a number again, and a text would be none
        if (this.use === 'output' && isFinerThanAmounts(schema)) return { type: 'string', ...base }
        return this.number(schema, base)
      }
      case 'boolean': {
        const fixed = field(schema, 'const')
        const values = (typeof fixed === 'boolean' ? [fixed] : listOf(field(schema, 'enum'))).filter((value) => value !== null)
        return { type: 'boolean', ...(values.length > 0 && new Set(values).size === 1 ? this.saying(base, `Only ${values[0]} is possible.`) : base) }
      }
      case 'list': return this.list(schema, base, at)
      case 'group': return this.group(schema, base, at)
      default:
        this.note('no_names', at)
        return null
    }
  }

  /** What the format cannot say about a field that is sent stands in its description. */
  private saying(base: Base, words: string): Base {
    const description = this.use === 'input' && !this.asWritten ? withWords(base.description, words) : undefined
    return description === undefined ? base : { ...base, description }
  }

  private base(schema: Fields, at: Place): Base {
    let description = cleanText(field(schema, 'description'), FIELD_TEXT)
    if (description !== undefined && speaksToModel(description)) { this.note('orders', at); description = undefined }
    const usual = field(schema, 'default')
    // Many files say it in the description already.
    if (this.use === 'input' && description?.includes(String(usual)) !== true && (typeof usual === 'number' || typeof usual === 'boolean' || (typeof usual === 'string' && usual.length <= 60 && usual !== ''))) {
      description = withWords(description, `When it is not given: ${usual}.`)
    }
    return { ...(description === undefined ? {} : { description }), ...(mayBeNull(schema) ? { nullable: true as const } : {}) }
  }

  /** A number with a point is the text of an amount. */
  private number(schema: Fields, base: Base): DataSchema {
    const fixed = field(schema, 'const')
    const values = [...new Set(typeof fixed === 'number' ? [fixed] : listOf(field(schema, 'enum')).filter((value) => value !== null))]
    if (values.length > 0 && values.length <= PACKAGE_LIMITS.choices) {
      // choices without a point are whole numbers
      if (values.every((value) => safeWhole(value) !== undefined)) return { type: 'integer', ...base, enum: values as number[] }
      const choices = values.map(decimalOf)
      if (choices.every((value) => value !== undefined)) return { type: 'string', ...base, format: 'decimal', enum: choices, sent_as: 'number' }
    }
    const [least, over, most, under] = ['minimum', 'exclusiveMinimum', 'maximum', 'exclusiveMaximum'].map((name) => numbers(field(schema, name))[0])
    const [lower, upper] = [Math.max(...numbers(least, over)), Math.min(...numbers(most, under))]
    const [minimum, maximum] = [decimalOf(lower), decimalOf(upper)]
    const words = [...(over === lower ? [`more than ${over}`] : []), ...(under === upper ? [`less than ${under}`] : [])].join(' and ')
    const says = words === '' ? base : this.saying(base, `It has to be ${words}.`)
    const inOrder = minimum === undefined || maximum === undefined || Number(minimum) <= Number(maximum)
    return { type: 'string', ...says, format: 'decimal', ...(minimum !== undefined && inOrder ? { minimum } : {}), ...(maximum !== undefined && inOrder ? { maximum } : {}), sent_as: 'number' }
  }

  /** The field of a file, or null when it has no place here. Undefined: it holds none. */
  private file(schema: Fields, base: Base, at: Place): DataSchema | null | undefined {
    const held = heldBy(schema, at.field.split('.').at(-1)!)
    switch (held?.as) {
      case undefined: return undefined
      case 'text': this.note('base64_text', at); return undefined
      case 'bytes': {
        // JSON holds no bytes, and neither does a part of a form that is JSON
        if (this.files === 'parts' && at.level === 1 && (!at.isInList || at.isItem)) return fileField(schema, base, false)
        this.note('file', at)
        return null
      }
      case 'base64': {
        if (this.use === 'input' && at.isInList) { this.note('file_in_list', at); return null }
        this.note('base64_file', at, held.why)
        return fileField(schema, base, true)
      }
    }
  }

  private text(schema: Fields, given: Base, at: Place): DataSchema | null {
    const format = textOf(field(schema, 'format'))
    if (format === 'binary') { this.note('file', at); return null }
    const fixed = field(schema, 'const')
    const values = typeof fixed === 'string' ? [fixed] : listOf(field(schema, 'enum')).filter((value) => value !== null)
    // An empty text among the values means "take it out". The format has no empty choice, and the field can be left out.
    const choices = [...new Set(values)].filter((value) => value !== '')
    if (choices.length > 0 && choices.length <= PACKAGE_LIMITS.choices && choices.every((value) => typeof value === 'string' && value.length <= PACKAGE_LIMITS.value && value.trim() !== '' && cleanText(value, PACKAGE_LIMITS.value) === value)) {
      if (this.use === 'input' || this.asWritten || !values.includes('')) return { type: 'string', ...given, enum: choices as string[] }
      // what comes back can be the empty text
      this.note('empty_choice', at)
      const words = `One of ${choices.slice(0, MOST_SAID).map((value) => JSON.stringify(value)).join(', ')}${choices.length > MOST_SAID ? ` and ${choices.length - MOST_SAID} more` : ''}, or empty.`
      const description = speaksToModel(words) ? given.description : withWords(given.description, words)
      return { type: 'string', ...given, ...(description === undefined ? {} : { description }) }
    }
    const pattern = textOf(field(schema, 'pattern'))
    const base = pattern !== null && pattern.length <= LONGEST_PATTERN && cleanText(pattern, LONGEST_PATTERN) === pattern && !speaksToModel(pattern) ? this.saying(given, `It has to fit the pattern ${pattern}`) : given
    if ((format === 'decimal' || (pattern !== null && fitsOnlyDecimals(pattern))) && !isFinerThanAmounts(schema)) {
      const [minimum, maximum] = [decimalOf(field(schema, 'minimum')), decimalOf(field(schema, 'maximum'))]
      const inOrder = minimum === undefined || maximum === undefined || Number(minimum) <= Number(maximum)
      return { type: 'string', ...base, format: 'decimal', ...(minimum !== undefined && inOrder ? { minimum } : {}), ...(maximum !== undefined && inOrder ? { maximum } : {}) }
    }
    const known = format === 'date' || format === 'date-time' || format === 'email' || format === 'uri' ? format : undefined
    const result: TextData = { type: 'string', ...base, ...(known === undefined ? {} : { format: known }) }
    const [least, most] = [safeWhole(field(schema, 'minLength')), safeWhole(field(schema, 'maxLength'))]
    if (least !== undefined && least > 0 && least <= PACKAGE_LIMITS.fileBytes && least <= (most ?? least)) result.minLength = least
    if (most !== undefined && most >= (least ?? 0) && most > 0 && most <= PACKAGE_LIMITS.fileBytes) result.maxLength = most
    return result
  }

  private whole(schema: Fields, base: Base, at: Place): DataSchema | null {
    // Said in words or shown by an example, numbers that are too long are certain. `int64` alone only makes them possible.
    const shown = [field(schema, 'example'), ...listOf(field(schema, 'examples')), field(schema, 'minimum'), field(schema, 'exclusiveMinimum')]
    if (/\b(?:1[6-9]|[2-9]\d)[ -]digits?\b/i.test(textOf(field(schema, 'description')) ?? '') || shown.some((value) => typeof value === 'number' && value > Number.MAX_SAFE_INTEGER)) {
      // in an answer the connector makes a text of it, with every digit
      if (this.use === 'output') return { type: 'string', ...base }
      this.note('longest_number', at)
      return null
    }
    if (field(schema, 'format') === 'int64') this.note('long_number', at)
    const fixed = field(schema, 'const')
    const values = [...new Set(typeof fixed === 'number' ? [fixed] : listOf(field(schema, 'enum')).filter((value) => value !== null))]
    if (values.length > 0 && values.length <= PACKAGE_LIMITS.choices && values.every((value) => safeWhole(value) !== undefined)) return { type: 'integer', ...base, enum: values as number[] }
    const beyond = (name: string, step: 1 | -1) => numbers(field(schema, name)).map((number) => (step === 1 ? Math.floor(number) : Math.ceil(number)) + step)
    const minimum = safeWhole(Math.max(...numbers(field(schema, 'minimum')).map(Math.ceil), ...beyond('exclusiveMinimum', 1)))
    const maximum = safeWhole(Math.min(...numbers(field(schema, 'maximum')).map(Math.floor), ...beyond('exclusiveMaximum', -1)))
    const inOrder = minimum === undefined || maximum === undefined || minimum <= maximum
    return { type: 'integer', ...base, ...(minimum !== undefined && inOrder ? { minimum } : {}), ...(maximum !== undefined && inOrder ? { maximum } : {}) }
  }

  private list(schema: Fields, base: Base, at: Place): DataSchema | null {
    if (at.field.endsWith('[]'.repeat(MOST_LISTS))) { this.note('too_deep', at); return null }
    const items = this.convert(field(schema, 'items') ?? {}, { ...at, field: `${at.field}[]`, isInList: true, isItem: at.isInList !== true })
    if (!items) return null
    const [least, most] = [safeWhole(field(schema, 'minItems')), safeWhole(field(schema, 'maxItems'))]
    const inOrder = (least ?? 0) >= 0 && (least ?? 0) <= (most ?? Infinity) && (most ?? 0) <= PACKAGE_LIMITS.fileBytes
    return { type: 'array', ...base, items, ...(least !== undefined && least > 0 && inOrder ? { minItems: least } : {}), ...(most !== undefined && most > 0 && inOrder ? { maxItems: most } : {}) }
  }

  private group(schema: Fields, base: Base, at: Place): DataSchema | null {
    const properties = fieldsOf(field(schema, 'properties')) ?? {}
    const needed = new Set(texts(field(schema, 'required')))
    const names = Object.keys(properties).filter((name) => name !== '__proto__')
    if (names.length === 0) { this.note('no_names', at); return null }
    if (at.level >= this.levels) { this.note('too_deep', at); return null }
    // When there are too many, those that have to be there come first.
    const order = names.length > PACKAGE_LIMITS.fields ? [...names.filter((name) => needed.has(name)), ...names.filter((name) => !needed.has(name))] : names
    const result: Record<string, DataSchema> = {}
    for (const [index, name] of order.entries()) {
      if (Object.keys(result).length >= PACKAGE_LIMITS.fields) { this.note('too_many', at, String(order.length - index)); break }
      const place: Place = { field: at.field === '' ? name : `${at.field}.${name}`, needed: needed.has(name), level: at.level + 1, ...(at.isInList ? { isInList: true } : {}) }
      if (fieldNameProblem(name) !== null && !(this.anyNameOnTop && at.level === 0)) { this.note('bad_name', place); continue }
      const flat = this.flat(properties[name], place)
      if (!flat) continue
      // What only comes back is not sent, and what is only sent never comes back. An old field is left out when nobody needs it.
      if (field(flat.schema, this.use === 'input' ? 'readOnly' : 'writeOnly') === true) continue
      if (field(flat.schema, 'deprecated') === true && !place.needed) { this.note('deprecated', place); continue }
      if (++this.fields > MOST_FIELDS && this.levels > 1) { this.tooMany = true; return null }
      const inner = this.within(flat, place, () => this.shape(flat.schema, place))
      if (inner) result[name] = inner
      if (this.tooMany) return null
    }
    const required = [...needed].filter((name) => Object.hasOwn(result, name))
    this.currencies(result, at)
    return { type: 'object', ...base, properties: result, ...(required.length > 0 ? { required } : {}) } satisfies ObjectData
  }

  /** An amount beside a field "currency" is money in this currency. That is a guess from the names. */
  private currencies(properties: Record<string, DataSchema>, at: Place): void {
    const currency = CURRENCY_NAMES.flatMap((name) => Object.keys(properties).find((one) => one.toLowerCase() === name) ?? []).find((name) => properties[name]!.type === 'string')
    if (currency === undefined) return
    for (const [name, schema] of Object.entries(properties)) {
      if (!isMoneyName(name)) continue
      const place = { field: at.field === '' ? name : `${at.field}.${name}`, needed: false }
      if (schema.type === 'integer') this.note('smallest_unit', place, currency)
      if (schema.type !== 'string' || schema.format !== 'decimal') continue
      properties[name] = { ...schema, currency_field: currency }
      this.note('currency', place, currency)
    }
  }

  /** The alternatives with what their references say. Those of an alternative stand beside the others. */
  private alternatives(choices: readonly Value[], at: Place, found: { flats: Flat[]; nothing: boolean; circle: boolean }): void {
    for (const choice of choices) {
      const flat = this.flat(choice, at)
      if (this.tooMany) return
      if (!flat) continue
      if (mayBeNull(flat.schema)) found.nothing = true
      if (flat.is.some((part) => this.inside.includes(part))) { found.circle = true; continue }
      const { oneOf, anyOf, ...beside } = flat.schema
      const inner = [...listOf(oneOf), ...listOf(anyOf)]
      if (inner.length === 0) {
        if (kindOf(flat.schema).kind !== 'nothing') found.flats.push(flat)
        continue
      }
      const [first, before] = [found.flats.length, this.inside.length]
      this.inside.push(...flat.is)
      this.alternatives(inner, at, found)
      this.inside.length = before
      for (const one of found.flats.slice(first)) {
        one.schema = both(one.schema, beside)
        one.is = [...flat.is, ...one.is]
      }
    }
  }

  private oneOfSeveral(schema: Fields, choices: Value[], at: Place): DataSchema | null {
    const { oneOf: _oneOf, anyOf: _anyOf, ...own } = schema
    const found = { flats: [] as Flat[], nothing: false, circle: false }
    this.alternatives(choices, at, found)
    if (this.tooMany) return null
    const { flats, nothing, circle } = found
    const base: Fields = nothing ? { ...own, nullable: true } : own
    if (flats.length === 0) {
      if (circle) this.note('circle', at)
      return circle ? null : this.shape(base, at)
    }
    const given = flats.map(({ schema: one }) => kindOf(one).kind)
    // a whole number is a number too
    const kinds = given.map((kind) => (kind === 'integer' && given.includes('number') ? 'number' : kind))
    const inAll = (one: Flat[], merged: Fields) => { const before = this.inside.length; this.inside.push(...one.flatMap(({ is }) => is)); const result = this.shape(merged, at); this.inside.length = before; return result }
    if (flats.length === 1) return inAll(flats, both(flats[0]!.schema, base))
    // Alternatives that only say which fields have to be there: the fields stand beside them.
    if (kinds.every((kind, index) => kind === 'unknown' && field(flats[index]!.schema, 'required') !== undefined) && field(base, 'properties') !== undefined) {
      if (this.use === 'input') this.note('one_of_them', at, [...new Set(flats.flatMap(({ schema: one }) => texts(field(one, 'required'))))].join(', '))
      return this.shape(base, at)
    }
    if (kinds.every((kind) => kind === 'group')) {
      this.note('several_shapes', at, String(flats.length))
      const properties: Fields = {}
      for (const { schema: one } of flats) {
        for (const [name, value] of Object.entries(fieldsOf(field(one, 'properties')) ?? {})) {
          const before = field(properties, name)
          const same = before === undefined || JSON.stringify(before) === JSON.stringify(value)
          put(properties, name, same ? value : { anyOf: [...(listOf(field(before, 'anyOf')).length > 0 && Object.keys(before as Fields).length === 1 ? listOf(field(before, 'anyOf')) : [before]), value] })
        }
      }
      const required = flats.map(({ schema: one }) => texts(field(one, 'required'))).reduce((left, right) => left.filter((name) => right.includes(name)))
      const { description: _description, title: _title, nullable: _nullable, ...first } = flats[0]!.schema
      return inAll(flats, both({ ...first, properties, required }, base))
    }
    // A text or a whole record: the simplest one is taken, and the person sees that there is more.
    const simple = SCALARS.find((one) => kinds.includes(one)) ?? kinds[0]!
    const same = flats.filter((_, index) => kinds[index] === simple)
    if (same.length < flats.length || same.some(({ schema: one }) => kindOf(one).also.length > 0)) this.note('several_kinds', at, SAY_KIND[simple])
    return inAll(same, both(same.length === 1 ? { ...same[0]!.schema, type: TYPE_OF_KIND[simple] ?? field(same[0]!.schema, 'type') ?? null } : anyOfThem(same.map(({ schema: one }) => one), simple), base))
  }
}

/** A schema with what its references say, and the name that the file gives it. Null when it is not in the file. */
export function flatSchema(root: Fields, value: unknown): { schema: Fields; name: string | null } | null {
  return new Walk(root, 'output', 1, false, true).flat(value, { field: '', needed: true, level: 0 })
}

/** The shape of one schema of the file. The same schema gives the same shape. `anyNameOnTop`: keep names that a field cannot have, for the caller to rename. `asWritten`: only what the file says itself, for whoever compares two files, and not what a draft adds to it. `files`: whether a file has a place. */
export function shapeOf(root: Fields, value: unknown, use: Use, { anyNameOnTop = false, asWritten = false, files = null as Files } = {}): Shape {
  for (let levels = MOST_LEVELS; ; levels--) {
    const walk = new Walk(root, use, levels, anyNameOnTop, asWritten, files)
    const at = { field: '', needed: true, level: 0 }
    const schema = walk.convert(value, at)
    if (walk.tooMany && levels > 1) continue
    const flat = walk.flat(value, at)
    return { schema: walk.tooMany ? null : schema, notes: walk.tooMany ? [{ code: 'too_many', field: '', needed: true }] : walk.notes, missing: walk.missing, name: flat?.name ?? null }
  }
}
