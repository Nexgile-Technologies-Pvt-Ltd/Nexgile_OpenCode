/**
 * WIS-4 (#2366): what a view takes its rows from, read out of the statement that made it. Whoever hides a column has to know which views show it under another
 * name, so what cannot be said for sure is said to be unclear.
 */
import { init, Parser } from '@guanmingchiu/sqlparser-ts'
import { isTangled } from '@nexgile/agent-ontology/from-sql'
import { givesRows, mayCall } from './functions.ts'
import { WRITING, type SystemKind } from './systems.ts'

export interface Uses {
  /** Each name as it is written there: `['sales', 'orders']`, or `['orders']` alone. Those that a `with` gives are among them. */
  tables: string[][]
  /** Of these the statement makes some itself. */
  own: string[]
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
const isPart = (value: Json | undefined): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)
const namesIn = (name: Json | undefined): string[] | null => {
  if (!Array.isArray(name) || name.length === 0) return null
  const all = name.map((part) => (isPart(part) && isPart(part.Identifier) && typeof part.Identifier.value === 'string' ? part.Identifier.value : null))
  return all.every((one) => one !== null) ? all : null
}
/** A longer one is read by a person. */
const MOST_LETTERS = 200_000

let ready: Promise<unknown> | null = null

/** Null: nobody can say it, because a part of the statement is unknown here or works out a name, or a function in it could read something itself. */
export async function usesOf(system: SystemKind, definition: string): Promise<Uses | null> {
  await (ready ??= init())
  if (definition.length > MOST_LETTERS || isTangled(definition)) return null
  let statements: Json[]
  try {
    statements = JSON.parse(Parser.parseToJson(definition.trim().replace(/;\s*$/, ''), WRITING[system].dialect)) as Json[]
  } catch {
    return null
  }
  const [statement] = statements
  if (statements.length !== 1 || !isPart(statement)) return null
  const query = 'Query' in statement ? statement.Query : isPart(statement.CreateView) ? statement.CreateView.query : undefined
  if (!isPart(query)) return null
  const tables = new Map<string, string[]>()
  const own = new Set<string>()
  let isClear = true
  const called = (name: Json | undefined, isKnown: (system: SystemKind, name: string) => boolean): void => {
    const parts = namesIn(name)
    if (parts === null || !isKnown(system, parts.map((part) => part.toLowerCase()).join('.'))) isClear = false
  }
  const look = (value: Json): void => {
    if (Array.isArray(value)) return value.forEach(look)
    if (!isPart(value)) return
    if (Array.isArray(value.cte_tables)) for (const cte of value.cte_tables) if (isPart(cte) && isPart(cte.alias) && isPart(cte.alias.name)) own.add(String(cte.alias.name.value).toLowerCase())
    for (const [key, inside] of Object.entries(value)) {
      if (key === 'Table' && isPart(inside) && 'name' in inside) {
        if (isPart(inside.args)) called(inside.name, givesRows)
        else {
          const parts = namesIn(inside.name)
          if (parts) tables.set(parts.join('\0'), parts)
          else isClear = false
        }
      } else if (key === 'TableFunction' && isPart(inside)) {
        const { expr, ...more } = inside
        if (isPart(expr) && isPart(expr.Function)) called(expr.Function.name, givesRows)
        else isClear = false
        look(isPart(expr) && isPart(expr.Function) ? expr.Function.args! : expr!)
        look(more)
        continue
      } else if (key === 'Function' && isPart(inside) && 'name' in inside) {
        // behind "from" it gives rows, and everywhere else a value
        called(inside.name, 'lateral' in inside ? givesRows : mayCall)
      }
      look(inside)
    }
  }
  look(query)
  return isClear ? { tables: [...tables.values()], own: [...own] } : null
}
