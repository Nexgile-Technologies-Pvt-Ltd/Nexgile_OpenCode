/** What a draft will cost, before anything is read: a person chooses the tables with this number beside them. */
import type { TableDescription, TableListing } from './describe.ts'
import type { ModelPart } from './model.ts'

/** Prices of the area, for a million tokens, as texts because an amount is never a floating point number. */
export interface ModelPrice {
  input: string
  output: string
  currency: string
}

export interface Estimate {
  tables: number
  columns: number
  /** Objects that a package can hold are fewer than the tables that were chosen. */
  tooManyForOnePackage: boolean
  /** 0 without a model. */
  modelQuestions: number
  inputTokens: number
  outputTokens: number
  /** Null when nobody set a price, or without a model. */
  cost: { amount: string; currency: string } | null
}

/**
 * Tokens of one table and one column in the data, and in an answer. Measured on descriptions with and without comments: a token is about
 * three characters here, because names such as `KUNNR` are cut into many.
 */
const TOKENS = { tableIn: 45, columnIn: 22, tableOut: 70, columnOut: 14, question: 900 }
/** For questions of people, each column gets a sentence and its words, and each table some numbers. */
const FOR_QUESTIONS = { ...TOKENS, tableOut: 150, columnOut: 45, question: 1_600 }
const CHARACTERS_OF_A_TOKEN = 3
const TABLES_OF_A_QUESTION = 25
const TOKENS_OF_A_QUESTION = 8_000
const COLUMNS_OF_A_QUESTION = 160
const OBJECTS_OF_A_PACKAGE = 1_000

export function estimateDraft(chosen: readonly Pick<TableListing, 'columns'>[], price: ModelPrice | null, withModel: boolean, { questions: forQuestions = false }: { questions?: boolean } = {}): Estimate {
  const tokens = forQuestions ? FOR_QUESTIONS : TOKENS
  const columns = chosen.reduce((sum, table) => sum + table.columns, 0)
  const data = chosen.length * tokens.tableIn + columns * tokens.columnIn
  const questions = !withModel || chosen.length === 0 ? 0 : Math.max(Math.ceil(chosen.length / TABLES_OF_A_QUESTION), Math.ceil(data / TOKENS_OF_A_QUESTION), forQuestions ? Math.ceil(columns / COLUMNS_OF_A_QUESTION) : 0)
  // Each question also names up to 300 keys of other tables
  const others = questions * Math.min(300, Math.max(0, chosen.length - TABLES_OF_A_QUESTION)) * 12
  const inputTokens = questions === 0 ? 0 : data + questions * tokens.question + others
  const outputTokens = questions === 0 ? 0 : chosen.length * tokens.tableOut + columns * tokens.columnOut
  return { tables: chosen.length, columns, tooManyForOnePackage: chosen.length > OBJECTS_OF_A_PACKAGE, modelQuestions: questions, inputTokens, outputTokens, cost: price && questions > 0 ? costOf(inputTokens, outputTokens, price) : null }
}

/** The same after the tables were described: the questions are there, so only the length of the answers is a guess. */
export function estimateParts(parts: readonly ModelPart[], tables: readonly TableDescription[], price: ModelPrice | null): Estimate {
  const columns = tables.reduce((sum, table) => sum + table.columns.length, 0)
  const inputTokens = parts.reduce((sum, { request }) => sum + Math.ceil((request.instructions.length + request.text.length + JSON.stringify(request.answer).length) / CHARACTERS_OF_A_TOKEN), 0)
  const outputTokens = parts.length === 0 ? 0 : tables.length * TOKENS.tableOut + columns * TOKENS.columnOut
  return { tables: tables.length, columns, tooManyForOnePackage: tables.length > OBJECTS_OF_A_PACKAGE, modelQuestions: parts.length, inputTokens, outputTokens, cost: price && parts.length > 0 ? costOf(inputTokens, outputTokens, price) : null }
}

/** Rounded up to a cent: an estimate that is too low is worse than one that is too high. */
export function costOf(inputTokens: number, outputTokens: number, price: ModelPrice): { amount: string; currency: string } {
  // In millionths of the currency for a million tokens, so that nothing is lost
  const micros = (text: string): bigint => {
    const match = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(text)
    if (!match) throw new TypeError(`"${text}" is not a price. Write it with a point, for example "3.00".`)
    return BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'))
  }
  const total = micros(price.input) * BigInt(inputTokens) + micros(price.output) * BigInt(outputTokens)
  const cents = (total + 9_999_999_999n) / 10_000_000_000n
  return { amount: `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`, currency: price.currency }
}
