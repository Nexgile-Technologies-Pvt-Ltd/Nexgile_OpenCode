/** What lies in several sources, in code: things with their key rules, matches of two lists without a common number, and the words of the company (`ontology/things`, `ontology/matches`, `ontology/words`). */
import type { Shape } from './data.ts'
import { DescriptionError, fieldsOf, headOf, inWords, isGroup, makeEntry, needs, only, said, type Compiler, type CopyFields, type Entry, type EntryFields, type Ref } from './entry.ts'
import type { NumberEntry, ObjectEntry } from './map.ts'

const ENTRY_FIELDS = ['title', 'description', 'companyMap', 'state', 'source', 'owner', 'valid', 'approved'] as const
const KEY_RULE = ['capitals', 'strip', 'stripEnd', 'after', 'before', 'only', 'zeros', 'values'] as const
const KEY_READING = [...KEY_RULE, 'join', 'byField'] as const

/** The names that the kit takes for each thing of the format, as in `MAP_FIELDS`. */
export const THING_FIELDS = {
  thing: ['in', 'leading', 'leads', ...ENTRY_FIELDS],
  part: ['source', 'object', 'key', ...KEY_READING, 'movedTo', 'firstBy', 'match', 'missing', 'fields'],
  missing: ['beside', 'noNumber'],
  keyRule: KEY_RULE,
  keyReading: KEY_READING,
  value: ['from', 'to'],
  word: ['also', 'avoid', 'language', 'standsFor', 'businessYear', 'workingDays', ...ENTRY_FIELDS],
  standsFor: ['thing', 'number'],
  businessYear: ['beginsIn', 'calledAfter'],
  workingDays: ['week', 'holidays', 'daysOff'],
  match: ['from', 'to', 'compare', 'sure', 'look', ...ENTRY_FIELDS],
  matchSide: ['object', 'changed'],
  compared: ['as', 'from', 'to'],
} as const

/** How a key of a source becomes the common one. The steps are done in the order in which they stand here, whatever the order in the code. */
export interface KeyRule {
  /** Small letters count as capital ones: `c-4711` is `C-4711`. */
  capitals?: true
  /** What is taken off the beginning, where it stands there: `C-`. */
  strip?: string
  /** What is taken off the end, where it stands there: `.0`. */
  stripEnd?: string
  /** Only what stands behind the first of these signs. */
  after?: string
  /** Only what stands before the first of these signs. */
  before?: string
  /** Everything else goes. */
  only?: 'digits' | 'letters_and_digits'
  /** `none`: the zeros in front go. A number: zeros are put in front until the key is so long. */
  zeros?: 'none' | number
  /** A fixed table, for sources that name the same thing differently. */
  values?: readonly { from: string; to: string }[]
}
/** The same for a key that can have several fields. */
export interface KeyReading<Names extends string = string> extends KeyRule {
  /** What stands between the fields in the common key. */
  join?: string
  /** A rule for one of the fields alone, in place of the one here. */
  byField?: { readonly [Name in Names]?: KeyRule }
}

/** What an answer does when rows have no partner in the other source, in whole percents of these rows. */
export interface MissingPartners {
  /** From more than so many on it stands beside the number, and not only below the answer. 2 when nothing is said. */
  beside?: number
  /** From more than so many on there is no number. 20 when nothing is said, and 100: there is always one. */
  noNumber?: number
}

