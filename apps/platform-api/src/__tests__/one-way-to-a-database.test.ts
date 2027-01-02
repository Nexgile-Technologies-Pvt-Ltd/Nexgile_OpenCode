/**
 * There is one way to a database of a customer: `ask` in data-connections/ask.ts (WIS-4; ACR-3 #2458, docs/cloud/questions-over-several-sources.md). It holds the rights, the check of the
 * statement, the limits, whose rows somebody sees, the record and the audit log. A question over several sources, a match, a number of the map and a kept page all go through it. Whoever
 * builds a second way goes around all of these, so this test reads the code: who uses an open connection, and for what. A new line here needs the same care as a new right.
 */
import { describe, expect, test } from 'bun:test'
import { join, resolve } from 'node:path'

const SRC = resolve(import.meta.dir, '..')
const PACKAGES = resolve(SRC, '../../../packages')

/** What each file does with the open connections (`DataSessions`). Rows of a customer come out of `read` alone. */
const USES: Readonly<Record<string, readonly string[]>> = {
  'data-connections/ask.ts': ['estimate', 'forget', 'hides', 'read'],
  // what there is in a database, and whether its account can only read: no row
  'data-connections/check.ts': ['forget', 'readContents', 'test'],
  // how many are open now, for whoever runs the platform: two numbers for each kind of system
  'data-connections/env.ts': ['close', 'nowBySystem'],
  'data-connections/handlers.ts': ['forget'],
  // in which tables the database keeps rows or values from the account: what its catalogue says, and no row
  'data-connections/hides.ts': ['hides'],
  'data-connections/own-sign-in.ts': ['forgetPerson', 'tryOut', 'wayTo'],
  'data-connections/rows-handlers.ts': ['forgetPerson'],
}
/** Who names their type or makes them. */
const NAMES = ['data-connections/catalogue.ts', 'data-connections/env.ts', 'data-connections/sessions.ts']
/** Who has what opens a connection to one of the systems: the pool, the systems themselves, and the queries about what there is. */
const OPENS: Readonly<Record<string, readonly string[]>> = {
  'data-connections/sessions.ts': ['ASKED_SYSTEMS', 'SessionPool', 'askOver', 'testWith'],
  // the page at which a person signs in to a system that is no database
  'data-connections/own-sign-in.ts': ['ASKED_SYSTEMS'],
}
const OPENERS = ['ASKED_SYSTEMS', 'SessionPool', 'askOver', 'testWith']
/** What a file gets from the drivers of the Runtime. All of it with `*`. */
const fromDrivers = (text: string): string[] => once([...text.matchAll(/(?:import|export)\s*(?:type\s*)?(\{[^}]*\}|\*[^'"]*)\s*from\s*['"]@nexgile\/agent-runtime\/connectors[^'"]*['"]/g)].flatMap(([, names]) => (names!.startsWith('*') ? ['*'] : OPENERS.filter((name) => new RegExp(`\\b${name}\\b`).test(names!)))))
const DRIVERS = /\b(?:from|import|require)\s*\(?\s*['"](?:pg|pg-\w+|postgres|tedious|mssql|mysql2?(?:\/\w+)?|snowflake-sdk|@google-cloud\/bigquery|@databricks\/sql|@duckdb\/[\w-]+)['"]/

const once = (words: Iterable<string>): string[] => [...new Set(words)].toSorted()
/** What a file does with `env.sessions`. What is passed on is named by the function that gets it, and everything else by its own line: that is always new. */
export function usesIn(text: string): string[] {
  const code = withoutWords(text)
  const uses = [...code.matchAll(/([\w.]+)?\(?\s*\benv\s*\.\s*sessions\b\s*(?:[!?]?\.\s*(\w+))?/g)].map(([whole, before, method]) => method ?? before?.split('.').at(-1) ?? whole.trim())
  const taken = [...code.matchAll(/\{[^{}]*\bsessions\b[^{}]*\}\s*=\s*[^;\n]*\b(?:env|dataEnv)\b[^;\n]*/g)].map(([whole]) => whole.trim())
  return once([...uses, ...taken])
}
/** Comments name these too. */
const withoutWords = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')

async function filesIn(folder: string): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  for await (const path of new Bun.Glob('**/*.ts').scan({ cwd: folder })) {
    const name = path.replaceAll('\\', '/')
    if (/(?:^|\/)__tests__\/|\.(?:test|integration)\.ts$/.test(name)) continue
    files.set(name, await Bun.file(join(folder, path)).text())
  }
  return files
}
const own = await filesIn(SRC)
const found = (of: (text: string) => string[]): Record<string, string[]> => Object.fromEntries([...own].map(([name, text]) => [name, of(text)] as const).filter(([, words]) => words.length > 0).toSorted(([one], [other]) => (one < other ? -1 : 1)))

describe('a database of a customer', () => {
  test('is read in one place', () => {
    expect(own.size).toBeGreaterThan(1_000)
    expect(found(usesIn)).toEqual(USES as Record<string, string[]>)
    expect(Object.keys(USES).filter((name) => USES[name]!.includes('read'))).toEqual(['data-connections/ask.ts'])
  })
  test('is asked a question that the check of statements does not see by one program alone, which shows its answer to nobody', () => {
    // `ofCatalogue` (ask.ts): our own fixed questions, whose answer can name what a person may not see
    expect(Object.keys(found((text) => (/\bofCatalogue\b/.test(withoutWords(text)) ? ['it'] : [])))).toEqual(['company-map/across/source.ts', 'data-connections/ask.ts'])
    expect(Object.keys(found((text) => (/\.procedures\(/.test(withoutWords(text)) ? ['it'] : [])))).toEqual(['company-map/drafting/numbers/places.ts'])
  })
  test('has its connections opened in one place', () => {
    expect(Object.keys(found((text) => (/\bDataSessions\b/.test(withoutWords(text)) ? ['it'] : [])))).toEqual(NAMES)
    const opens = found(fromDrivers)
    expect(opens).toEqual(OPENS as Record<string, string[]>)
  })
  test('is reached with the drivers of the Runtime, and of nothing else here', () => {
    // those of the platform's own database are in packages/db
    expect(Object.keys(found((text) => (DRIVERS.test(withoutWords(text)) ? ['it'] : [])))).toEqual([])
  })
  test('is never reached by what plans a question over several sources and puts it together', async () => {
    const across = await filesIn(join(PACKAGES, 'data-across/src'))
    const ways = [...across].filter(([, text]) => /agent-runtime\/(?!own-process['"])|data-connections|\bfetch\(|from ['"]node:(?:net|tls|http|https|dgram)['"]/.test(withoutWords(text)) || /['"](?:pg|postgres|tedious|mysql2)['"]/.test(withoutWords(text)))
    expect(across.size).toBeGreaterThan(20)
    expect(ways.map(([name]) => name)).toEqual([])
    const { dependencies } = (await Bun.file(join(PACKAGES, 'data-across/package.json')).json()) as { dependencies: Record<string, string> }
    expect(Object.keys(dependencies).toSorted()).toEqual(['@duckdb/node-api', '@nexgile/agent-ontology', '@nexgile/agent-spec', 'zod'])
  })
})

describe('this test', () => {
  test('sees a second way, however it is written', () => {
    for (const [code, use] of [
      ['const rows = await env.sessions.read(place, { sql }, signal)', 'read'],
      ['await x.data.env.sessions\n  .read(place, { sql }, signal)', 'read'],
      ['env.sessions!.asking(open, signal)', 'asking'],
      ['return quickly(env.sessions, open)', 'quickly'],
      ['const { sessions } = env', '{ sessions } = env'],
      ['const { now, sessions: open } = dataEnv(deps)', '{ now, sessions: open } = dataEnv(deps)'],
    ] as const) expect(usesIn(code)).toEqual([use])
    expect(usesIn('const all = env.sessions')).toHaveLength(1)
    expect(usesIn('// env.sessions.read is for ask.ts alone\n/* env.sessions.read */ const signIns = person.sessions.read')).toEqual([])
    expect(fromDrivers("import { type Around, askOver as quickly, SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'")).toEqual(['askOver'])
    expect(fromDrivers("import * as sql from '@nexgile/agent-runtime/connectors/sql/alone'")).toEqual(['*'])
    expect(fromDrivers("import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'")).toEqual([])
    for (const code of ["import pg from 'pg'", "await import('tedious')", 'require("mysql2/promise")', "import { DuckDBInstance } from '@duckdb/node-api'"]) expect(DRIVERS.test(code), code).toBe(true)
  })
})
