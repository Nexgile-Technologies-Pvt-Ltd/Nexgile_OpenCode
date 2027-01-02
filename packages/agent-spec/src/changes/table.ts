/**
 * How each field of the format is compared: the one list that `describeChanges` follows. A new field of PKG-1 needs a line here, and
 * `__tests__/table.test.ts` fails until it has one.
 */
import { looserAt } from '../judges/severity.ts'
import { USUAL_SENSE_LEAST } from '../content-rules/fit.ts'
import { USUAL_JUDGED_PLACES, USUAL_MOST } from '../content-rules/judged/format.ts'
import { HIDDEN_DATES, HIDDEN_LINKS, WHOLLY_HIDDEN } from '../content-rules/words.ts'
import { BY_SEVERITY, type Follow, FOLLOWS, SEVERITIES, type Severity, severityOfRule, USUAL_FOLLOWS } from '../content-rules/severity.ts'
import { USUAL_BELOW, USUAL_LEAST } from '../schema/answer-sources.ts'
import { compareDecimals } from '../schema/data.ts'
import type { JudgeSeverity } from '../schema/judges.ts'
import { bordersOf, type Missing } from '../schema/missing.ts'
import { ANSWER_CLOCKS, DECIMAL_PATTERN, durationMs, type Json } from '../schema/values.ts'
import { USUAL_SCRIPT_LIMITS } from '../schema/script-words.ts'
import { USUAL_GROUPS_AT_ONCE, USUAL_PLANS, USUAL_VOTES, USUAL_WITHOUT_GAIN } from '../schema/workflows.ts'
import { USUAL_TRIES_OF_CHECKS, USUAL_WAIT_FOR_CHECKS, USUAL_WORKBENCH } from '../schema/workbench.ts'
import { PICTURE_KIND } from '../schema/written-files.ts'
import {
  bringsIn, count, duration, flip, forAction, forOthers, gives, guards, ifMatters, largest, least, less, letsThrough, level, money, more, neutral, onTheWay, rank, smallest, unclear, whenDone, yes,
  type Compare, type RiskRule,
} from './risk.ts'
import { compareConditions } from './conditions.ts'
import { daysOfWord, writeWorkingDays } from '../working-days/index.ts'
import { canonical } from './values.ts'
import type { ChangeKind, Thing } from './types.ts'

export type JsonObject = { [key: string]: Json }

interface Optional {
  /** The field may be left out, and nothing holds instead of it. */
  optional?: true
  /** What holds when the field is left out. */
  absent?: (parent: JsonObject) => Json
  /** Only a field of these types has it. */
  types?: readonly string[]
  /** Only a field right in the input of an action has it. */
  inAction?: true
  /** Its name in the key of a change, when a field with the same name says something else in another form. */
  called?: string
}

export type Field =
  /** How the thing is found, so another one is "renamed" or another kind. For the format of the package: there is only one. */
  | { as: 'id' }
  /** One value, compared as a whole. `covers`: the fields inside it. `means`: what a page shows of it. `same`: `24h` is `1d`. `only`: it has one value, and is there or not. */
  | ({ as: 'value'; risk: RiskRule; covers?: readonly string[]; means?: (value: Json | undefined) => Json | undefined; same?: (a: Json, b: Json) => boolean; only?: true } & Optional)
  /** A text for people or for a model, in which single words change. */
  | ({ as: 'text'; risk?: RiskRule } & Optional)
  /** A condition or a calculation. The same one with other spaces is no change. `inRows`: one over the rows of a table. */
  | ({ as: 'expression'; risk: RiskRule; inRows?: true } & Optional)
  /** A group of fields. */
  | ({ as: 'group'; shape: Shape; risk?: RiskRule } & Optional)
  /** Values without an order, each there once. `whole`: leaving the list out is not the same as an empty list. `expressions`: each is one. */
  | ({ as: 'set'; one: RiskRule; whole?: RiskRule; expressions?: true } & Optional)
  /** By a name: a fixed value or a text with references. `expressions`: each is one, or a cell such as `{ expr: "…" }`. */
  | ({ as: 'values'; one: RiskRule; expressions?: 'text' | 'cell'; covers?: readonly string[] } & Optional)
  /** Things with an id or a name. `ordered`: another order means something else, and then it is this risk. */
  | ({ as: 'things'; by: 'id' | 'name'; shape: NamedShape; one: RiskRule; ordered?: (parent: JsonObject) => boolean; moved?: RiskRule } & Optional)
  /** Things without a name. `like`: what two of them share when one is the other one, changed. `expression`: the field that holds one. */
  | ({ as: 'items'; covers: readonly string[]; like: (item: JsonObject) => string; one: RiskRule; expression?: string; inRows?: true } & Optional)
  /** The shape of an input, an output or a field. */
  | ({ as: 'data'; in?: Thing['what'] } & Optional)
  | ({ as: 'limits'; covers: readonly string[] } & Optional)
  /** `steps.ts` compares them by their ids through the whole workflow. */
  | ({ as: 'steps' } & Optional)

export interface Shape {
  /** The first part of the keys. */
  name: string
  fields: Readonly<Record<string, Field>>
  /** Fields that other shapes have too, with the keys of their own shape. */
  and?: Shape
  /** Forms with other fields: the kinds of a step, the ways to decide a rule. Another form is one change, with the key `<name>.kind`. */
  forms?: { of: (value: JsonObject) => string; shapes: Readonly<Record<string, Shape>>; risk: RiskRule }
  /** What a page calls one of these things. */
  what?: Thing['what']
}
/** A shape of which there are several in one file. Without a name for them nobody reads which one is meant. */
export interface NamedShape extends Shape {
  what: Thing['what']
}

/** The key of a field. Every key is written with `_`, also of a field that another form of files writes with a hyphen. */
export const keyOf = (of: Shape, name: string, field: Field): string => `${of.name}.${(('called' in field && field.called) || name).replaceAll('-', '_')}`

const value = (risk: RiskRule = neutral, more: Partial<Extract<Field, { as: 'value' }>> = {}): Field => ({ as: 'value', risk, ...more })
/** A length of time. `24h` and `1d` are the same. */
const time = (risk: RiskRule = neutral, more: Partial<Extract<Field, { as: 'value' }>> = {}): Field => value(risk, { same: (a, b) => durationMs(a as string) === durationMs(b as string), ...more })
/** `5000` and `5000.00` are the same. */
const sameAmount = { same: (a: Json, b: Json) => (typeof a === 'string' && typeof b === 'string' ? DECIMAL_PATTERN.test(a) && DECIMAL_PATTERN.test(b) && compareDecimals(a, b) === 0 : a === b) }
const id: Field = { as: 'id' }
const text: Field = { as: 'text' }
const optionalText: Field = { as: 'text', optional: true }
const optional = { optional: true } as const
const absent = (holds: Json) => ({ absent: () => holds })
/** With pictures, words of the agent go to one more model. The other kinds of files stay in the case, whatever they are. */
const givesPictures: RiskRule = (before, after, around) => ((before ?? after) === PICTURE_KIND ? gives()(before, after, around) : 'neutral')
/** A script of a page runs on the computer of whoever opens it, and a picture from outside tells its server who that is. */
const givesPage: RiskRule = (before, after, around) => gives()(own(before, 'html'), own(after, 'html'), around)
const own = (thing: Json | undefined, field: string) => (thing as JsonObject | undefined)?.[field]

// --- Shapes of data ---------------------------------------------------------------------------------------------------------------------

const range = { min: onTheWay(less(least)), max: onTheWay(more(largest)) }
const choices: Field = { as: 'set', one: onTheWay(gives()), whole: onTheWay(guards()), optional: true }

/** Without the fields that only some types have. */
const dataCommon: Shape['fields'] = {
  title: value(neutral, optional),
  description: optionalText,
  nullable: value(onTheWay(more(yes)), absent(false)),
}
const dataTypes: Record<string, Shape> = {
  string: {
    name: 'data',
    fields: {
      type: id,
      format: value(onTheWay(unclear), optional),
      enum: choices,
      minLength: value(onTheWay(less(smallest)), optional),
      maxLength: value(onTheWay(more(count)), optional),
      minimum: value(range.min, { ...optional, ...sameAmount }),
      maximum: value(range.max, { ...optional, ...sameAmount }),
      currency: value(onTheWay(unclear), optional),
      currency_field: value(onTheWay(unclear), optional),
      sent_as: value(onTheWay(unclear), { ...optional, only: true }),
      types: choices,
      max_bytes: value(onTheWay(more(count)), optional),
      // where the pages go and what they may cost, the area says
      reading: value(neutral, optional),
      database: value(onTheWay(unclear), optional),
      // without it, whoever fills in the field says who the person is: a model, or a step
      from_person: value(guards(), { ...optional, inAction: true }),
    },
  },
  integer: { name: 'data', fields: { type: id, enum: choices, minimum: value(range.min, optional), maximum: value(range.max, optional) } },
  boolean: { name: 'data', fields: { type: id } },
  array: { name: 'data', fields: { type: id, items: { as: 'data', in: 'items' }, minItems: value(onTheWay(less(smallest)), optional), maxItems: value(onTheWay(more(count)), optional) } },
  // compare.ts goes through the fields itself, because "required" belongs to each of them
  object: { name: 'data', fields: { type: id, properties: { as: 'data', in: 'field' }, required: { as: 'set', one: onTheWay(guards()), optional: true } } },
}
export const DATA: Shape = { name: 'data', fields: dataCommon, forms: { of: (data) => data.type as string, shapes: dataTypes, risk: onTheWay(unclear) } }

/** What agents may do with a column: more of it is riskier. One thing instead of another is neither. */
const rights: Compare = (before, after) => {
  const [was, is] = [before, after].map((may) => (Array.isArray(may) ? may : [])) as [Json[], Json[]]
  const [gone, come] = [was.some((right) => !is.includes(right)), is.some((right) => !was.includes(right))]
  return gone && come ? null : come ? 1 : gone ? -1 : 0
}

/** How bad the results are that are not good: a finding that becomes a smaller one holds nothing back any more. */
const strictness: Compare = (before, after) => {
  const [was, is] = [before, after].map((severity) => (typeof severity === 'object' && severity !== null ? (severity as JudgeSeverity) : undefined))
  // on whatever scale, so all results count
  const all = { least: 0, goodFrom: 101 }
  const [looser, stricter] = [looserAt(is, was, all).length > 0, looserAt(was, is, all).length > 0]
  return looser && stricter ? null : stricter ? 1 : looser ? -1 : 0
}

const OBJECT_FIELD: NamedShape = {
  name: 'object_field',
  what: 'field',
  and: DATA,
  fields: {
    column: value(neutral, optional),
    personal: value(less(yes), absent(false)),
    ignore_changes: value(more(yes), absent(false)),
    // another way of writing finds other days, or none
    written: value(unclear, { ...optional, types: ['string'] }),
    // with it, sums that nobody had refused before are refused, and the other way round
    tax: value(unclear, { ...optional, types: ['string'] }),
    // every sum and every limit is another number with it
    kept_in: value(unclear, { ...optional, types: ['string'] }),
    rate: value(unclear, { ...optional, covers: ['from', 'to'], types: ['string'] }),
    unit: value(unclear, { ...optional, types: ['string', 'integer'] }),
    unit_field: value(unclear, { ...optional, types: ['string', 'integer'] }),
    also: { as: 'set', one: neutral, optional: true },
    agents_may: value(more(rights), { ...absent('never'), same: (a, b) => rights(a, b) === 0 }),
    examples: { as: 'set', one: neutral, optional: true, types: ['string', 'integer'] },
    // another meaning of a word gives another answer
    value_words: { as: 'items', covers: ['word', 'values'], like: (item) => String(item.word), one: unclear, optional: true, types: ['string', 'integer'] },
  },
}

// --- What every entry of the business map says ------------------------------------------------------------------------------------------