/** Where a thing lies in one source. */
export interface ThingPart<F extends Shape = Shape> extends KeyReading<keyof F & string> {
  /** The connection in which it lies, when the part has another name. */
  source?: string
  /** What it is there. */
  object: Ref<ObjectEntry<F>>
  /** Its field that holds the number or the code by which the other sources know it too, or several of them. */
  key: (keyof F & string) | readonly (keyof F & string)[]
  /** Where a row can get another number: the field that holds the new one. A row in which it is filled belongs to the thing with that number, and is none of its own. */
  movedTo?: keyof F & string
  /** Where several rows are one thing, such as the letters of a claim: the field with the day or the time by which one of them is the first. Only that one counts. */
  firstBy?: keyof F & string
  /** In place of a rule, where this source has no number of the others: the match that finds the same ones by name, address and phone. A text is the id of a match that the package has as a file. */
  match?: Ref<MatchEntry> | string
  /** What an answer does when rows here have no partner in the other sources. */
  missing?: MissingPartners
  /** Fields that have another name here than in the thing: `{ name: 'account_name' }`. */
  fields?: { readonly [common: string]: keyof F & string }
}

export interface ThingSpec<Parts extends { readonly [source: string]: Shape }> extends EntryFields, CopyFields {
  /** Where it lies, by the name of the connection. */
  in: { readonly [Name in keyof Parts]: ThingPart<Parts[Name]> }
  /** The part that says which ones there are. Needed with two parts and more. */
  leading?: keyof Parts & string
  /** Which part counts for a field that several have. */
  leads?: { readonly [field: string]: keyof Parts & string }
}

export interface ThingEntry extends Entry<'things'> {
  // named again and first, as in `ObjectEntry`
  readonly part: 'things'
  /** The parts, for a number over this thing. */
  readonly in: { readonly [source: string]: ThingPart<any> }
}

/** A key rule in the words of the format. */
function ruleOf(rule: KeyRule) {
  const { capitals, strip, stripEnd, after, before, only: keep, zeros, values } = rule
  return said({ capitals, strip, strip_end: stripEnd, after, before, only: keep, zeros, values: values?.map((one, at) => { only(one, `values[${at}] of a key rule`, THING_FIELDS.value); return { ...one } }) })
}

/** The same with what is said for a key of several fields. */
export function readingOf(reading: KeyReading, what: string) {
  const { join, byField } = reading
  const each = byField && Object.fromEntries(Object.entries(byField).flatMap(([name, rule]) => {
    if (rule === undefined) return []
    only(rule, `The rule for "${name}" of ${what}`, THING_FIELDS.keyRule)
    return [[name, ruleOf(rule)]]
  }))
  return said({ ...ruleOf(reading), join, by_field: each })
}

/** The fields of a thing by the names that it gives them: those of its parts, one after the other. */
export function shapeOfThing(thing: ThingEntry, compiler: Compiler): Shape {
  const shape: Record<string, Shape[string]> = {}
  for (const [name, part] of Object.entries(thing.in)) {
    const { fields } = compiler.use(part.object as Ref<ObjectEntry>, `in.${name}.object`, 'objects')
    const own = new Map(Object.entries(part.fields ?? {}).map(([common, field]) => [field, common]))
    for (const [field, spec] of Object.entries(fields)) shape[own.get(field) ?? field] ??= spec
  }
  return shape
}

/** The same as it stands in the file. */
export function missingOf(missing: MissingPartners | undefined, what: string) {
  if (!missing) return undefined
  only(missing, `"missing" of ${what}`, THING_FIELDS.missing)
  return said({ beside: missing.beside, no_number: missing.noNumber })
}

/**
 * One thing that lies in several sources, such as the customer of the CRM and of the ERP. Each part says how its key becomes the common one.
 *
 * @example
 * export const oneCustomer = thing('customer', {
 *   in: {
 *     crm: { object: account, key: 'account_no', strip: 'C-', zeros: 'none', fields: { name: 'account_name' } }, // C-004711 becomes 4711
 *     erp: { object: kna1, key: 'kunnr', zeros: 'none' }, // 0000004711 becomes 4711
 *   },
 *   leading: 'crm', leads: { name: 'crm', country: 'erp' },
 *   state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null },
 * })
 */
