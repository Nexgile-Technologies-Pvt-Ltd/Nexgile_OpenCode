/**
 * The settings table of docs/cloud/platform-api.md says what `loadConfig` does: every variable of the program has a
 * row, a documented default changes nothing when it is set, and a value one step outside a documented range is refused
 * with the variable's name.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigError, KNOWN_PLATFORM_VARIABLES, loadConfig, SECRET_VARIABLES } from './config'

const PAGE = readFileSync(join(import.meta.dir, '../../../docs/cloud/platform-api.md'), 'utf8')

interface Row {
  names: string[]
  default: string
  rules: string
}

/** The rows of the table under "Configuration", one per line; a cell's `\|` is part of its text. */
const ROWS: Row[] = PAGE.split('\n')
  .filter(line => /^\| `[A-Z][A-Z0-9_]+`/.test(line))
  .map(line => line.replaceAll('\\|', '\u0000').split('|').slice(1, -1).map(cell => cell.replaceAll('\u0000', '|').trim()))
  .filter(cells => cells.length === 3)
  .map(cells => ({ names: [...cells[0]!.matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map(m => m[1]!), default: cells[1]!, rules: cells[2]! }))

const KEY = Buffer.alloc(32, 7).toString('base64')
/** What a start on a developer's machine cannot do without, and the one key that is made at random when it is unset. */
const NEEDED = { DATABASE_URL: 'postgres://nexgile_app:x@127.0.0.1:5442/nexgile', PLATFORM_MASTER_KEY: KEY, PLATFORM_UNSUBSCRIBE_KEY: KEY }

const plain = (config: unknown): unknown => JSON.parse(JSON.stringify(config, (_key, value) => (value instanceof Set ? [...value] : value)))

function problemsOf(env: Record<string, string>): string[] {
  try {
    loadConfig({ ...NEEDED, ...env })
    return []
  } catch (error) {
    if (error instanceof ConfigError) return [...error.problems]
    throw error
  }
}

const number = (text: string): number => Number(text.replaceAll(',', ''))

describe('the settings table of docs/cloud/platform-api.md', () => {
  test('has a row for every PLATFORM_ variable, and none the program does not know', () => {
    const inRows = new Set(ROWS.flatMap(row => row.names))
    const secretFiles = new Set(SECRET_VARIABLES.map(name => `${name}_FILE`))
    expect(KNOWN_PLATFORM_VARIABLES.filter(name => !inRows.has(name) && !secretFiles.has(name))).toEqual([])
    expect([...inRows].filter(name => name.startsWith('PLATFORM_') && !KNOWN_PLATFORM_VARIABLES.includes(name))).toEqual([])
  })

  test('says of every secret that it may come from a file', () => {
    const silent = ROWS.filter(row => row.names.some(name => (SECRET_VARIABLES as readonly string[]).includes(name)) && !/_FILE/.test(PAGE.split('\n').find(line => line.startsWith(`| \`${row.names[0]!}\``))!))
    expect(silent.map(row => row.names[0]!)).toEqual([])
  })

  test('a documented default, set by hand, changes nothing', () => {
    const base = plain(loadConfig(NEEDED))
    const wrong: string[] = []
    for (const row of ROWS) {
      const value = /^`([^`]*)`$/.exec(row.default)?.[1]
      // `<…>`, `${…}` and the name of another variable stand for a value; they are none
      if (value === undefined || row.names.length !== 1 || /[<>$]|^[A-Z][A-Z0-9_]+$/.test(value)) continue
      // the address the cloud's own library takes when the variable is unset, which this service leaves to it
      if (row.names[0] === 'GCE_METADATA_HOST') continue
      const env = { [row.names[0]!]: value }
      const problems = problemsOf(env)
      // a setting of one provider is refused with any other
      if (problems.some(problem => /\bonly\b/.test(problem))) continue
      if (problems.length > 0) wrong.push(`${row.names[0]!}=${value}: ${problems[0]!}`)
      else if (!Bun.deepEquals(plain(loadConfig({ ...NEEDED, ...env })), base)) wrong.push(`${row.names[0]!}: the default is not ${value}`)
    }
    expect(wrong).toEqual([])
  })

  test('a value one step outside a documented range is refused', () => {
    const wrong: string[] = []
    let ranges = 0
    for (const row of ROWS) {
      const range = /^(\d[\d,]*)–(\d[\d,]*)(?=[;,. ]|$)(?! of `)/.exec(row.rules)
      if (!range || row.names.length !== 1) continue
      ranges++
      const [name] = row.names as [string]
      const [min, max] = [number(range[1]!), number(range[2]!)]
      const refused = (value: number): boolean => problemsOf({ [name]: String(value) }).some(problem => problem.startsWith(`${name}:`))
      for (const outside of [min - 1, max + 1]) if (!refused(outside)) wrong.push(`${name}=${outside} is accepted`)
    }
    expect(wrong).toEqual([])
    expect(ranges).toBeGreaterThan(40)
  })
})
