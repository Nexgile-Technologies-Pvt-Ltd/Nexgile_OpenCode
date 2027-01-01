/** Asks the same question twice: over the whole tables in DuckDB, and of a system that has the same records. */
import { expect } from 'bun:test'
import type { DuckDBConnection } from '@duckdb/node-api'
import type { RawAnswer, Scalar } from '../../driver.ts'
import { SqlFailure } from '../../failure.ts'
import type { App, Cell } from '../app.ts'
import { engineType } from '../engine.ts'
import { AppSession, type AppSessionOptions } from '../session.ts'
import { asked, duck, fill, workOut } from './duck.ts'
import type { MadeUpTable } from './made-up-app.ts'
import { inWordsOf, question } from './random-questions.ts'

export const NOW = new Date('2026-12-31T20:00:00Z')
export const ZONES = ['UTC', 'Europe/Berlin', 'America/New_York'] as const

export const sessionOf = (app: App, more: Partial<AppSessionOptions> = {}): AppSession => new AppSession({ app, around: { now: () => NOW, kept: new Map() }, workOut, zone: 'UTC', readMs: 30_000, ...more })
export const ask = (session: AppSession, sql: string, values: Record<string, Scalar> = {}, limit = 5_000): Promise<RawAnswer> => {
  const parts = sql.split(/(:[a-z]\w*)/).map((part) => (part.startsWith(':') && Object.hasOwn(values, part.slice(1)) ? { parameter: part.slice(1) } : part))
  return session.read({ question: { kind: 'query', parts, values: new Map(Object.entries(values)), isRead: true }, limit, person: null, timeoutMs: 30_000 }, new AbortController().signal)
}

/** What a question is refused with. */
export const refusalOf = async (work: Promise<unknown>): Promise<SqlFailure> => {
  const error = await work.then(() => null, (one: unknown) => one)
  if (!(error instanceof SqlFailure)) throw new Error(`It was not refused: ${String(error)}`)
  return error
}
/** Values that would be a part of the question, if somebody forgot that they are values. */
export const TRAPS = ["x' OR Name != '", "O'Brien", 'back\\slash', "\\' OR Id != null OR Name = '", "x' or Nummer ne '", "')&$top=1", 'x&$filter=true', 'a\nb', '%', '_', '*', '😀', '%27 or 1 eq 1', '%2e%2e/', '../..', '^ORname!=', 'javascript:gs.getUserID()', '#', '+', '/$count']

/** The same rows in DuckDB, as this system would compare them. */
export async function whole(tables: readonly MadeUpTable[], zone: string, ignoresCase: boolean, /** An amount has more of them than people see. */ digits?: readonly [number, number]): Promise<DuckDBConnection> {
  const connection = await duck(zone)
  for (const { name, fields, rows } of tables) await fill(connection, { name, columns: fields.map((field) => ({ name: field.name, type: engineType({ ...field, ...(digits && { digits }) }, ignoresCase) })), rows })
  return connection
}

/** `12.50` and `12.5` are one number, and of "Won" and "WON" nobody has said which one stands for both. */
function shown(cell: Cell, ignoresCase: boolean): Cell {
  if (cell === null) return null
  if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(cell)) return String(Number(Number(cell).toPrecision(11)))
  return ignoresCase ? cell.toLowerCase() : cell
}
export const shownRows = (rows: readonly Cell[][], ignoresCase: boolean, inOrder: boolean): string[] => {
  const all = rows.map((row) => JSON.stringify(row.map((cell) => shown(cell, ignoresCase))))
  return inOrder ? all : all.sort()
}

export interface Difference { seed: number; sql: string; whole: string[]; ours: string[] | string }
/** So many questions were asked, and these had another answer. */
export async function differences({ seeds, tables, connection, app, zone, names = {}, ignoresCase, made = question }: {
  seeds: readonly number[]; tables: readonly MadeUpTable[]; connection: DuckDBConnection; app: App; zone: string; names?: Readonly<Record<string, string>>; ignoresCase: boolean; made?: typeof question
}): Promise<{ asked: number; different: Difference[] }> {
  const at = `TIMESTAMPTZ '${NOW.toISOString()}'`
  const different: Difference[] = []
  let count = 0
  for (const seed of seeds) {
    const { sql, inOrder } = made(seed, tables)
    // a system has more fields than these
    if (Object.keys(names).length > 0 && /^select \* from \w+ t\b/.test(sql)) continue
    let rows: Cell[][]
    try {
      rows = (await asked(connection, sql.replaceAll('current_date', `CAST(${at} AS DATE)`).replaceAll('now()', at))).rows
    } catch {
      // the program that makes them up can name a field that two tables have
      continue
    }
    count++
    const expected = shownRows(rows, ignoresCase, inOrder)
    const text = inWordsOf(sql, names)
    try {
      const answer = await ask(sessionOf(app, { zone }), text)
      const ours = shownRows(answer.rows, ignoresCase, inOrder)
      if (JSON.stringify(ours) !== JSON.stringify(expected)) different.push({ seed, sql: text, whole: expected.filter((row) => !ours.includes(row)).slice(0, 3), ours: ours.filter((row) => !expected.includes(row)).slice(0, 3) })
    } catch (error) {
      // nor two tables with a field of the same name
      if (Object.keys(names).length > 0 && String(error).includes('Ambiguous reference')) { count--; continue }
      different.push({ seed, sql: text, whole: expected.slice(0, 2), ours: String(error).slice(0, 600) })
    }
  }
  return { asked: count, different }
}
export const upTo = (from: number, count: number): number[] => Array.from({ length: count }, (_, at) => from + at)
export const expectSame = ({ asked: count, different }: { asked: number; different: Difference[] }, atLeast: number): void => {
  expect(different).toEqual([])
  expect(count).toBeGreaterThanOrEqual(atLeast)
}