export function thing<const Parts extends { readonly [source: string]: Shape }>(id: string, spec: ThingSpec<Parts>): ThingEntry {
  return makeEntry('things', id, { in: spec?.in }, (compiler) => {
    needs(spec, 'in')
    only(spec, 'A thing', THING_FIELDS.thing)
    if (!isGroup(spec.in)) throw new DescriptionError(`"in" says for each source what the thing is there: { crm: { object: account, key: 'account_no' } }. This is ${inWords(spec.in)}.`)
    const parts = Object.entries(spec.in as unknown as Record<string, ThingPart>).map(([name, part]) => {
      const what = `the part "${name}" of a thing`
      only(part, `The part "${name}" of a thing`, THING_FIELDS.part)
      needs(part, 'object', 'key')
      const { source, object, key, movedTo, firstBy, match, missing, fields } = part
      const { id: of } = compiler.use(object as Ref<ObjectEntry>, `in.${name}.object`, 'objects')
      return [name, said({ source, object: of, key: typeof key === 'string' ? key : [...key], ...readingOf(part, what), moved_to: movedTo, first_by: firstBy, match: match === undefined || typeof match === 'string' ? match : compiler.use(match, `in.${name}.match`, 'matches').id, missing: missingOf(missing, what), fields: fields && { ...fields } })] as const
    })
    return { ...headOf(id, spec), in: Object.fromEntries(parts), ...said({ leading: spec.leading, leads: spec.leads && { ...spec.leads } }), ...fieldsOf(spec) }
  })
}

/** What two records are compared by. */
export type MatchField = 'name' | 'street' | 'postalCode' | 'town' | 'country' | 'phone' | 'mail' | 'born' | 'number'
export interface MatchSide<F extends Shape = Shape> {
  object: Ref<ObjectEntry<F>>
  /** The field that says when a record was changed last. The company map asks by it each night only for what is new, and a Runtime does not need it. */
  changed?: keyof F & string
}
export interface MatchSpec<From extends Shape, To extends Shape> extends EntryFields, CopyFields {
  title: string
  /** The list whose records look for a partner. Each of them has one at most. */
  from: MatchSide<From>
  /** The list in which the partners are. */
  to: MatchSide<To>
  /** What is compared, with the fields of both sides. Several fields are read as one, in this order. At least the name, the phone, the mail address or a number. */
  compare: readonly { as: MatchField; from: readonly (keyof From & string)[]; to: readonly (keyof To & string)[] }[]
  /** From here on two records are the same thing, as a text: "0.95". "0.92" when nothing is said. */
  sure?: string
  /** From here on somebody should look, and below it they are two things. "0.6" when nothing is said. */
  look?: string
}
export type MatchEntry = Entry<'matches'>

/**
 * Two lists whose records have no number in common, such as the callers of the support and the accounts of the CRM: which fields are compared, and from where on a pair is sure.
 * What it finds is found for each question, with the rights of whoever asks.
 *
 * @example
 * export const callersAndAccounts = match('callers-and-accounts', {
 *   title: 'Callers and accounts', from: { object: caller }, to: { object: account },
 *   compare: [{ as: 'name', from: ['name'], to: ['account_name'] }, { as: 'town', from: ['town'], to: ['town'] }],
 *   state: 'draft', source: { kind: 'person', ref: 'The head of the support' }, owner: role('support-head'), valid: { from: '2027-01-01', until: null },
 * })
 */