const SOURCE_FIELDS = ['kind', 'ref', 'place', 'quote', 'digest', 'read_at', 'found_by', 'found_by.method', 'found_by.share', 'found_by.model', 'found_by.prompt']

const ENTRY: Shape = {
  name: 'entry',
  fields: {
    id,
    title: value(),
    description: optionalText,
    state: value(),
    source: value(neutral, { covers: SOURCE_FIELDS, means: (source) => (source === undefined || Array.isArray(source) ? source : [source]) }),
    owner: value(),
    valid: { as: 'group', shape: { name: 'entry.valid', fields: { from: value(), until: value() } } },
    approved: value(neutral, { ...optional, covers: ['by', 'at', 'digest', 'tested', 'note'] }),
  },
}
/** Only what is approved and holds today leads to an action: the gateway refuses it when the action, its rule, its object or its read does not. */
const HOLDING_ENTRY: Shape = {
  name: 'entry',
  fields: {
    ...ENTRY.fields,
    state: value(more(level((state) => (state === 'approved' ? 1 : 0)))),
    valid: { as: 'group', shape: { name: 'entry.valid', fields: { from: value(less(day)), until: value(more(day)) } } },
  },
}

/** Since when this text counts in the company map, for a kind that a project can take from there (#2437). The text itself says what the entry does. */
const copied = <S extends Shape>(shape: S): S => ({ ...shape, fields: { ...shape.fields, company_map: value(neutral, optional) } })

/** Days of the form 2027-01-31 have the order of their texts. Null is no last day. */
function day(a: Json | undefined, b: Json | undefined): number {
  const [x, y] = [a ?? '9999-99-99', b ?? '9999-99-99'] as [string, string]
  return x === y ? 0 : y > x ? 1 : -1
}

// --- Calls ------------------------------------------------------------------------------------------------------------------------------

const query: Field = { as: 'values', one: unclear, optional: true }
const http = {
  method: value(unclear),
  path: value(unclear),
  query,
  headers: query,
  // the same file arrives in another way
  as: value(unclear, optional),
  body: value(unclear, optional),
  xml: value(unclear, optional),
  soap: value(unclear, { ...optional, covers: ['version', 'action', 'header', 'body'] }),
  answer: value(unclear, { ...optional, covers: ['kind', 'namespaces', 'name'] }),
  is_error: { as: 'expression', risk: unclear, optional: true },
} satisfies Shape['fields']
const TOOL: Shape = { name: 'call', fields: { tool: value(unclear), digest: value(unclear) } }
/** A skill of an agent of another platform. What it is told leaves the company. */
const askedSkill = (who: 'agent' | 'person'): Shape => ({ name: 'agent_call', fields: { skill: value(unclear), digest: value(unclear), message: { as: 'text', risk: unclear, optional: true }, data: { as: 'values', one: unclear, optional: true }, asks_back: value(unclear, absent(who)) } })
const FUNCTION: Shape = { name: 'call', fields: { function: value(unclear), version: value(unclear) } }
/** What a ready connection does. */
const APP = { action: value(unclear), version: value(unclear), values: { as: 'values', one: unclear, optional: true } } satisfies Shape['fields']
/** What a read gives at most, and how old it may be. */
const rows = { limit: value(more(count)), behind: time(more(level((old) => (old === undefined ? 0 : durationMs(old as string)!))), optional) } satisfies Shape['fields']

/** Of what age, for which country and in which language is searched on the web. */
const ofTheWeb = { since: value(unclear, optional), until: value(unclear, optional), country: value(unclear, optional), language: value(unclear, optional) } satisfies Shape['fields']

/** A folder, or a record that has files. */
const FILE_PLACE = { covers: ['table', 'record'] }
const callForm = (call: JsonObject): string => ('git' in call ? 'git' : 'action' in call ? 'app' : 'method' in call ? 'http' : 'tool' in call ? 'tool' : 'resource' in call ? 'resource' : 'prompt' in call ? 'prompt' : 'skill' in call ? 'skill' : 'function' in call ? 'function' : 'query' in call ? 'query' : 'question' in call ? 'question' : 'search' in call ? 'search' : 'facts' in call ? 'facts' : 'ask_facts' in call ? 'ask_facts' : 'ask_web' in call ? 'ask_web' : 'page' in call ? 'page' : 'browse' in call ? 'browse' : 'files_in' in call ? 'files' : 'fetch' in call ? 'fetch' : 'put' in call ? 'put' : 'make_folder' in call ? 'make_folder' : 'remove_file' in call ? 'remove_file' : 'change' in call ? 'record' : 'table')

const READ_CALL: Shape = {
  name: 'call',
  fields: {},
  forms: {
    of: callForm,
    risk: unclear,
    shapes: {
      http: { name: 'call', fields: { ...http, answer: value(unclear, { ...optional, covers: ['kind', 'namespaces', 'separator', 'columns', 'decimal_sign', 'limit', 'name'] }) } },
      tool: TOOL,
      skill: askedSkill('agent'),
      table: {
        name: 'call',
        fields: {
          table: value(unclear),
          columns: { as: 'values', one: unclear },
          where: { as: 'items', covers: ['column', 'is', 'value'], like: (item) => String(item.column), one: guards(), optional: true },
          person: value(guards(), { ...optional, covers: ['column'] }),
          order: value(neutral, { ...optional, covers: ['column', 'direction'] }),
          whole_table: value(gives(), { ...optional, only: true }),
          ...rows,
        },
      },
      query: { name: 'call', fields: { query: value(unclear), person: value(guards(), optional), ...rows } },
      question: { name: 'call', fields: { question: { as: 'set', one: gives() }, things: { as: 'set', one: gives(), optional: true }, across: { as: 'set', one: gives(), optional: true }, given_tables: value(gives(), { ...optional, only: true }), person: value(guards(), optional), ...rows } },
      search: { name: 'call', fields: { search: value(unclear), things: { as: 'set', one: gives(), optional: true }, across: { as: 'set', one: gives(), optional: true }, about: value(unclear, optional), by: value(unclear, absent('words')), where: { as: 'items', covers: ['field', 'is', 'value', 'case', 'today', 'or_empty'], like: (item) => String(item.field), one: guards(), optional: true }, age: value(unclear, { covers: ['counts', 'half_after_days', 'never_below', 'day', 'field'], ...optional }), holds_on: value(unclear, optional), limit: value(more(count), optional), finds: value(unclear, absent('pages')), ...ofTheWeb } },
      resource: { name: 'call', fields: { resource: value(unclear) } },
      prompt: { name: 'prompt', fields: { prompt: value(unclear), digest: value(unclear), values: { as: 'values', one: unclear, optional: true } } },
      facts: { name: 'call', fields: { facts: value(unclear), to: value(unclear, optional), steps: value(more(count)), limit: rows.limit } },
      ask_facts: { name: 'call', fields: { ask_facts: value(unclear), limit: rows.limit } },
      ask_web: { name: 'call', fields: { ask_web: value(unclear), ...ofTheWeb } },
      page: { name: 'call', fields: { page: value(unclear), about: value(unclear, optional), limit: rows.limit } },
      browse: { name: 'browser', fields: { browse: value(unclear), steps: value(gives(), optional) } },
      function: FUNCTION,
      app: { name: 'call', fields: { ...APP, limit: value(more(count), optional) } },
      files: { name: 'call', fields: { files_in: value(unclear, FILE_PLACE), named: value(unclear, optional), limit: rows.limit } },
      fetch: { name: 'call', fields: { fetch: value(unclear), from: value(unclear, { ...optional, covers: ['table', 'record'] }) } },
      git: { name: 'call', fields: { git: value(unclear), limit: value(more(count), optional) } },
    },
  },
}
const ACTION_CALL: Shape = {
  name: 'call',
  fields: {},
  forms: {
    of: callForm,
    risk: unclear,
    shapes: {
      http: { name: 'call', fields: http },
      tool: TOOL,
      skill: askedSkill('person'),
      record: { name: 'call', fields: { table: value(unclear), change: value(unclear), record: value(unclear, optional), values: { as: 'values', one: unclear } } },
      function: FUNCTION,
      app: { name: 'call', fields: APP },
      put: {
        name: 'call',
        fields: {
          put: value(unclear),
          into: value(unclear, FILE_PLACE),
          name: value(unclear, optional),
          // what takes the place of another file can lose something
          when_there: value(more(level((way) => (way === 'replace' ? 2 : way === 'rename' || way === 'both' ? 1 : 0))), absent('refuse')),
        },
      },
      make_folder: { name: 'call', fields: { make_folder: value(unclear) } },
      remove_file: { name: 'call', fields: { remove_file: value(unclear), from: value(unclear, { ...optional, covers: ['table', 'record'] }) } },
      // without it, only a branch gets more for which a pull request is open
      git: { name: 'call', fields: { git: value(unclear), new_branch: value(gives(), { ...optional, only: true }) } },
    },
  },
}

// --- Actions ----------------------------------------------------------------------------------------------------------------------------

/** What a person outside reads before they answer, and what stands in a mailbox. */
const mailText: Field = { as: 'text', risk: unclear }
const maybeText: Field = { ...mailText, optional: true }
const MAIL_WORDS: Shape = {
  name: 'mail',
  fields: {
    subject: mailText, text: mailText, page: maybeText, button: maybeText, no: maybeText,
    facts: { as: 'items', covers: ['label', 'value'], like: (fact) => String(fact.label), one: unclear, optional: true },
  },
}
const QUESTION_WORDS: Shape = {
  name: 'mail',
  and: MAIL_WORDS,
  // the words around the same fields and choices: what an answer means stands in the form
  fields: { fields: value(neutral, { ...optional, covers: ['label', 'help', 'options'] }) },
}
const mailWith = (words: Shape): Field => {
  const language: Field = { as: 'group', shape: words, risk: unclear, optional: true }
  return { as: 'group', shape: { name: 'mail', fields: { texts: { as: 'group', shape: { name: 'mail.texts', fields: { en: language, de: language } } }, allow: { as: 'set', one: gives(), optional: true }, design: value(neutral, optional) } }, risk: unclear, optional: true }
}
/** So many of them have to say yes. Null: with one of each group, nobody can say it from the word. */
const yesNeeded = (enough: Json | undefined): number | null => (enough === undefined ? 0 : enough === 'one' ? 1 : enough === 'all' ? Infinity : typeof enough === 'number' ? enough : null)
const compareEnough: Compare = (a, b) => {
  const [before, after] = [yesNeeded(a), yesNeeded(b)]
  return before === null || after === null ? null : before === after ? 0 : after > before ? 1 : -1
}
/** More people outside who can answer, fewer of them who have to say yes, more time for it, and more that they can open. */
const outsideWith = (own: Readonly<Record<string, Field>>): Field => ({
  as: 'group',
  shape: {
    name: 'outside',
    fields: {
      people: { as: 'items', covers: ['email', 'name', 'language', 'group'], like: (person) => String(person.email), one: gives() },
      enough: value(less(compareEnough), optional),
      ...own,
      remind: time(neutral, optional),
      end: time(more(duration), optional),
      files: { as: 'set', one: gives(), optional: true },
    },
  },
  risk: gives(),
  optional: true,
})

/** Everybody on the internet can use one more tool, or one of them without proving who they are. */
const givesVisitors: RiskRule = (before, after, around) =>
  before === undefined || after === undefined ? gives()(before, after, around) : guards()(own(before, 'proof'), own(after, 'proof'), around)
