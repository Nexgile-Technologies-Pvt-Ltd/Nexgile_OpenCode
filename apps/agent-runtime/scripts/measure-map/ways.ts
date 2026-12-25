/** The three ways to draft the map of the company (ONT-8). Each gets an empty folder, an account that can only read, and a limit of time. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { SQL } from 'bun'
import { COMPANY, companyDocuments, FINANCE_API, readLinkml, readPackage, together, type DraftedMap, type Run } from '@nexgile/agent-ontology/bench'
import { cleanEnvironment, runProgram, type Ended } from './program.ts'

export interface Task {
  /** Empty, and of this run alone. */
  folder: string
  /** The database of the company, with the account that can only read. */
  url: string
  /** `nexgile-agents` in one file, as a customer has it. */
  command: string
  /** Longer than this, and the run counts as not finished. */
  seconds: number
  signal: AbortSignal
}
export type RunWay = (task: Task) => Promise<Run>

export const LIBRARY = { package: 'schema-automator', version: '0.5.7', licence: 'BSD-3-Clause' }
/** So that everybody gets the same versions of what the library needs. */
export const LIBRARY_DAY = '2026-12-25'

/** Ends a run without a map. */
class NotFinished extends Error {}

/** Starts programs one after the other. All of them together have the time of the run. */
function starter({ folder, seconds, signal }: Task, env: Record<string, string>) {
  const home = join(folder, 'home')
  mkdirSync(home, { recursive: true })
  const until = performance.now() + seconds * 1000
  return async (command: readonly string[], { input, exits = [0] }: { input?: string; exits?: readonly number[] } = {}): Promise<Ended> => {
    const ended = await runProgram(command, { cwd: folder, env: cleanEnvironment(home, env), input, seconds: Math.max(0, until - performance.now()) / 1000, signal })
    writeFileSync(join(folder, 'said.txt'), `$ ${command.map((word) => basename(word)).join(' ')}\n${ended.out}${ended.error}\n`, { flag: 'a' })
    if (ended.late) throw new NotFinished(`it was not ready after ${seconds} seconds.`)
    if (ended.exit === null || !exits.includes(ended.exit)) throw new NotFinished(`“${command.slice(0, 4).map((word) => basename(word)).join(' ')}” ended with ${ended.exit}: ${lastWords(ended)}`)
    return ended
  }
}
const lastWords = ({ error, out }: Ended): string => (error.trim() || out.trim()).split('\n').at(-1)!.slice(0, 300)

/** Measures the time of a run, and makes a run without a map out of one that did not finish. */
export const timed = (work: (task: Task) => Promise<Omit<Run, 'seconds' | 'why'>>): RunWay => async (task) => {
  const began = performance.now()
  const seconds = () => Math.round((performance.now() - began) / 100) / 10
  try {
    const run = await work(task)
    return { seconds: seconds(), ...run }
  } catch (error) {
    if (!(error instanceof NotFinished)) throw error
    return { seconds: seconds(), money: null, map: null, why: error.message }
  }
}

/** The model that reads the procedures for our own way. Its price is for a million tokens. */
export interface Reader { model: string; service: string; key: { name: string; value: string } | null; price: { input: number; output: number; currency: string } | null }