export function match<From extends Shape, To extends Shape>(id: string, spec: MatchSpec<From, To>): MatchEntry {
  return makeEntry('matches', id, {}, (compiler) => {
    needs(spec, 'title', 'from', 'to', 'compare')
    only(spec, 'A match', THING_FIELDS.match)
    if (!Array.isArray(spec.compare)) throw new DescriptionError(`"compare" is a list of what is compared: [{ as: 'name', from: ['name'], to: ['company'] }]. This is ${inWords(spec.compare)}.`)
    const side = (name: 'from' | 'to') => {
      only(spec[name], `"${name}" of a match`, THING_FIELDS.matchSide)
      needs(spec[name], 'object')
      const { object, changed } = spec[name]
      return said({ object: compiler.use(object as unknown as Ref<ObjectEntry>, `${name}.object`, 'objects').id, changed })
    }
    return {
      ...headOf(id, spec), from: side('from'), to: side('to'),
      compare: spec.compare.map((one, at) => {
        only(one, `compare[${at}] of a match`, THING_FIELDS.compared)
        needs(one, 'as', 'from', 'to')
        return { as: one.as, from: [...one.from], to: [...one.to] }
      }),
      ...said({ sure: spec.sure, look: spec.look }),
      ...fieldsOf(spec),
    }
  })
}

export interface WordSpec extends EntryFields, CopyFields {
  /** The word, as people say it. */
  title: string
  /** What it means, in a few sentences. */
  description: string
  /** Other words that mean the same. */
  also?: readonly string[]
  /** Words that people should not use for it. */
  avoid?: readonly string[]
  /** The language of the word, such as "en" or "de". Without it, it holds in every language. */
  language?: string
  /** The thing or the number of the map that it stands for. */
  standsFor?: { thing: Ref<ThingEntry>; number?: never } | { number: Ref<NumberEntry>; thing?: never }
  /**
   * The word is the business year of the company, which begins on the first day of this month: `{ beginsIn: 10, calledAfter: 'end' }`. `calledAfter` says whether "business year 2026" is the one that
   * begins in 2026 (`start`) or that ends in it (`end`). Without it both years have to be said: 2025/26. Such a word stands for nothing else.
   */
  businessYear?: { beginsIn: number; calledAfter?: 'start' | 'end' }
  /**
   * The word is the working days of the company: `{ holidays: 'de-be', daysOff: ['2026-12-24', '2026-12-31'] }`. `working_days_between(start, end)` in a question or in a number of the map counts these days.
   * `week` has the days of the week on which the company works, from Monday to Friday without it. `holidays` is a country or a region whose public holidays are left out, and `daysOff` are the days on which the
   * company is closed beside them. Such a word stands for nothing else.
   */
  workingDays?: { week?: readonly ('mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun')[]; holidays?: string; daysOff?: readonly string[] }
}

/**
 * A word of the company: what people say, what they mean by it, and which thing or number it stands for.
 *
 * @example
 * export const customerWord = word('customer', {
 *   title: 'Customer', description: 'A company that has ordered from us at least once.', also: ['client'], avoid: ['debtor'], language: 'en', standsFor: { thing: oneCustomer },
 *   state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null },
 * })
 */
export function word(id: string, spec: WordSpec): Entry<'words'> {
  return makeEntry('words', id, {}, (compiler) => {
    needs(spec, 'title', 'description')
    only(spec, 'A word', THING_FIELDS.word)
    const { also, avoid, language, standsFor, businessYear, workingDays } = spec
    if (standsFor) only(standsFor, '"standsFor"', THING_FIELDS.standsFor)
    if (businessYear) only(businessYear, '"businessYear"', THING_FIELDS.businessYear)
    if (workingDays) only(workingDays, '"workingDays"', THING_FIELDS.workingDays)
    return {
      ...headOf(id, spec),
      ...said({
        also: also && [...also], avoid: avoid && [...avoid], language,
        stands_for: standsFor && said({ thing: standsFor.thing && compiler.use(standsFor.thing, 'standsFor.thing', 'things').id, number: standsFor.number && compiler.use(standsFor.number, 'standsFor.number', 'numbers').id }),
        business_year: businessYear && said({ begins_in: businessYear.beginsIn, called_after: businessYear.calledAfter }),
        working_days: workingDays && said({ week: workingDays.week && [...workingDays.week], holidays: workingDays.holidays, days_off: workingDays.daysOff && [...workingDays.daysOff] }),
      }),
      ...fieldsOf(spec),
    }
  })
}