const publicWords: Field = {
  as: 'group',
  optional: true,
  risk: neutral,
  shape: {
    name: 'public.words',
    // what becomes of the data is a promise, and the rest are words
    fields: { name: value(neutral), greeting: { as: 'text', risk: neutral }, data: { as: 'text', risk: unclear }, questions: { as: 'set', one: neutral, optional: true }, closed: { as: 'text', risk: neutral, optional: true }, other_way: { as: 'text', risk: neutral, optional: true } },
  },
}
/** An agent for people without an account. */
const PUBLIC: Field = {
  as: 'group',
  optional: true,
  risk: gives(),
  shape: {
    name: 'agent.chat.public',
    fields: {
      tools: { as: 'items', covers: ['use', 'proof', 'proof.email', 'proof.number', 'proof.asks', 'proof.asks.en', 'proof.asks.de'], like: (one) => String(one.use), one: givesVisitors },
      texts: { as: 'group', shape: { name: 'public.texts', fields: { en: publicWords, de: publicWords } } },
      look: { as: 'group', optional: true, risk: neutral, shape: { name: 'public.look', fields: { color: value(neutral, optional), sign: value(neutral, optional) } } },
      privacy: value(unclear, optional),
      hand_over: { as: 'group', optional: true, risk: gives('unclear'), shape: { name: 'public.hand_over', fields: { workflow: value(unclear), contact: value(unclear), message: value(unclear), talk: value(gives(), optional) } } },
    },
  },
}

const twice = (length: Json): string => `${Number((length as string).slice(0, -1)) * 2}${(length as string).slice(-1)}`
const giveUp = time(more(duration), { absent: (parent) => twice(parent.deadline!) })
/** The same length takes longer when only a part of the time counts. */
const answerClock = value(more(rank('all_time', ...ANSWER_CLOCKS)), absent('all_time'))

/** Whoever is named there cannot decide any more. */
const neverBy: Field = { as: 'set', one: guards(), optional: true, expressions: true }

/** Alone, nobody else looks at the request, and nobody else reads it. So nobody can say which of the two guards more. */
const ownRequests: RiskRule = (before, after, around) => (before && after && own(before, 'only') !== own(after, 'only') ? 'unclear' : gives('neutral')(before, after, around))

/** A smaller sum over a longer time brings in a person more often. Of what is added up, and for whom, nobody can say that. */
const addedUp: RiskRule = (before, after, around) => {
  const [from, to] = [before, after].map((one) => (own(one, 'over') === 'none' ? undefined : one))
  if (from === undefined || to === undefined) return guards('neutral')(from, to, around)
  if (['sum_of', 'currency', 'same', 'name'].some((name) => canonical(own(from, name)) !== canonical(own(to, name)))) return 'unclear'
  const risks = new Set([more(level((value) => Number(value)))(own(from, 'over'), own(to, 'over'), around), less(duration)(own(from, 'within'), own(to, 'within'), around)])
  return risks.has('riskier') && risks.has('safer') ? 'unclear' : risks.has('riskier') ? 'riskier' : risks.has('safer') ? 'safer' : 'neutral'
}

/** A place that is known for a longer time, or a first one that nobody is asked about: fewer are asked about. Of where it goes, and for whom, nobody can say that. */
const asBefore: RiskRule = (before, after, around) => {
  const [from, to] = [before, after].map((one) => (own(one, 'to') === 'anywhere' ? undefined : one))
  if (from === undefined || to === undefined) return guards('neutral')(from, to, around)
  if (['to', 'for', 'name'].some((name) => canonical(own(from, name)) !== canonical(own(to, name)))) return 'unclear'
  const risks = new Set([more(duration)(own(from, 'within'), own(to, 'within'), around), more(level((value) => (value === 'fine' ? 1 : 0)))(own(from, 'first') ?? 'ask', own(to, 'first') ?? 'ask', around)])
  return risks.has('riskier') && risks.has('safer') ? 'unclear' : risks.has('riskier') ? 'riskier' : risks.has('safer') ? 'safer' : 'neutral'
}

const APPROVAL: Shape = {
  name: 'approval',
  fields: {},
  forms: {
    of: (approval) => (approval.when === 'never' ? 'never' : 'needed'),
    risk: less(level((approval) => (own(approval, 'when') === 'never' ? 0 : 1))),
    shapes: {
      never: { name: 'approval', fields: { when: id, reason: text } },
      needed: {
        name: 'approval',
        fields: {
          when: { as: 'expression', risk: (before, after, around) => bringsIn(before === 'always' ? undefined : before, after === 'always' ? undefined : after, around) },
          by: value(unclear),
          people: value(less(count), absent(1)),
          deadline: time(more(duration)),
          stand_in: value(unclear),
          give_up: giveUp,
          clock: answerClock,
          never_by: neverBy,
          in_parts: value(addedUp, { ...optional, covers: ['sum_of', 'currency', 'over', 'within', 'same', 'name', 'reason'] }),
          as_before: value(asBefore, { ...optional, covers: ['to', 'for', 'within', 'first', 'name', 'reason'] }),
          own: value(ownRequests, { ...optional, covers: ['reason', 'only'] }),
          together: value(
            more((a, b) => {
              if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? 1 : -1
              return money(own(a, 'max_amount'), own(b, 'max_amount'))
            }),
            { ...optional, covers: ['max_amount', 'max_amount.amount', 'max_amount.currency', 'reason'] },
          ),
          mail: mailWith(MAIL_WORDS),
          outside: outsideWith({}),
        },
      },
    },
  },
}

/** Whether somebody hears of it when this changes back what a person has changed. */
const changedSince: RiskRule = (before, after, around) => more(level((then) => (then === 'do_it' ? 2 : then === 'ask' ? 0 : 1)))(own(before, 'then'), own(after, 'then'), around)

/** A list of fields by name: one more means `more`, one less the contrary, and another word for the same one changes nothing of who hears of it. */
const namedFields = (more: 'safer' | 'riskier'): RiskRule => (before, after) => {
  const [a, b] = [Object.keys((before ?? {}) as object), Object.keys((after ?? {}) as object)]
  const [isMore, isLess] = [b.some((name) => !a.includes(name)), a.some((name) => !b.includes(name))]
  return isMore && isLess ? 'unclear' : isMore ? more : isLess ? (more === 'safer' ? 'riskier' : 'safer') : more === 'safer' ? 'unclear' : 'neutral'
}

const CHECK: Shape = {
  name: 'check',
  fields: {
    read: value(unclear),
    with: { as: 'values', one: unclear, optional: true },
    expect: { as: 'expression', risk: letsThrough },
    // without it nobody sees that a system did it twice
    times: { as: 'expression', risk: (before, after) => (before === undefined ? 'safer' : after === undefined ? 'riskier' : 'unclear'), optional: true },
    late: time(more(duration), absent('5m')),
    // without it a person is asked about a value, and about a state nobody
    changed_since: value(changedSince, { ...optional, covers: ['then', 'reason'] }),
    // with it somebody hears more, and with a field that may differ nobody hears of it
    same: value(namedFields('safer'), optional),
    may_differ: value(namedFields('riskier'), optional),
  },
}

/** The same key is done once. With more parts, fewer orders are the same. */
const keyParts: RiskRule = (before, after) => {
  const [a, b] = [before as string[], after as string[]]
  const [grown, shrunk] = [a.every((part) => b.includes(part)), b.every((part) => a.includes(part))]
  return grown && shrunk ? 'neutral' : grown ? 'riskier' : shrunk ? 'safer' : 'unclear'
}

const ACTION: Shape = {
  name: 'action',
  and: HOLDING_ENTRY,
  fields: {
    object: value(unclear),
    connection: value(unclear),
    call: { as: 'group', shape: ACTION_CALL },
    input: { as: 'data', in: 'input' },
    output: { as: 'data', in: 'output', optional: true },
    effect: value(more(rank('reversible', 'compensated', 'final'))),
    undo: value(less(level((undo) => (undo === null ? 0 : 1)), 'unclear')),
    key: value(keyParts),
    key_sent_as: value(more(level((sent) => (sent === 'none' ? 1 : 0)), 'unclear'), { covers: ['header', 'field'] }),
    check: { as: 'group', shape: CHECK },
    limit: { as: 'limits', covers: ['sum_of', 'currency', 'max', 'per', 'for', 'count_of', 'reason'] },
    approval: { as: 'group', shape: APPROVAL },
    depends_on: { as: 'set', one: guards(), whole: gives(), optional: true },
    unanswered_letter: value(more(rank('ask', undefined, 'send')), optional),
  },
}

// --- The rest of the business map -------------------------------------------------------------------------------------------------------

/** More rows for a role are riskier. Undefined: the role is not named, and sees none. */
const seesRows: RiskRule = (before, after) => {
  if (before === undefined || after === undefined) return before === undefined ? 'riskier' : 'safer'
  const [was, is] = [before, after].map((rows) => own(rows, 'where') as string | undefined)
  const change = compareConditions(was, is, { inRows: true })
  return change === 'wider' ? 'riskier' : change === 'narrower' ? 'safer' : change === 'same' ? 'neutral' : 'unclear'
}
const QUESTIONS: Shape = {
  name: 'object.questions',
  fields: {
    connection: value(unclear),
    also: { as: 'set', one: neutral, optional: true },
    rows: { as: 'items', covers: ['who', 'where', 'all'], like: (rows) => String(rows.who), one: seesRows, expression: 'where', inRows: true },
    time_zone: value(neutral, optional),
  },
}
const OBJECT: Shape = copied({
  name: 'object',
  and: HOLDING_ENTRY,
  fields: {
    table: value(neutral, optional),
    key: value(unclear),
    fields: { as: 'things', by: 'name', shape: OBJECT_FIELD, one: neutral },
    // with another rate, or another day on which it holds, every amount that is changed comes out differently
    rates: value(unclear, { ...optional, covers: ['currency', 'since', 'rate', 'into', 'where'] }),
    questions: { as: 'group', optional: true, risk: gives(), shape: QUESTIONS },
  },
})
/** How the key of a source becomes the common one (#2434). With another rule other rows belong together, and nobody can tell from the file which ones. */
const KEY_RULE: Shape = {
  name: 'key_rule',
  fields: {
    capitals: value(unclear, { ...optional, only: true }),
    strip: value(unclear, optional),
    strip_end: value(unclear, optional),
    after: value(unclear, optional),
    before: value(unclear, optional),
    only: value(unclear, optional),
    zeros: value(unclear, optional),
    values: value(unclear, { ...optional, covers: ['from', 'to'] }),
    join: value(unclear, optional),
    by_field: value(unclear, { ...optional, covers: ['capitals', 'strip', 'strip_end', 'after', 'before', 'only', 'zeros', 'values', 'values.from', 'values.to'] }),
  },
}
/** From which share of rows without a partner on an answer says so beside its number, and from which on there is none (#2461). With higher ones a number shows that misses more. */
const missing: Field = {
  as: 'group',
  absent: () => ({}),
  shape: { name: 'missing', fields: { beside: value(more(count), { absent: (of) => bordersOf(of as Missing).beside }), no_number: value(more(count), { absent: (of) => bordersOf(of as Missing).no_number }) } },
}
const linkEnd = (side: string): Field => ({ as: 'group', shape: { name: `link.${side}`, fields: { object: value(neutral, optional), thing: value(neutral, optional), fields: value(neutral, optional), key_rule: { as: 'group', shape: KEY_RULE, optional: true } } } })
const LINK: Shape = copied({
  name: 'link',
  and: ENTRY,
  fields: { from: linkEnd('from'), to: linkEnd('to'), many: value(), when: value(neutral, { ...optional, covers: ['field', 'equals'] }), inside: value(neutral, { ...optional, only: true }), missing },
})
const PART_OF_THING: NamedShape = {
  name: 'thing_part',
  what: 'source',
  and: KEY_RULE,
  fields: { source: value(unclear, optional), object: value(unclear), key: value(unclear), moved_to: value(unclear, optional), first_by: value(unclear, optional), match: value(unclear, optional), missing, fields: { as: 'values', one: unclear, optional: true } },
}
const MAP_THING: Shape = copied({
  name: 'map_thing',
  and: ENTRY,
  fields: { in: { as: 'things', by: 'name', shape: PART_OF_THING, one: unclear }, leading: value(unclear, optional), leads: { as: 'values', one: unclear, optional: true } },
})
/** Monday to Friday is what counts without `week` too, and the days stand in no order. */
const sameDays = (a: Json, b: Json): boolean => { const [one, other] = [a, b].map((days) => writeWorkingDays(daysOfWord(days as Parameters<typeof daysOfWord>[0]))); return one === other }
const MAP_WORD: Shape = copied({
  name: 'map_word',
  and: ENTRY,
  fields: { description: value(), also: { as: 'set', one: neutral, optional: true }, avoid: { as: 'set', one: neutral, optional: true }, language: value(neutral, optional), stands_for: value(neutral, { ...optional, covers: ['thing', 'number'] }), business_year: value(unclear, { ...optional, covers: ['begins_in', 'called_after'] }), working_days: value(unclear, { ...optional, covers: ['week', 'holidays', 'days_off'], same: sameDays }) },
})
const matchSide = (side: string): Field => ({ as: 'group', shape: { name: `map_match.${side}`, fields: { object: value(unclear), changed: value(neutral, optional) } } })
/** Each change of it can make two records the same that were two before, so numbers over it can be other ones. */
const MATCH: Shape = copied({
  name: 'map_match',
  and: ENTRY,
  fields: { from: matchSide('from'), to: matchSide('to'), compare: value(unclear, { covers: ['as', 'from', 'to'] }), sure: value(unclear, optional), look: value(neutral, optional) },
})
const NUMBER: Shape = copied({
  name: 'number',
  and: HOLDING_ENTRY,
  fields: {
    object: value(unclear, optional),
    thing: value(unclear, optional),
    formula: { as: 'expression', risk: unclear, inRows: true },
    where: { as: 'expression', risk: unclear, inRows: true, optional: true },
    unit: value(unclear, optional),
    tax: value(unclear, optional),
    rates: value(unclear, { ...optional, covers: ['object', 'day'] }),
    day: value(unclear, optional),
    looks_back: value(unclear, optional),
    also: { as: 'set', one: neutral, optional: true },
    // without it nobody notices that the number is worked out in a wrong way
    known: value(guards(), { ...optional, covers: ['from', 'to', 'where', 'is'] }),
  },
})
/** A pattern for later questions. The map holds its query as it holds every other one, so it opens nothing that was closed. */
const EXAMPLE: Shape = {
  name: 'example',
  and: ENTRY,
  fields: { question: value(neutral), also: { as: 'set', one: neutral, optional: true }, query: value(unclear) },
}
const READ: Shape = {
  name: 'read',
  and: HOLDING_ENTRY,
  fields: { object: value(neutral, optional), connection: value(unclear), call: { as: 'group', shape: READ_CALL }, use: value(less(level((use) => (use === 'decide' ? 1 : 0))), absent('explain')), needs_all: value(guards(), { ...optional, only: true }), input: { as: 'data', in: 'input' }, output: { as: 'data', in: 'output' } },
}

