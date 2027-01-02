/** The types of an expression. They come from the schemas of the package, before anything runs. */
import type { RateType } from './rates.ts'

interface Openable {
  /** A step `protect` has opened it, so a sign stands in its place in the run (`hidden.ts`). `readable`: agents get the true value. */
  isHidden?: 'opened' | 'readable'
}

export type ExprType =
  /**
   * `oneOf` holds the only possible texts, when the schema names them. `most`: how many characters it can have, when the schema says it.
   * `isFile`: the text is the number of a file that a person gave, and not what is in it. `readable`: of one that was opened, the columns that
   * agents may read.
   */
  | (Openable & { kind: 'text'; oneOf?: readonly string[]; most?: number; isFile?: true; readable?: readonly string[] })
  | (Openable & { kind: 'whole' })
  /** An exact number with digits after the point. In JSON it is a text such as `"12.50"`, never a number. */
  | (Openable & { kind: 'decimal'; /** It is the exchange rate of its row, or something times it. */ rate?: RateType })
  /**
   * The same with a currency. `currency: null` when only the run knows it: then `currencyField` is the field beside it that says it. `lost`: a
   * step handed the amount on without its currency, which is this reference there.
   */
  | (Openable & { kind: 'money'; currency: string | null; currencyField?: string; lost?: string })
  | (Openable & { kind: 'boolean' })
  /** `ofTime`: the day of a column that holds a time. Over rows a time counts by its day, and only `minutes_between` looks at the time. */
  | (Openable & { kind: 'date'; ofTime?: true })
  | (Openable & { kind: 'time' })
  /** `most` and `least`: how many items it can have, when the schema says it. `gaps`: an item may be null. */
  | { kind: 'list'; of: ExprType; most?: number; least?: number; gaps?: boolean }
  | { kind: 'object'; fields: Readonly<Record<string, ExprField>> }
  /** A value that no schema describes. It can only be passed on, or asked about with `is_missing`. */
  | { kind: 'unknown' }

export interface ExprField {
  type: ExprType
  /** True when a valid value may leave it out: a field that is not required, a step that may be skipped. */
  optional?: boolean
}

/** What an expression may refer to at its place in the package. What is left out here is an error in the expression. */
export interface ExprTypes {
  input?: ExprType
  /** Only for the `check` of an action, and where a step looks at its own result. */
  output?: ExprType
  /** The results of the steps that are finished before, by their id. */
  steps?: Readonly<Record<string, ExprField>>
  /** Other steps of the workflow, so that a message can say that one is there and not finished yet. */
  otherSteps?: readonly string[]
  /** The steps of the workflow that never have a result, by their id: what kind of step each one is. */
  withoutResult?: Readonly<Record<string, 'choose' | 'parallel' | 'end'>>
  /** What the workflow keeps from one run for the next one, by its name. A value that is not there at the first run is optional. */
  kept?: Readonly<Record<string, ExprField>>
  /** Long lists that the workflow keeps. They only answer whether something is in them. */
  keptLists?: readonly string[]
  /** True where a connector fills in the values: it knows the input and nothing of the run. */
  hasNoRun?: boolean
  /**
   * Whether it is known for whom the run works. Left out: where the run is known, and there it can be nobody. True: in what an action needs
   * before it is done, and in the call of a business system, which knows nothing else of the run. Without a person the gateway refuses it, so
   * nothing is missing inside. False: in what is made before the run is there, such as the key of a case.
   */
  hasRunPerson?: boolean
  /** True where the connector opens the files of the input: what a file is called and what is in it are its fields (`FIELDS_OF_FILE`). */
  opensFiles?: true
  /** True in a step `data`, whose expressions can use a hash key of the area. */
  hasHashKeys?: true
  /** True where the true values of what a step `protect` has opened are known: in a step `data` and in a condition. */
  knowsHidden?: true
  /** True in the words of an email that says something waits: `${deadline.day}`. */
  hasDeadline?: boolean
  /** The columns of one table, for a condition over its rows. Then a name without quotes is a column. */
  row?: ExprType
  /** The person who asks, for the rows that a role sees. */
  person?: ExprType
  /** Only inside `each`. `${index}` is known when this is. */
  item?: ExprType
  /** What may have no value as a whole: the result of a read that found nothing, an item of a list that is null. */
  optional?: { readonly output?: boolean; readonly item?: boolean }
  /**
   * Values that a condition before this place has asked about: `${steps.look.output}`. They are there, although they may be missing elsewhere.
   * `len(${input.lines})` is a list that has at least one item.
   */
  there?: ReadonlySet<string>
}

/** What is known where a business system is called, beside the input: nothing of the run but the person for whom it works. */
export const INSIDE_CALL = { hasNoRun: true, hasRunPerson: true } as const satisfies ExprTypes

export const TEXT: ExprType = { kind: 'text' }
export const WHOLE: ExprType = { kind: 'whole' }
export const DECIMAL: ExprType = { kind: 'decimal' }
export const BOOLEAN: ExprType = { kind: 'boolean' }
export const DATE: ExprType = { kind: 'date' }
export const TIME: ExprType = { kind: 'time' }

/**
 * What a call can say of a file in its input: `${input.letter.name}`. `base64` is all of it as a text, for a system that takes files inside of JSON
 * or XML. `link` is an address where the system gets it by itself for some minutes. `sha256` is written in small hexadecimal digits.
 */
export const FIELDS_OF_FILE = { name: TEXT, type: TEXT, size: WHOLE, sha256: TEXT, base64: TEXT, link: TEXT } as const satisfies Readonly<Record<string, ExprType>>
export type FileField = keyof typeof FIELDS_OF_FILE
export const isFileField = (name: string): name is FileField => Object.hasOwn(FIELDS_OF_FILE, name)

export const isNumber = (type: ExprType): boolean => type.kind === 'whole' || type.kind === 'decimal'

/** The type in the words of a message: "a text", "an amount in EUR". */
export function sayType(type: ExprType): string {
  switch (type.kind) {
    case 'text': return 'a text'
    case 'whole': return 'a whole number'
    case 'decimal': return 'a number'
    case 'money': return type.currency ? `an amount in ${type.currency}` : 'an amount of money'
    case 'boolean': return 'true or false'
    case 'date': return 'a date'
    case 'time': return 'a time'
    case 'list': return 'a list'
    case 'object': return 'an object'
    case 'unknown': return 'a value without a known type'
  }
}