/** `nexgile-agents map draft` for the database and the service, with a model also for the procedures, and then `map check`. */
export const ours = (reader: Reader | null): RunWay => timed(async (task) => {
  const start = starter(task, { COMPANY: task.url, ...(reader?.key ? { [reader.key.name]: reader.key.value } : {}) })
  const shop = join(task.folder, 'package')
  const agents = (...words: string[]) => ['node', task.command, ...words]
  await start(agents('init', shop))
  await start(agents('map', 'draft', shop, '--from-sql', 'COMPANY', '--name', 'company', '--choose', '*'))
  await start(agents('map', 'draft', shop, '--from-openapi', FINANCE_API, '--name', 'finance', '--connection', 'finance', '--owner', 'role:returns-desk', '--choose', '*'))
  let money: Run['money'] = null
  if (reader) {
    const { out } = await start([...agents('map', 'draft', shop), ...companyDocuments().flatMap(({ name }) => ['--from-document', join(COMPANY, name)]), '--model', reader.model, '--model-service', reader.service, ...(reader.key ? ['--model-key', reader.key.name] : []), '--json', '--yes'])
    const { usage } = JSON.parse(out) as { usage: { input: number; output: number } }
    if (reader.price) money = { amount: ((usage.input * reader.price.input + usage.output * reader.price.output) / 1_000_000).toFixed(4), currency: reader.price.currency }
  }
  // it ends with 1 when it has something against a draft
  const { out } = await start(agents('map', 'check', shop, '--from-sql', 'COMPANY', '--name', 'company', '--json'), { exits: [0, 1] })
  const against = (JSON.parse(out) as { entries: { entry: string; outcome: string }[] }).entries.filter(({ outcome }) => outcome === 'failed').map(({ entry }) => entry)
  return { money, map: readPackage(shop), says: [`“map check” had something against ${against.length} drafts${against.length > 0 ? `: ${against.join(', ')}` : ''}.`] }
})

/** Version 0.5.7 can look for links in the values, but none of its commands takes the option. So it is called as its own documentation calls it from Python. */
const LINKS_IN_VALUES = `import sys
from schema_automator.generalizers.csv_data_generalizer import CsvDataGeneralizer
from schema_automator.utils.schemautils import write_schema
write_schema(CsvDataGeneralizer(infer_foreign_keys=True).convert_multiple(sys.argv[2:], schema_name='company'), sys.argv[1])
`

/**
 * The library with everything of it that fits: `import-sql` for tables, keys and declared links, `import-json-schema` for the service, and
 * with `values` its look at the values for links that nobody has declared.
 */
export const library = ({ schemauto, python }: { schemauto: string; python: string }, { values }: { values: boolean }): RunWay => timed(async (task) => {
  const start = starter(task, {})
  const tables = await exportTables(task.url, join(task.folder, 'tables'))
  const schemas = [...new Set(tables.map(({ schema }) => schema))]
  const maps: DraftedMap[] = []
  const read = (file: string, place: (name: string) => string | null): DraftedMap => readLinkml(readFileSync(join(task.folder, file), 'utf8'), place)
  // it reads what stands on the search path, and writes names without a schema. So it is asked once for each schema, and only that schema counts
  for (const schema of schemas) {
    const path = [...new Set([schema, 'public', ...schemas])]
    const address = new URL(task.url)
    address.protocol = 'postgresql+psycopg2:'
    address.searchParams.set('options', `-csearch_path=${path.join(',')}`)
    await start([schemauto, 'import-sql', address.href, '-o', `sql-${schema}.yaml`])
    const all = read(`sql-${schema}.yaml`, (name) => { const own = path.find((one) => tables.some((table) => table.schema === one && table.name === name)); return own === undefined ? null : `${own}."${name}"` })
    const isOwn = (at: string) => at.startsWith(`${schema}.`) || at.startsWith('nothing.')
    maps.push({ ...all, objects: all.objects.filter(({ at }) => isOwn(at)), links: all.links.filter(({ from }) => isOwn(from.at)) })
  }
  if (values) {
    writeFileSync(join(task.folder, 'links-in-values.py'), LINKS_IN_VALUES)
    // -I: what lies in the folder is data, and no module of Python
    await start([python, '-I', 'links-in-values.py', 'values.yaml', ...tables.flatMap(({ file }) => file ?? [])])
    maps.push(read('values.yaml', (name) => { const own = tables.find((table) => table.file === `tables/${name}.tsv`); return own ? `${own.schema}."${own.name}"` : null }))
  }
  await start([schemauto, 'import-json-schema', '--is-openapi', '-f', 'yaml', '-o', 'openapi.yaml', FINANCE_API])
  maps.push(read('openapi.yaml', (name) => `finance:${name}`))
  return { money: null, map: together(maps) }
})