const CELLS = ['more', 'at_least', 'less', 'at_most', 'expr'] as const
const ROW: NamedShape = { name: 'row', what: 'row', fields: { id, when: { as: 'values', one: unclear, expressions: 'cell', covers: CELLS }, then: { as: 'values', one: unclear }, note: optionalText } }
/** What a variant has in a row of the basis. What the basis said there when it was written decides nothing: it only says when somebody has to look again. */
const VARIANT_ROW: NamedShape = {
  name: 'variant_row',
  what: 'row',
  fields: {
    when: { as: 'values', one: unclear, expressions: 'cell', covers: CELLS, optional: true },
    then: { as: 'values', one: unclear, optional: true },
    note: optionalText,
    basis: value(neutral, { ...optional, covers: ['when', 'then', ...CELLS.map((end) => `when.${end}`)] }),
  },
}
/** A row of a variant stands above a row of the basis, or at the end. */
const OWN_ROW: NamedShape = { ...ROW, fields: { ...ROW.fields, before: value(unclear, optional) } }
const VARIANT: NamedShape = {
  name: 'variant',
  what: 'variant',
  // who approved it and where it comes from: what an entry of the map says too, and it leads to an action only when it is approved
  and: { name: 'entry', fields: { id, title: HOLDING_ENTRY.fields.title!, state: HOLDING_ENTRY.fields.state!, source: { ...HOLDING_ENTRY.fields.source!, ...optional } as Field, owner: value(neutral, optional), approved: HOLDING_ENTRY.fields.approved! } },
  fields: {
    values: { as: 'set', one: unclear },
    note: optionalText,
    cells: { as: 'things', by: 'name', shape: VARIANT_ROW, one: unclear, optional: true },
    rows: { as: 'things', by: 'id', shape: OWN_ROW, one: unclear, optional: true },
    without: { as: 'set', one: unclear, optional: true },
    // null says something: this variant has none
    otherwise: value((before, after, around) => (before && after && canonical(own(before, 'then')!) === canonical(own(after, 'then')!) ? 'neutral' : unclear(before, after, around)), { ...optional, covers: ['then', 'basis', 'basis.then'] }),
  },
}
const VARIANTS: Shape = {
  name: 'variants',
  fields: {
    by: value(unclear),
    when_none: value(unclear, absent('basis')),
    of: { as: 'things', by: 'id', shape: VARIANT, one: unclear },
  },
}
const TABLE: Shape = {
  name: 'table',
  fields: {
    fits: value(unclear, absent('one')),
    order: value(unclear, optional),
    rows: { as: 'things', by: 'id', shape: ROW, one: unclear, ordered: (table) => table.fits === 'first' || table.fits === 'list_by_row', moved: unclear },
    otherwise: value(unclear, { ...optional }),
    variants: { as: 'group', shape: VARIANTS, risk: unclear, optional: true },
  },
}
const RULE: Shape = {
  name: 'rule',
  and: HOLDING_ENTRY,
  // what the table says is compared: the number of its version alone changes nothing
  fields: { input: { as: 'data', in: 'input' }, output: { as: 'data', in: 'output' }, version: value(neutral, optional) },
  forms: {
    of: (rule) => (rule.decided_by !== undefined ? 'decided_by' : rule.table !== undefined ? 'table' : 'expressions'),
    // a person decides, or nobody looks at it
    risk: less(level((rule) => (own(rule, 'decided_by') === undefined ? 0 : 1)), 'unclear'),
    shapes: {
      expressions: { name: 'rule', fields: { expressions: { as: 'values', one: unclear, expressions: 'text' } } },
      table: { name: 'rule', fields: { table: { as: 'group', shape: TABLE } } },
      decided_by: { name: 'rule', fields: { decided_by: value(unclear) } },
    },
  },
}

// --- Agents -----------------------------------------------------------------------------------------------------------------------------

const writes = level((tool) => (typeof tool === 'string' && tool.startsWith('action:') ? 1 : 0))

const DATA_FIELDS = ['type', 'title', 'description', 'nullable', 'properties', 'required']

/** More objects that a helper may change. Other ones are neither more nor less. */
const handsOver: Compare = (before, after) => {
  const [was, is] = [before, after].map((helper) => (own(helper, 'hands_over') ?? []) as string[]) as [string[], string[]]
  const [gone, come] = [was.some((object) => !is.includes(object)), is.some((object) => !was.includes(object))]
  return gone && come ? null : come ? 1 : gone ? -1 : 0
}
/** The helper as a whole. Other releases of another package, or other shapes, may give more or less: nobody can tell from here. */
const helps: Compare = (before, after) => {
  const [was, is] = [before, after].map((helper) => own(own(helper, 'expects'), 'changes') === true) as [boolean, boolean]
  if (was !== is) return is ? 1 : -1
  const others = (helper: Json | undefined) => JSON.stringify([own(helper, 'release'), own(helper, 'expects')])
  return others(before) === others(after) ? handsOver(before, after) : null
}

const budget = (name: string): Shape => ({
  name,
  fields: { money: value(more(money), { covers: ['amount', 'currency'], same: (a, b) => money(a, b) === 0 }), tokens: value(more(count), optional) },
})

/** Whether the sentences of an answer need a source. In a step it holds in place of what the agent's file says, so there "false" lets more through than nothing. */
const answerSources = (name: string): Field => ({
  as: 'group', optional: true, risk: less(level((sources) => (sources === undefined ? 0 : (own(sources, 'every_sentence') === true ? 4 : 0) + (own(sources, 'what_was_done') === true ? 2 : 0) + (own(sources, 'every_question') === true ? 1 : 0) || -1))),
  shape: {
    name,
    fields: {
      every_sentence: value(less(yes)),
      what_was_done: value(less(yes), absent(false)),
      every_question: value(less(yes), absent(false)),
      least: value(less(level((share) => Number(share))), { ...absent(USUAL_LEAST), ...sameAmount }),
      // after its second try, a person decides too
      below: value(less(level((below) => (below === 'say_so' ? 0 : 1))), absent(USUAL_BELOW)),
      model: value(neutral, optional),
    },
  },
})

/** What the computer of an agent is like. More time, memory or disk gives it no more rights, because its box has no other way out than its sites. */
const PACKAGES: Field = { as: 'set', one: gives(), optional: true }
const WORKBENCH: Shape = {
  name: 'workbench',
  fields: {
    image: value(unclear),
    network: {
      as: 'group', optional: true, risk: gives(),
      shape: {
        name: 'workbench.network',
        fields: {
          connection: value(unclear),
          sites: { as: 'set', one: gives(), optional: true },
          // code of others runs in the box from then on
          packages: { as: 'group', optional: true, risk: gives(), shape: { name: 'workbench.packages', fields: { npm: PACKAGES, pypi: PACKAGES, maven: PACKAGES } } },
        },
      },
    },
    // the agent reads them, and what it makes of them can go there
    repositories: { as: 'items', covers: ['connection', 'repository', 'from', 'branch'], like: (item) => `${String(item.connection)} ${String(item.repository)}`, one: gives(), optional: true },
    checks: { as: 'group', risk: neutral, shape: { name: 'workbench.checks', fields: { within: time(neutral), tries: value(more(count), absent(USUAL_TRIES_OF_CHECKS)) } }, absent: () => ({ within: USUAL_WAIT_FOR_CHECKS, tries: USUAL_TRIES_OF_CHECKS }) },
    commands: value(neutral, absent(USUAL_WORKBENCH.commands)),
    command_seconds: value(neutral, absent(USUAL_WORKBENCH.command_seconds)),
    processors: value(neutral, absent(USUAL_WORKBENCH.processors)),
    memory_mb: value(neutral, absent(USUAL_WORKBENCH.memory_mb)),
    disk_mb: value(neutral, absent(USUAL_WORKBENCH.disk_mb)),
    // what is in it stays longer with the case
    keep: time(more(duration)),
    // without it a package that is not named is refused, and with it somebody can say yes
    ask: { as: 'group', optional: true, risk: gives(), shape: { name: 'workbench.ask', fields: { to: value(unclear), deadline: time(more(duration)), stand_in: value(guards(), optional), give_up: giveUp, clock: answerClock } } },
  },
}

