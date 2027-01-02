/** The tree of a statement, as the parser gives it, and where its parts stand in the text. */
import { init, Parser } from '@guanmingchiu/sqlparser-ts'
import { isTangled, TANGLED } from '@nexgile/agent-ontology/from-sql'
import { SqlFailure } from '../failure.ts'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type Part = { [key: string]: Json }
export interface Ident { value: string; quote_style: string | null; span: Span }
interface Place { line: number; column: number }
export interface Span { start: Place; end: Place }

export const isPart = (value: Json | undefined): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value)
/** `{ "BinaryOp": {…} }`: what a part is, and what it holds. A word alone is a part without anything. */
export const only = (value: Json | undefined): [kind: string, inside: Json] => (typeof value === 'string' ? [value, null] : isPart(value) ? (Object.entries(value)[0] ?? ['', null]) : ['', null])
export const low = (name: string): string => name.toLowerCase()
export const identsIn = (name: Json | undefined): Ident[] | null => {
  const all = (Array.isArray(name) ? name : []).map((part) => (isPart(part) && isPart(part.Identifier) ? (part.Identifier as unknown as Ident) : null))
  return all.length > 0 && all.every((one) => one !== null) ? all : null
}
/** `date_trunc`, or nothing for one of a schema. */
export const functionName = (called: Part): string => { const parts = identsIn(called.name); return parts?.length === 1 ? low(parts[0]!.value) : '' }
/** What stands between its brackets, or null when something there has a name or is a star. */
export function argumentsOf(called: Part): Json[] | null {
  if (called.args === 'None') return []
  const list = isPart(called.args) && isPart(called.args.List) ? called.args.List : null
  if (list === null || (Array.isArray(list.clauses) && list.clauses.length > 0)) return null
  const all = (list.args as Json[]).map((arg) => { const [kind, inside] = only(arg); const [which, expr] = only(inside); return kind === 'Unnamed' && which === 'Expr' ? expr : null })
  return all.every((one) => one !== null) ? all : null
}
export const withoutBrackets = (expr: Json): Json => (isPart(expr) && 'Nested' in expr ? withoutBrackets(expr.Nested!) : expr)

/** With the values in it: a list of 10,000 numbers of customers is a part of some questions. */
const MOST_LETTERS = 400_000
let ready: Promise<unknown> | null = null

/** The tree of one statement that reads. `Parser.format` stays out of it: it writes `'\'''` in such a way that the text ends in another place. */
export async function treeOf(text: string): Promise<Part> {
  await (ready ??= init())
  const not = (why: string) => new SqlFailure('refused', 'bad_query', why)
  if (text.length > MOST_LETTERS || isTangled(text, { endsAtQuotes: true })) throw new SqlFailure('refused', 'too_long', text.length > MOST_LETTERS ? `The statement has more than ${MOST_LETTERS.toLocaleString('en-US')} letters, with its values.` : TANGLED)
  try {
    const all = JSON.parse(Parser.parseToJson(text, 'duckdb')) as Part[]
    const [kind, query] = only(all[0])
    if (all.length !== 1 || kind !== 'Query' || !isPart(query)) throw not('A read is one statement that begins with "select" or "with".')
    return query
  } catch (error) {
    if (error instanceof SqlFailure) throw error
    const at = /at Line: (\d+), Column: (\d+)/.exec(error instanceof Error ? error.message : String(error))
    throw not(`This is no statement in the SQL of DuckDB, in which this system is asked${at ? ` (line ${at[1]}, column ${at[2]})` : ''}.`)
  }
}

/** The signs of a text, which the parser counts line by line and from 1. */
export class Signs {
  private readonly begins: number[] = [0]
  constructor(readonly text: string) {
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) this.begins.push(at + 1)
  }

  at({ line, column }: Place): number {
    const from = this.begins[line - 1]!
    let at = from
    // a sign outside of the first 65,536 is one for the parser and two here
    for (let left = column - 1; left > 0; left--) at += this.text.codePointAt(at)! > 0xffff ? 2 : 1
    return at
  }
}

export interface Word { kind: 'word' | 'name' | 'text' | 'sign'; text: string; from: number; to: number }

const WORD = /(?<skipped>\s+|--[^\n]*)|(?<name>"(?:[^"]|"")*")|(?<text>[eE]'(?:[^'\\]|\\[^]|'')*'|'(?:[^']|'')*'|\$(?<tag>(?:[\p{L}_][\p{L}\p{N}_]*)?)\$[^]*?\$\k<tag>\$)|(?<word>[\p{L}_][\p{L}\p{N}_$]*|\d[\w.]*)|(?<sign>[^])/uy
/** One inside of another one ends it only where its own end stands. */
function behindComment(text: string, from: number): number {
  let depth = 0
  for (let at = from; at < text.length; at++) {
    if (text.startsWith('/*', at)) { depth++; at++ } else if (text.startsWith('*/', at) && --depth === 0) return at + 2
    else if (text.startsWith('*/', at)) at++
  }
  return text.length
}

/** The words of a statement, without its comments. */
export function wordsIn(text: string): Word[] {
  const all: Word[] = []
  for (let at = 0; at < text.length;) {
    if (text.startsWith('/*', at)) { at = behindComment(text, at); continue }
    WORD.lastIndex = at
    const { 0: whole, groups } = WORD.exec(text)!
    const kind = (['name', 'text', 'word', 'sign'] as const).find((one) => groups![one] !== undefined)
    if (kind) all.push({ kind, text: whole, from: at, to: at + whole.length })
    at += whole.length
  }
  return all
}

export interface Edit { from: number; to: number; by: string }
export function edited(text: string, edits: readonly Edit[]): string {
  let [all, at] = ['', 0]
  // of two at one place the longer one counts, and then the later one. One inside of another one is gone with it
  for (const { from, to, by } of edits.map((edit, index) => ({ ...edit, index })).sort((a, b) => a.from - b.from || b.to - a.to || b.index - a.index)) {
    if (from < at) continue
    all += text.slice(at, from) + by
    at = to
  }
  return all + text.slice(at)
}
export const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