interface Table { schema: string; name: string; /** Null: the account may not read its rows. */ file: string | null }
/** Each table as a file with tabs, because the library compares values only in files. */
async function exportTables(url: string, folder: string): Promise<Table[]> {
  mkdirSync(folder)
  const sql = new SQL(url, { max: 1 })
  const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`
  const cell = (value: string | null) => (value === null ? '' : /[\t\n\r"]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)
  try {
    const found = (await sql.unsafe(`select nspname as schema, relname as name, has_table_privilege(c.oid, 'select') as readable, array(select attname::text from pg_attribute where attrelid = c.oid and attnum > 0 and not attisdropped order by attnum) as columns
      from pg_class c join pg_namespace n on n.oid = relnamespace where relkind = 'r' and nspname not like 'pg\\_%' and nspname <> 'information_schema' order by 1, 2`)) as { schema: string; name: string; readable: boolean; columns: string[] }[]
    const tables: Table[] = []
    for (const { schema, name, readable, columns } of found) {
      const file = readable ? `tables/${schema}__${name}.tsv` : null
      if (file !== null) {
        const rows = (await sql.unsafe(`select ${columns.map((column) => `${quoted(column)}::text`).join(', ')} from ${quoted(schema)}.${quoted(name)}`).values()) as (string | null)[][]
        writeFileSync(join(folder, basename(file)), `${[columns, ...rows].map((row) => row.map(cell).join('\t')).join('\n')}\n`)
      }
      tables.push({ schema, name, file })
    }
    return tables
  } finally { await sql.close() }
}

/** The guides that say how a map looks. */
const GUIDES = ['package-format.md', 'expressions.md', 'business-map.md', 'map-checks.md']
const DOCS = resolve(import.meta.dir, '../../../../docs/agents')

/** Any coding agent that takes its task on the standard input, works in its folder, and ends. `key`: the one secret that it gets. */
export const agent = (command: readonly string[], key: { name: string; value: string }): RunWay => timed(async (task) => {
  const start = starter(task, { COMPANY: task.url, [key.name]: key.value })
  for (const name of ['documents', 'guide']) mkdirSync(join(task.folder, name))
  copyFileSync(task.command, join(task.folder, 'nexgile-agents.mjs'))
  copyFileSync(FINANCE_API, join(task.folder, 'documents', basename(FINANCE_API)))
  for (const { name, text } of companyDocuments()) writeFileSync(join(task.folder, 'documents', name), text)
  for (const name of GUIDES) copyFileSync(join(DOCS, name), join(task.folder, 'guide', name))
  await start(['node', 'nexgile-agents.mjs', 'init', 'package'])
  const { out } = await start(command, { input: readFileSync(join(COMPANY, 'task.md'), 'utf8') })
  const shop = join(task.folder, 'package')
  const state = join(shop, '.nexgile-map.json')
  if (existsSync(state) && (JSON.parse(readFileSync(state, 'utf8')) as { entries: { writtenBy: { kind: string } }[] }).entries.some(({ writtenBy }) => writtenBy.kind === 'program')) throw new NotFinished('it took the drafts of “map draft”, and not its own.')
  return { money: moneyIn(out), map: readPackage(shop) }
})

/** What Claude Code says at its end with `--output-format json`. Of another agent nobody knows it here. */
export function moneyIn(out: string): Run['money'] {
  for (const line of out.trimEnd().split('\n').reverse()) {
    try {
      const { total_cost_usd: cost } = JSON.parse(line) as { total_cost_usd?: unknown }
      if (typeof cost === 'number') return { amount: cost.toFixed(4), currency: 'USD' }
    } catch { /* it is no JSON */ }
  }
  return null
}