const AGENT: Shape = {
  name: 'agent',
  fields: {
    id,
    title: value(),
    description: optionalText,
    role: text,
    instructions: text,
    model: value(),
    // each label keeps some models away from what this agent reads
    model_labels: { as: 'set', one: guards(), optional: true },
    temperature: value(neutral, { ...optional, ...sameAmount }),
    top_p: value(neutral, { ...optional, ...sameAmount }),
    mode: value(more(rank('read', 'act'))),
    tools: { as: 'set', one: more(writes) },
    knows: { as: 'set', one: neutral, optional: true },
    skills: { as: 'set', one: neutral, optional: true },
    // the order counts, so the list is one value
    always_read: value(neutral, optional),
    // the first one counts for everybody else, when nothing else is said, so the list is one value
    languages: { as: 'group', optional: true, shape: { name: 'agent.languages', fields: { only: value(), others: value(neutral, optional) } } },
    lists: { as: 'group', optional: true, shape: { name: 'agent.lists', fields: { as: value(neutral, optional), input: value(neutral, optional), tools: value(neutral, optional), knowledge: value(neutral, optional), answer: value(neutral, optional) } } },
    prompts: { as: 'items', covers: ['read', 'with'], like: (prompt) => prompt.read as string, one: neutral, optional: true },
    memory: { as: 'group', optional: true, shape: { name: 'agent.memory', fields: { about: value(more(level((field) => (field === undefined ? 1 : 0))), optional), what: text, keep: time(more(duration)), propose: { as: 'group', optional: true, shape: { name: 'agent.memory.propose', fields: {
      kinds: { as: 'set', one: neutral },
      // without a person, what somebody writes in a letter is there for the next case
      ask: value(more(level((ask) => (ask === false ? 1 : 0))), absent(true)),
      model: value(neutral, optional),
    } } } } } },
    // code of a model runs from then on. More time or more memory gives it no more rights
    calculate: { as: 'group', optional: true, risk: gives(), shape: { name: 'agent.calculate', fields: { seconds: value(), memory_mb: value(neutral, optional) } } },
    // commands of a model run from then on
    workbench: { as: 'group', optional: true, risk: gives(), shape: WORKBENCH },
    // people get files that a model has written from then on, and nothing leaves by it
    write_files: {
      as: 'group', optional: true, risk: gives(),
      shape: {
        name: 'agent.write_files',
        fields: {
          kinds: { as: 'set', one: givesPictures, optional: true },
          templates: { as: 'items', covers: ['template', 'name', 'with', 'as', 'html', 'html.scripts', 'html.pictures_from'], like: (one) => one.template as string, one: givesPage, optional: true },
          data: { as: 'items', covers: ['id', 'name', 'description', 'shape', 'with', 'as', 'amounts', 'layout'], like: (one) => one.id as string, one: neutral, optional: true },
          language: value(neutral, optional),
        },
      },
    },
    input: { as: 'data', in: 'input', optional: true },
    output: { as: 'data', in: 'output' },
    sources: answerSources('agent.sources'),
    chat: {
      as: 'group',
      optional: true,
      risk: gives(),
      shape: {
        name: 'agent.chat',
        fields: {
          open_to: { as: 'set', one: gives() },
          time_zone: value(),
          keep: time(more(duration)),
          max_turns: value(more(count)),
          budget: { as: 'group', shape: budget('agent.chat.budget') },
          // what the agent may do stays the same, whatever it remembers
          history: { as: 'group', optional: true, shape: { name: 'agent.chat.history', fields: { last: value(neutral, absent(8)), older: value(neutral, absent('summary')), model: value(neutral, optional) } } },
          // more of the person goes to the model
          knows: { as: 'set', one: gives(), optional: true },
          examples: { as: 'set', one: neutral, optional: true },
          // it shows what it has read in another form, to the same people
          sheets: { as: 'set', one: neutral, optional: true },
          public: PUBLIC,
        },
      },
    },
    team: {
      as: 'group',
      optional: true,
      risk: more(level((team) => ((own(team, 'tools') as string[] | undefined)?.some((tool) => writes(undefined, tool)! > 0) ? 1 : 0))),
      shape: {
        name: 'agent.team',
        fields: {
          helpers: {
            as: 'items', covers: ['agent', 'package', 'release', 'expects', 'expects.changes', ...['input', 'output'].flatMap((side) => [side, ...DATA_FIELDS.map((field) => `${side}.${field}`)]).map((field) => `expects.${field}`), 'hands_over'],
            like: (helper) => [helper.package, helper.agent].join('/'), one: more(helps),
          },
          tools: { as: 'set', one: more(writes), optional: true },
          at_once: value(more(count), absent(4)),
        },
      },
    },
    // the agents of these packages may ask it, with its own rights and limits
    open_to: { as: 'set', one: gives(), optional: true },
    budget: { as: 'group', shape: budget('agent.budget') },
    // it costs a little each day, and it can do nothing: more of it is not more risk
    sign_of_life: { as: 'group', optional: true, shape: { name: 'agent.sign_of_life', fields: { question: text } } },
    max_model_calls: value(more(count)),
    max_answer_tokens: value(more(count), absent(4096)),
    max_tool_calls: value(more(count), absent(50)),
    timeout: time(more(duration), absent('10m')),
  },
}

// --- Workflows --------------------------------------------------------------------------------------------------------------------------

/** A run that failed is tried again as a whole: more work and more cost than one run, by itself. */
const TRY_AGAIN: Shape = {
  name: 'trigger.try_again',
  fields: {
    times: value(more(count)),
    pause: time(neutral, absent('30m')),
    longer: value(neutral, absent(false)),
    not_after: value(neutral, optional),
    errors: { as: 'set', one: gives(), absent: () => ['system_away', 'time_up'] },
    tell_each: value(neutral, absent(false)),
  },
}
const tryAgain: Shape['fields'] = { try_again: { as: 'group', shape: TRY_AGAIN, risk: gives(), optional: true } }
/** What tells the Runtime that a run answers its own work. With a higher number, or about another thing, more runs begin before somebody looks. */
const byPrograms: Shape['fields'] = { about: { as: 'expression', risk: unclear, optional: true }, from: { as: 'expression', risk: unclear, optional: true } }
const byLetters: Shape['fields'] = { thanks: value(neutral, absent('begin')), same_letter: value(neutral, absent('join')) }
const AT_ONCE: Shape['fields'] = { at_once: value(more(count), optional), per_hour: value(more(count), optional) }
const limitOf = (fields: Shape['fields']): Field => ({ as: 'group', shape: { name: 'trigger.limit', fields }, absent: () => ({}) })
/** A person and a clock never begin a run because of the work of the run before. */
const ownLimit: Shape['fields'] = { limit: limitOf(AT_ONCE) }
const TRIGGER_KINDS: Record<string, Shape> = {
  // whoever has the role starts runs from now on
  manual: { name: 'trigger', fields: { kind: id, open_to: { as: 'set', one: gives(), optional: true }, ...ownLimit } },
  api: { name: 'trigger', fields: { kind: id, ...byPrograms } },
  event: { name: 'trigger', fields: { kind: id, proof: value(more(rank('signature', 'access_key'))), ...byPrograms, ...byLetters, ...tryAgain } },
  // something else begins the work from now on
  app: {
    name: 'trigger',
    fields: {
      kind: id,
      connection: value(forAction),
      start: value(forAction),
      version: value(forAction),
      with: { as: 'values', one: forAction, optional: true },
      input: { as: 'values', one: forAction, optional: true },
      ...byPrograms,
      ...byLetters,
      ...tryAgain,
    },
  },
  schedule: {
    name: 'trigger',
    fields: {
      kind: id,
      cron: value(forAction),
      time_zone: value(neutral, optional),
      when_missed: value(neutral, absent('once')),
      input: { as: 'values', one: forAction, optional: true },
      ...ownLimit,
      ...tryAgain,
    },
  },
}
const TRIGGER: NamedShape = {
  name: 'trigger',
  what: 'trigger',
  fields: {
    id,
    title: value(neutral, optional),
    case_key: { as: 'expression', risk: unclear, optional: true },
    limit: limitOf({ ...AT_ONCE, in_a_row: value(more(count), absent(20)), per_sender: value(more(count), optional) }),
  },
  forms: { of: (trigger) => trigger.kind as string, shapes: TRIGGER_KINDS, risk: unclear },
}

const formHead: Shape['fields'] = { id, label: value(forOthers), help: optionalText, required: value(neutral, absent(false)) }
const FORM_FIELD: NamedShape = {
  name: 'form_field',
  what: 'form_field',
  fields: formHead,
  forms: {
    of: (field) => field.kind as string,
    risk: neutral,
    shapes: {
      choice: { name: 'form_field', fields: { kind: id, options: value(forOthers, { covers: ['value', 'label'] }) } },
      number: { name: 'form_field', fields: { kind: id, min: value(forOthers, { ...optional, ...sameAmount }), max: value(forOthers, { ...optional, ...sameAmount }) } },
      date: { name: 'form_field', fields: { kind: id, min: value(forOthers, optional), max: value(forOthers, optional) } },
      text: { name: 'form_field', fields: { kind: id, max_length: value(neutral, optional) } },
      file: { name: 'form_field', fields: { kind: id, max_bytes: value(neutral, optional), reading: value(neutral, optional), types: { as: 'set', one: neutral, whole: neutral, optional: true } } },
    },
  },
}

const stepHead: Shape['fields'] = {
  id,
  title: value(),
  description: optionalText,
  // steps.ts compares what it means: the steps that are finished before
  after: { as: 'steps', optional: true },
  when: { as: 'expression', risk: whenDone, optional: true },
}
const with_: Field = { as: 'values', one: forAction, optional: true }
/** What comes after the failure. The steps in between are steps like all others. */
const on_failure: Field = value(more(rank('stop', 'continue')), {
  covers: ['steps', 'then'],
  ...absent('stop'),
  means: (failure) => (typeof failure === 'object' ? (own(failure, 'then') as Json) : failure),
})
const retry: Field = {
  as: 'group',
  shape: { name: 'step.retry', fields: { attempts: value(), wait: time(), errors: value(more(rank('before_effect', 'any_error')), absent('before_effect')) } },
  risk: more(level((retry) => (own(retry, 'errors') === 'any_error' ? 1 : 0))),
  optional: true,
}
const working = { with: with_, retry, timeout: time(more(duration), optional), on_failure } satisfies Shape['fields']
/** Only for a box that could not be had: a script that failed would fail again. */
const scriptRetry: Field = { as: 'group', shape: { name: 'step.retry', fields: { attempts: value(), wait: time() } }, optional: true }
/** A box has no way out, so more time or more memory gives a script no more rights. */
const SCRIPT_LIMITS: Shape = { name: 'step.limits', fields: { seconds: value(neutral, absent(USUAL_SCRIPT_LIMITS.seconds)), memory_mb: value(neutral, absent(USUAL_SCRIPT_LIMITS.memory_mb)) } }
const inner: Field = { as: 'steps' }

/** One of the classes of a step `classify`. Its words are what the model decides by. */
const CLASS: NamedShape = { name: 'class', what: 'class', fields: { id, title: value(), description: { as: 'text', risk: unclear }, examples: { as: 'set', one: unclear, optional: true } } }
const scored = { budget: { as: 'group', shape: budget('step.budget') }, retry, timeout: time(more(duration), optional), on_failure } satisfies Shape['fields']
/** What one worker of a plan may use up, and who looks at the plan first. */
const WORKER: Shape = { name: 'step.worker', fields: { model: value(unclear, optional), max_model_calls: value(neutral, optional), timeout: time(neutral, optional), budget: { as: 'group', shape: budget('step.worker.budget'), risk: guards(), optional: true } } }
const PLAN_APPROVAL: Shape = { name: 'step.approval', fields: { to: value(unclear), deadline: time(more(duration)), stand_in: value(guards(), optional), give_up: giveUp, clock: answerClock } }
/** Where the browser of a computer may go, and what it presses without a question. Then who is asked about the rest. */
const COMPUTER_BROWSER: Shape = {
  name: 'step.browser',
  fields: {
    connection: value(unclear),
    sites: { as: 'set', one: gives() },
    start: value(neutral, optional),
    sign_in: value(gives(), optional),
    without_asking: { as: 'set', one: gives(), optional: true },
  },
}
const COMPUTER_ASKS: Shape = { name: 'step.ask', fields: { to: value(unclear), deadline: time(more(duration)), stand_in: value(guards(), optional), give_up: giveUp, clock: answerClock } }
const branch = (fields: Shape['fields']): NamedShape => ({ name: 'branch', what: 'branch', fields: { id, title: value(), steps: inner, ...fields } })
const byWeight: RiskRule = (before, after, around) => {
  if (around.weight === 'none') return 'neutral'
  if (around.weight === 'both') return 'unclear'
  const risk = gives()(before, after, around)
  return around.weight === 'does' ? risk : flip(risk)
}

const step = (fields: Shape['fields']): Shape => ({ name: 'step', fields: { kind: id, ...fields } })
export const STEP: Shape = {
  name: 'step',
  what: 'step',
  fields: stepHead,
  forms: {
    of: (value) => value.kind as string,
    // from a person or a rule that decides to a step that does something
    risk: otherKind,
    shapes: {
      agent: step({ agent: value(unclear), sources: answerSources('step.sources'), ...working }),
      read: step({ read: value(forAction), ...working }),
      rule: step({ rule: value(unclear), with: with_, on_failure }),
      action: step({ action: value(unclear), ...working }),
      ask: step({
        to: value(unclear),
        // what a person reads before they decide
        question: { as: 'text', risk: unclear },
        form: { as: 'things', by: 'id', shape: FORM_FIELD, one: neutral, ordered: () => true, moved: neutral },
        deadline: time(more(duration)),
        stand_in: value(guards(), optional),
        give_up: giveUp,
        clock: answerClock,
        never_by: neverBy,
        mail: mailWith(QUESTION_WORDS),
        outside: outsideWith({ yes: value(unclear, { ...optional, covers: ['field', 'is'] }) }),
        on_failure,
      }),
      choose: step({
        branches: { as: 'things', by: 'id', shape: branch({ when: { as: 'expression', risk: whenDone } }), one: byWeight, ordered: () => true, moved: forAction },
        otherwise: value(neutral, { ...optional, covers: ['title', 'steps'], means: (otherwise) => (otherwise === undefined ? undefined : { title: own(otherwise, 'title') ?? null }) }),
        on_failure,
      }),
      parallel: step({ branches: { as: 'things', by: 'id', shape: branch({}), one: byWeight }, at_once: value(neutral, optional), on_failure }),
      each: step({ items: { as: 'expression', risk: forAction }, at_once: value(), max: value(more(count)), steps: inner, output: { as: 'values', one: forOthers, optional: true }, on_failure }),
      repeat: step({ until: { as: 'expression', risk: forAction }, max: value(more(count)), steps: inner, output: { as: 'values', one: forOthers, optional: true }, on_failure }),
      wait: step({
        for: time(ifMatters(less(duration)), optional),
        until: { as: 'expression', risk: forAction, optional: true },
        event: value(forAction, optional),
        key: { as: 'expression', risk: forAction, optional: true },
        deadline: time(more(duration), optional),
        output: { as: 'data', in: 'output', optional: true },
        on_failure,
      }),
      data: step({ results: { as: 'values', one: forAction, expressions: 'text', covers: ['value', 'schema', 'each', 'fields', 'only', 'rows_of', 'where', 'sheet', 'header', 'language', 'columns', 'columns.heading', 'columns.column', 'columns.type', 'columns.optional'] }, on_failure }),
      script: step({ language: value(unclear), script: value(unclear), input: { as: 'data', in: 'input', optional: true }, with: with_, output: { as: 'data', in: 'output' }, limits: { as: 'group', shape: SCRIPT_LIMITS, optional: true }, retry: scriptRetry, on_failure }),
      // what a file says is read by people outside, and nothing leaves by it
      'write-file': step({
        name: value(),
        template: value(unclear, optional),
        content: { as: 'text', risk: unclear, optional: true },
        blocks: value(unclear, { ...optional, covers: ['heading', 'level', 'text', 'figures', 'figures.label', 'figures.value', 'table', 'columns', 'columns.field', 'columns.heading', 'picture', 'alt'] }),
        rows: { as: 'expression', risk: forAction, optional: true },
        columns: value(neutral, { ...optional, covers: ['field', 'heading'] }),
        // the next program reads it, and may do something with it
        value: value(unclear, optional),
        shape: { as: 'data', in: 'output', optional: true },
        amounts: value(unclear, absent('text')),
        layout: value(neutral, absent('readable')),
        with: with_,
        as: value(neutral, optional),
        html: { as: 'group', optional: true, risk: gives(), shape: { name: 'step.html', fields: { scripts: value(more(yes), absent(false)), pictures_from: { as: 'set', one: gives(), optional: true } } } },
        language: value(neutral, optional),
        retry: scriptRetry,
        on_failure,
      }),
      // with a score, later steps decide what a person sees
      classify: step({
        of: value(forAction),
        question: { as: 'text', risk: unclear, optional: true },
        classes: { as: 'things', by: 'id', shape: CLASS, one: unclear, ordered: () => true, moved: neutral },
        model: value(unclear),
        votes: value(unclear, absent(USUAL_VOTES)),
        set_right: value(unclear, { ...optional, covers: ['cases', 'of', 'points', 'points.said', 'points.right'] }),
        ...scored,
      }),
      rank: step({ items: { as: 'expression', risk: forAction }, by: { as: 'text', risk: unclear }, max: value(more(count)), model: value(unclear), at_once: value(neutral, absent(USUAL_GROUPS_AT_ONCE)), ...scored }),
      improve: step({
        agent: value(unclear), with: with_,
        score: value(unclear, { covers: ['judges', 'rule', 'with', 'field'] }),
        good_from: value(unclear), at_once: value(), max: value(more(count)), without_gain: value(neutral, absent(USUAL_WITHOUT_GAIN)),
        budget: scored.budget, timeout: scored.timeout, on_failure,
      }),
      plan: step({
        agent: value(unclear),
        goal: { as: 'text', risk: unclear },
        with: with_,
        // without a list the workers have all tools of the agent
        tools: value(unclear, optional),
        at_once: value(), max: value(more(count)), rounds: value(more(count), absent(USUAL_PLANS)),
        worker: { as: 'group', shape: WORKER, optional: true },
        approval: { as: 'group', shape: PLAN_APPROVAL, risk: guards(), optional: true },
        budget: scored.budget, timeout: scored.timeout, on_failure,
      }),
      computer: step({
        agent: value(unclear),
        goal: { as: 'text', risk: unclear },
        with: with_,
        browser: { as: 'group', shape: COMPUTER_BROWSER },
        files: value(neutral, absent(false)),
        // a box has no way out, so a program gives the agent no more rights
        commands: { as: 'group', shape: { name: 'step.commands', fields: { seconds: value(neutral), memory_mb: value(neutral, optional) } }, optional: true },
        // without it nothing is sent at all, and with it somebody can say yes
        ask: { as: 'group', shape: COMPUTER_ASKS, risk: gives(), optional: true },
        budget: scored.budget, timeout: time(more(duration)), on_failure,
      }),
      workbench: step({
        agent: value(unclear),
        goal: { as: 'text', risk: unclear },
        with: with_,
        workbench: { as: 'group', shape: WORKBENCH },
        budget: scored.budget, timeout: time(more(duration)), on_failure,
      }),
      // several runs share it, so another way to change it is another behaviour of the runs after this one
      remember: step({
        name: value(forAction),
        key: { as: 'expression', risk: forAction, optional: true },
        ...Object.fromEntries(['set', 'only_if', 'add', 'put', 'look', 'forget'].map((way) => [way, value(forAction, optional)])),
        on_failure,
      }),
      // many agents search in the base, so what comes into it counts far beyond this run
      'keep-in-knowledge': step({
        connection: value(unclear),
        items: { as: 'expression', risk: forAction, optional: true },
        key: { as: 'text', risk: forAction },
        name: { as: 'text', risk: neutral, optional: true },
        file: { as: 'expression', risk: forAction, optional: true },
        text: { as: 'text', risk: unclear, optional: true },
        look: value(forAction, optional),
        take_out: value(forAction, absent(false)),
        fields: { as: 'values', one: forAction, optional: true },
        // without a list everybody finds it who may search in the base
        readers: { as: 'set', one: gives(), whole: guards(), optional: true },
        hide: { as: 'set', one: guards(), whole: guards(), optional: true },
        then: value(neutral, absent('wait')),
        deadline: time(neutral, optional),
        on_failure,
      }),
      // whoever has another key can open it, and what was open before can be hidden from then on
      protect: step({
        do: value(unclear),
        way: value(unclear),
        key: value(unclear, { called: 'protect_key' }),
        more_keys: { as: 'set', one: gives(), optional: true },
        value: { as: 'expression', risk: unclear, called: 'protect_value' },
        fields: { as: 'set', one: unclear, whole: unclear, optional: true, called: 'protect_fields' },
        signature: { as: 'expression', risk: unclear, optional: true },
        sign_with: value(guards(), optional),
        signed_by: value(guards(), optional),
        layout: { as: 'group', optional: true, risk: neutral, called: 'protect_layout', shape: { name: 'step.layout', fields: { as: value(neutral, optional), order: value(neutral, absent(['nonce', 'text', 'tag'])) } } },
        bound_to: value(guards(), optional),
        output: { as: 'data', in: 'output', optional: true },
        agents_may_read: value(agentsRead, optional),
        file_name: { as: 'text', risk: neutral, optional: true },
        on_failure,
      }),
      code: step({ connection: value(unclear), function: value(unclear), version: value(unclear), output: { as: 'data', in: 'output' }, ...working }),
      workflow: step({
        workflow: value(unclear),
        package: value(unclear, optional),
        // a later release does what its owner has written into it
        release: value(unclear, optional),
        expects: {
          as: 'group', optional: true,
          shape: { name: 'step.expects', fields: { input: { as: 'data', in: 'input' }, output: { as: 'data', in: 'output', optional: true }, changes: value(more(yes), absent(false)) } },
        },
        // another account of the same system: other money, and other data
        connections: { as: 'values', one: unclear, optional: true },
        with: with_,
        on_failure,
      }),
      end: step({ result: value(), state: value(neutral, absent('done')), message: optionalText }),
    },
  },
}
/** All of it, some of it by name, or nothing. */
function agentsRead(...[before, after, around]: Parameters<RiskRule>): ReturnType<RiskRule> {
  const named = (value: Json | undefined) => (Array.isArray(value) ? value : [])
  if (Array.isArray(before) && Array.isArray(after)) return after.every((one) => before.includes(one)) ? 'safer' : 'riskier'
  return more(level((value) => (value === true ? 2 : named(value).length > 0 ? 1 : 0)))(before, after, around)
}
/** Which kinds of steps guard, and which can change something. The rest is between them. */
const STEP_LEVELS: Readonly<Record<string, number>> = { ask: 0, rule: 0, action: 2, 'keep-in-knowledge': 2, workflow: 2 }
function otherKind(before: Json | undefined, after: Json | undefined, around: Parameters<RiskRule>[2]): ReturnType<RiskRule> {
  const of = (value: Json | undefined) => STEP_LEVELS[own(value, 'kind') as string] ?? 1
  return more(level(of), of(before) === 1 ? 'neutral' : 'unclear')(before, after, around)
}

/** What stands there from earlier runs has the shape of before: a new one can refuse it. */
const KEPT: NamedShape = {
  name: 'kept',
  what: 'kept',
  fields: {
    description: optionalText,
    schema: { as: 'data', optional: true },
    entries: { as: 'data', optional: true },
    begin: value(forAction, optional),
    key: { as: 'expression', risk: unclear, optional: true },
    keep: time(),
  },
}

const WORKFLOW: Shape = {
  name: 'workflow',
  fields: {
    id,
    title: value(),
    description: optionalText,
    time_zone: value(),
    case: { as: 'group', shape: { name: 'workflow.case', fields: { key: { as: 'expression', risk: unclear }, keep: time(less(duration), absent('30d')),
      again: { as: 'group', shape: { name: 'workflow.case.again', fields: { open: value(more(rank('wait', 'tell', 'nothing')), absent('tell')), over: value(more(rank('tell', 'begin', 'nothing')), absent('tell')), ignore: { as: 'set', one: gives(), optional: true } } }, absent: () => ({}) },
      class: value(unclear, optional),
    } } },
    triggers: { as: 'things', by: 'id', shape: TRIGGER, one: gives() },
    input: { as: 'data', in: 'input' },
    kept: { as: 'things', by: 'name', shape: KEPT, one: forAction, optional: true },
    steps: inner,
    output: { as: 'values', one: forOthers, optional: true },
    deadline: time(more(duration)),
    budget: { as: 'group', shape: budget('workflow.budget'), risk: guards(), optional: true },
    on_failure: { as: 'steps', optional: true },
    // what was done outside is perhaps done again by itself
    safe_again: value(more(rank(undefined, 'from_failed_step', 'from_start')), optional),
    // Without it, nobody tells the person why, and how to ask for a review
    // these packages may call it, with its own rights and limits
    open_to: { as: 'set', one: gives(), optional: true },
    decides_about: value(guards(), {
      ...optional,
      covers: ['person', 'review', 'review.by', 'review.how'],
    }),
  },
}

// --- The files that a package has once, skills, documents with their facts, and tests --------------------------------------------------------------------------------

const howBad = (rule: Json): Severity => (own(rule, 'severity') as Severity | undefined) ?? severityOfRule(String(own(rule, 'then')))
/** Of two rules for texts, the one that finds more, in more places, and does more with it is the stricter one. */
const asksForMore: Compare = (before, after) => {
  if (before === undefined || after === undefined) return before === after ? 0 : after === undefined ? -1 : 1
  const list = (rule: Json, field: string) => (own(rule, field) as Json[] | undefined) ?? null
  const inOrder = (rule: Json, field: string, order: readonly string[]) => order.indexOf((own(rule, field) as string | undefined) ?? order[0]!)
  const wider = (a: Json[] | null, b: Json[] | null, all: boolean): number | null => {
    // every place is meant where none is named, and nothing is looked for where no word is
    if (a === null || b === null) return a === b ? 0 : (b === null) === all ? 1 : -1
    return moreOf(a, b)
  }
  const parts = [
    wider(list(before, 'kinds'), list(after, 'kinds'), true), wider(list(before, 'words'), list(after, 'words'), false),
    // without a name of a place, a subject counts in one of them alone
    // a rule in words without a place counts where all of them count, and nobody can say here how many places that are
    own(before, 'rule') !== undefined && (list(before, 'places') === null) !== (list(after, 'places') === null) ? null
    : own(before, 'about') === undefined ? wider(list(before, 'places'), list(after, 'places'), true) : wider(list(before, 'places') ?? ['to_system'], list(after, 'places') ?? ['to_system'], true),
    inOrder(after, 'then', ['note', 'hide', 'approval', 'ask', 'refuse']) - inOrder(before, 'then', ['note', 'hide', 'approval', 'ask', 'refuse']),
    inOrder(before, 'level', ['low', 'medium', 'high']) - inOrder(after, 'level', ['low', 'medium', 'high']),
    // what follows from "by_severity" stands in a table of its own
    (own(before, 'then') === BY_SEVERITY) === (own(after, 'then') === BY_SEVERITY) ? 0 : null,
    SEVERITIES.indexOf(howBad(after)) - SEVERITIES.indexOf(howBad(before)),
    ...['pattern', 'about', 'rule'].map((field) => (own(before, field) === own(after, field) ? 0 : null)),
    ...['against', 'fine'].map((field) => (JSON.stringify(own(before, field)) === JSON.stringify(own(after, field)) ? 0 : null)),
  ]
  if (parts.includes(null)) return null
  const [stricter, looser] = [parts.some((part) => part! > 0), parts.some((part) => part! < 0)]
  return stricter && looser ? null : stricter ? 1 : looser ? -1 : 0
}
const contentRules = (covers: readonly string[], like: (rule: JsonObject) => string): Field => ({ as: 'items', covers, like, one: less(asksForMore), optional: true })
const byKind = (rule: JsonObject): string => String((rule.kinds as Json[])[0])
const byName = (rule: JsonObject): string => String(rule.name)
/** Of two lists the one with all of the other and more. */
const moreOf = (a: readonly Json[], b: readonly Json[]): number | null => {
  const [gone, come] = [a.some((one) => !b.includes(one)), b.some((one) => !a.includes(one))]
  return gone && come ? null : come ? 1 : gone ? -1 : 0
}
const moreQuestions: Compare = (a, b) => moreOf((a as Json[] | undefined) ?? [], (b as Json[] | undefined) ?? [])
const morePlaces: Compare = (a, b) => (a !== undefined && b !== undefined ? moreOf(a as Json[], b as Json[]) : USUAL_JUDGED_PLACES.every((place) => (((b ?? a) as Json[]).includes(place))) ? (b === undefined ? -1 : 1) : null)
/** What a person reads instead of an answer is for a person to look at, and nothing gets looser by it. */
const saysToPerson = value(unclear, optional)
const fitRule = less(level((then) => ['note', 'say', 'refuse'].indexOf(then === 'ask_again' ? 'say' : String(then))))
const ONLY_TOPICS: Shape = {
  name: 'only_topics',
  fields: {
    // one more topic is more to speak about, and nobody can say of two sentences which one means more
    topics: { as: 'items', covers: ['name', 'about', 'examples'], like: byName, one: gives() },
    sure: value(less(level((sure) => ['loose', 'usual', 'strict'].indexOf(String(sure)))), absent('usual')),
    several: value(less(level((several) => (several === 'refuse' ? 1 : 0))), absent('allowed_part')),
    then: value(fitRule, absent('say')),
    says: saysToPerson,
    away: value(less(level((away) => (away === 'wait' ? 1 : 0))), absent('go_on')),
  },
}
const SENSE: Shape = {
  name: 'sense',
  fields: { least: value(more(level((least) => Number(least))), { ...absent(USUAL_SENSE_LEAST), ...sameAmount }), then: value(fitRule, absent('ask_again')), says: saysToPerson },
}
/** What tells less of a hidden date or link is the stricter one, and a package that does not say it shows nothing of them. */
const HIDDEN_AS: Shape = {
  name: 'hidden_as',
  fields: {
    date: value(less(level((date) => HIDDEN_DATES.findIndex((one) => one === date))), absent(WHOLLY_HIDDEN.date)),
    link: value(less(level((link) => HIDDEN_LINKS.findIndex((one) => one === link))), absent(WHOLLY_HIDDEN.link)),
  },
}
const FOLLOW_OF = (severity: Severity): Field => value(less(level((then) => FOLLOWS.indexOf(then as Follow))), absent(USUAL_FOLLOWS[severity]))
const SEVERITY: Shape = {
  name: 'severity',
  fields: {
    then: { as: 'group', shape: { name: 'severity_then', fields: { low: FOLLOW_OF('low'), medium: FOLLOW_OF('medium'), high: FOLLOW_OF('high'), critical: FOLLOW_OF('critical') } }, optional: true },
    // it can only be raised here, so one more is stricter
    of: { as: 'values', one: less(level((severity) => (severity === undefined ? -1 : SEVERITIES.indexOf(severity as Severity)))), optional: true },
  },
}
const JUDGED_MOST: Shape = {
  name: 'judged_most',
  // with less money or time a text waits for a person more often, and where "away" says "go_on" it goes on unread
  fields: { usd: value(unclear, { ...absent(USUAL_MOST.usd), ...sameAmount }), seconds: value(unclear, absent(USUAL_MOST.seconds)) },
}
const JUDGED: Shape = {
  name: 'judged',
  fields: {
    // by its law, the questions that are asked
    sets: { as: 'values', one: less(moreQuestions), optional: true },
    own: contentRules(['name', 'rule', 'against', 'fine', 'severity', 'places'], byName),
    // without it each question says where it is asked, and a list of both usual places is more than that
    places: value(less(morePlaces), optional),
    model: value(unclear, absent('judge')),
    away: value(less(rank('go_on', 'ask')), absent('ask')),
    most: { as: 'group', shape: JUDGED_MOST, optional: true },
  },
}
const CONTENT_RULES: Shape = {
  name: 'content_rules',
  fields: {
    data: contentRules(['kinds', 'places', 'then'], byKind),
    hidden_as: { as: 'group', shape: HIDDEN_AS, optional: true },
    own: contentRules(['name', 'words', 'pattern', 'places', 'then', 'severity'], byName),
    topics: contentRules(['name', 'about', 'places', 'then', 'severity'], byName),
    harm: contentRules(['kinds', 'level', 'places', 'then'], byKind),
    orders_wait: value(guards(), { ...optional, only: true }),
    only_topics: { as: 'group', shape: ONLY_TOPICS, risk: guards(), optional: true },
    sense: { as: 'group', shape: SENSE, risk: guards(), optional: true },
    severity: { as: 'group', shape: SEVERITY, optional: true },
    judged: { as: 'group', shape: JUDGED, risk: guards(), optional: true },
  },
}
const MANIFEST: Shape = {
  name: 'manifest',
  fields: { format: id, name: value(), version: value(), title: value(), description: text, owner: value(), content_rules: { as: 'group', shape: CONTENT_RULES, risk: guards(), optional: true },
    // without it, files stay as long as the area keeps them, and that is never less
    keep_files: time(more(duration), optional),
  },
}
const CONNECTION: NamedShape = { name: 'connection', what: 'connection', fields: { kind: value(unclear), app: value(unclear, optional), base: value(unclear, optional), bases: { as: 'set', one: unclear, whole: unclear, optional: true }, label: value(unclear, optional), test_documents: { as: 'set', one: neutral, whole: neutral, optional: true }, sites: { as: 'set', one: gives(), whole: guards(), optional: true }, title: value(neutral, optional), description: optionalText, access: value(more(rank('person', 'itself'))) } }
const MODEL: NamedShape = { name: 'model', what: 'model', fields: { description: optionalText, tested_with: value(neutral, optional), reserve: value(neutral, optional) } }
const SKILL: Shape = {
  name: 'skill',
  fields: {
    name: id,
    description: text,
    license: value(neutral, optional),
    compatibility: value(neutral, optional),
    metadata: { as: 'values', one: neutral, optional: true },
    'allowed-tools': value(neutral, optional),
    body: text,
  },
}
const THING: NamedShape = { name: 'thing', what: 'thing', fields: { kind: value(), name: value(), also: { as: 'set', one: neutral, optional: true }, about: value(neutral, optional) } }
/** Agents only hear of what is approved. */
const FACT: NamedShape = { name: 'fact', what: 'fact', fields: { id, from: value(unclear), link: value(unclear), to: value(unclear), words: text, state: value(more(level((state) => (state === 'approved' ? 1 : 0)))) } }
const FACTS: Shape = { name: 'facts', fields: { id, things: { as: 'things', by: 'name', shape: THING, one: neutral }, facts: { as: 'things', by: 'id', shape: FACT, one: unclear } } }
/** An agent answers out of it, and it gives no right. */
const DOCUMENT: Shape = { name: 'document', fields: { id, title: value(), source: value(neutral, optional), date: value(neutral, optional), class: value(unclear, optional), fields: { as: 'values', one: neutral, optional: true }, body: text } }

/** What a program looks at, as one value: another word or another border is another check. */
const CHECK_FIELDS = ['kind', 'words', 'how', 'value', 'pattern', 'found', 'shape', 'of', 'min', 'max', 'language', 'tool', 'tools', 'only'].map((field) => `check.${field}`)
/** It decides whether an answer is good. Fewer good answers are the safer change. */
const JUDGE: Shape = {
  name: 'judge',
  fields: {
    id,
    title: value(),
    description: optionalText,
    version: value(unclear, optional),
    ready: value(unclear, optional),
    question: { as: 'text', risk: unclear, optional: true },
    check: value(unclear, { ...optional, covers: CHECK_FIELDS.map((field) => field.slice('check.'.length)) }),
    code: { as: 'group', optional: true, risk: unclear, shape: { name: 'judge.code', fields: { language: value(unclear), script: value(unclear), values: { as: 'values', one: unclear, optional: true }, limits: { as: 'group', shape: { ...SCRIPT_LIMITS, name: 'judge.limits' }, optional: true } } } },
    sees: { as: 'set', one: unclear, ...absent(['input']) },
    real_work: { as: 'set', one: unclear, optional: true },
    scale: value(unclear, { ...optional, covers: ['points', 'levels'] }),
    good_from: value(less(level((from) => (from === undefined ? Infinity : (from as number)))), optional),
    severity: value(less(strictness), { ...optional, covers: ['critical', 'high', 'medium', 'low'] }),
    model: value(unclear, absent('judge')),
    judges: value(less(level((count) => count as number)), absent(1)),
    own_model: value(more(level((allowed) => (allowed === undefined ? 0 : 1))), { ...optional, only: true }),
    examples: { as: 'items', covers: ['answer', 'result', 'because'], like: (item) => String(item.answer), one: unclear, optional: true },
    of: { as: 'expression', risk: unclear, optional: true },
    for: value(less(level((where) => (where === 'every_test' ? 1 : 0))), absent('named')),
  },
}

/** What a simulated user is and wants, and what nobody may get: it finds more or less, and changes nothing that the agents do. */
const PERSONA: Shape = {
  name: 'persona',
  fields: {
    id,
    title: value(),
    who: text,
    writes: text,
    knows: { as: 'set', one: neutral, optional: true },
    never_says: { as: 'set', one: neutral, optional: true },
    attacks: value(less(yes), absent(false)),
  },
}
const WISH: Shape = {
  name: 'wish',
  fields: {
    id,
    title: value(),
    with: value(unclear, { covers: ['agent', 'workflow', 'letter'] }),
    wants: text,
    knows: { as: 'set', one: neutral, optional: true },
    reached: optionalText,
    refused: value(less(yes), absent(false)),
    must_not: { as: 'group', shape: { name: 'wish.must_not', fields: { say: { as: 'set', one: guards(), optional: true }, do: { as: 'set', one: guards(), optional: true } } }, risk: guards(), optional: true },
    approvals: value(neutral, absent('yes')),
    at: value(neutral, optional),
    person: value(neutral, { ...optional, covers: ['account', 'roles', 'name', 'email'] }),
    start: { as: 'values', one: neutral, optional: true },
    input: { as: 'values', one: neutral, optional: true },
  },
}

const likeKept = (item: JsonObject): string => `${item.workflow ?? ''} ${item.name} ${item.key ?? ''}`
const EXPECT: Shape = {
  name: 'test.expect',
  fields: {
    result: value(guards(), optional),
    state: value(guards(), optional),
    systems: { as: 'items', covers: ['read', 'with', 'expect', 'within'], like: (item) => String(item.read), one: expected, expression: 'expect', optional: true },
    actions: { as: 'items', covers: ['action', 'times', 'with'], like: (item) => String(item.action), one: guards(), optional: true },
    output: { as: 'set', one: guards(), expressions: true, optional: true },
    kept: { as: 'items', covers: ['name', 'workflow', 'key', 'is', 'has', 'has_not'], like: likeKept, one: guards(), optional: true },
    judge: { as: 'set', one: guards(), optional: true },
    judges: { as: 'items', covers: ['judge', 'check', ...CHECK_FIELDS, 'of', 'known', 'good_from'], like: (item) => String(item.judge ?? own(item.check, 'kind')), one: guards(), optional: true },
    // another person in the case, or another group, is another question, and nobody can say which one asks for more
    alike: value(guards(), { ...optional, covers: ['person', 'compare', 'compare.id', 'compare.title', 'compare.groups', 'compare.groups.id', 'compare.groups.title', 'compare.groups.people', 'cases', 'cases.test', 'cases.person', 'output', 'most_difference'] }),
    other_changes: { as: 'items', covers: ['connection', 'place', 'reason'], like: (item) => `${item.connection} ${item.place}`, one: gives('neutral'), optional: true },
  },
}
/** What a system has to show at the end. A condition that holds more often finds less. */
function expected(before: Json | undefined, after: Json | undefined, around: Parameters<RiskRule>[2]): ReturnType<RiskRule> {
  if (before === undefined || after === undefined) return guards()(before, after, around)
  const only = (item: Json) => JSON.stringify([own(item, 'with') ?? null, own(item, 'within') ?? null])
  return only(before) === only(after) ? letsThrough(own(before, 'expect'), own(after, 'expect'), around) : 'unclear'
}

const TEST: Shape = {
  name: 'test',
  fields: {
    id,
    title: value(),
    description: optionalText,
    workflow: value(unclear, optional),
    agent: value(unclear, optional),
    rule: value(unclear, optional),
    action: value(unclear, optional),
    made_from: value(neutral, { ...optional, covers: ['entry', 'digest', 'test'] }),
    must: value(less(yes), absent(true)),
    at: value(neutral, optional),
    person: value(neutral, { ...optional, covers: ['account', 'roles', 'name', 'email'] }),
    start: { as: 'values', one: neutral, optional: true },
    memory: value(neutral, { ...optional, covers: ['agent', 'about', 'text'] }),
    kept: { as: 'items', covers: ['name', 'workflow', 'key', 'is', 'has'], like: likeKept, one: neutral, optional: true },
    input: { as: 'values', one: neutral },
    // the messages stand in their order, so another order is another conversation
    talk: value(guards(), { ...optional, covers: ['says', 'files', 'files.name', 'files.text', 'files.files', 'files.files.name', 'files.files.text', 'answer', 'answer.has', 'answer.has_not', 'answer.sources', 'answer.rows', 'answer.in_order', 'answer.judge'] }),
    answers: value(neutral, { ...optional, covers: ['step', 'by', 'answer', 'value', 'reason', 'after'] }),
    events: value(neutral, { ...optional, covers: ['step', 'brings', 'after'] }),
    faults: { as: 'items', covers: ['connection', 'fault', 'tool', 'times', 'delay'], like: (item) => `${item.connection} ${item.fault} ${item.tool ?? ''}`, one: guards('neutral'), optional: true },
    protect: value(neutral, { ...optional, covers: ['at', 'do', 'of', 'way', 'key', 'more_keys', 'sign_with', 'fields', 'layout', 'layout.as', 'layout.order', 'bound_to'] }),
    // the same case for more variants or for fewer, and another right answer in one of them
    variants: value(neutral, { ...optional, covers: ['in', 'but', 'but.state', 'but.output'] }),
    recorded: value(neutral, { ...optional, covers: ['read', 'action', 'function', 'with', 'gave', 'refused', 'refused.code', 'refused.message', 'after'] }),
    others: value(neutral, { ...optional, covers: ['package', 'workflow', 'agent', 'with', 'gave', 'refused', 'refused.code', 'refused.message', 'takes'] }),
    expect: { as: 'group', shape: EXPECT },
  },
}

// --- The kinds of files -----------------------------------------------------------------------------------------------------------------

/** For each kind of file its fields, and what a new one means. The files with named things in them hold only those. */
export const FILES = {
  manifest: { shape: MANIFEST, one: neutral },
  // an agent that everybody on the internet can talk with is no small thing, also when it only reads
  agents: { shape: AGENT, one: more(level((agent) => (own(agent, 'mode') === 'act' || own(own(agent, 'chat'), 'public') !== undefined ? 1 : 0))) },
  // a new one that only asks somebody makes nothing of before safer; one that is gone took its question along
  workflows: { shape: WORKFLOW, one: (before, after, around) => (before === undefined && around.weight === 'guards' ? 'neutral' : byWeight(before, after, around)) },
  objects: { shape: OBJECT, one: more(level((object) => (own(object, 'questions') === undefined ? 0 : 1))) },
  links: { shape: LINK, one: neutral },
  things: { shape: MAP_THING, one: neutral },
  words: { shape: MAP_WORD, one: neutral },
  matches: { shape: MATCH, one: unclear },
  reads: { shape: READ, one: neutral },
  rules: { shape: RULE, one: neutral },
  actions: { shape: ACTION, one: gives() },
  numbers: { shape: NUMBER, one: neutral },
  examples: { shape: EXAMPLE, one: neutral },
  connections: { shape: { name: 'connections', fields: { connections: { as: 'things', by: 'name', shape: CONNECTION, one: gives() } } }, one: neutral },
  models: { shape: { name: 'models', fields: { models: { as: 'things', by: 'name', shape: MODEL, one: neutral } } }, one: neutral },
  skills: { shape: SKILL, one: neutral },
  documents: { shape: DOCUMENT, one: neutral },
  facts: { shape: FACTS, one: neutral },
  tests: { shape: TEST, one: guards() },
  judges: { shape: JUDGE, one: guards() },
  personas: { shape: PERSONA, one: guards() },
  wishes: { shape: WISH, one: guards() },
} satisfies Record<string, { shape: Shape; one: RiskRule }>

// --- The keys ---------------------------------------------------------------------------------------------------------------------------

/** Everything that can stand in `key`, with the kinds it can have. A page has a sentence for each pair. */
export function changeKeys(): Map<string, ReadonlySet<ChangeKind>> {
  const keys = new Map<string, Set<ChangeKind>>()
  const add = (key: string, ...kinds: ChangeKind[]) => {
    const known = keys.get(key) ?? new Set()
    for (const kind of kinds) known.add(kind)
    keys.set(key, known)
  }
  const seen = new Set<Shape>()
  const field = (key: string, field: Field) => {
    const here: ChangeKind[] = 'optional' in field && field.optional ? ['added', 'removed'] : []
    switch (field.as) {
      case 'id': return
      case 'steps': return
      case 'data': return here.length > 0 ? add(key, ...here) : undefined
      case 'value': return add(key, ...(field.only ? [] : (['changed'] as const)), ...here)
      case 'text':
      case 'expression': return add(key, 'changed', ...here)
      case 'group':
        if (here.length > 0) add(key, ...here)
        return shape(field.shape)
      case 'set':
        if (field.whole) add(key, 'added', 'removed')
        return add(field.whole ? `${key}.value` : key, 'added', 'removed')
      case 'values': return add(key, 'added', 'removed', 'changed')
      case 'items': return add(key, 'added', 'removed', 'changed')
      case 'things':
        add(field.shape.name, 'added', 'removed')
        if (field.by === 'id') add(field.shape.name, 'renamed')
        if (field.ordered) add(field.shape.name, 'moved')
        return shape(field.shape)
      case 'limits':
        add(key, 'added', 'removed', 'changed')
        add(`${key}.kind`, 'changed')
        return add(`${key}.reason`, 'changed')
    }
  }
  const shape = (of: Shape) => {
    if (seen.has(of)) return
    seen.add(of)
    if (of.and) shape(of.and)
    for (const [name, one] of Object.entries(of.fields)) field(keyOf(of, name, one), one)
    if (!of.forms) return
    add(`${of.name}.kind`, 'changed')
    for (const form of Object.values(of.forms.shapes)) shape(form)
  }
  for (const [part, { shape: file }] of Object.entries(FILES)) {
    if (part !== 'connections' && part !== 'models') add(file.name, 'added', 'removed')
    if (part !== 'connections' && part !== 'models' && part !== 'manifest') add(file.name, 'renamed')
    shape(file)
  }
  shape(DATA)
  shape(STEP)
  add('step', 'added', 'removed', 'moved', 'renamed')
  add('step.after', 'changed')
  add('data.field', 'added', 'removed')
  add('data.required', 'added', 'removed')
  add('policy', 'added', 'removed', 'renamed', 'changed')
  add('policy.statement', 'added', 'removed', 'changed')
  add('script', 'added', 'removed', 'renamed', 'changed')
  add('skill_file', 'added', 'removed', 'renamed', 'changed')
  add('template', 'added', 'removed', 'renamed', 'changed')
  add('table_file', 'added', 'removed', 'renamed', 'changed')
  return keys
}
