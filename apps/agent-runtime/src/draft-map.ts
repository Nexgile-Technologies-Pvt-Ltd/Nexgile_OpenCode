/**
 * Drafts the business map from a SQL database (ONT-2): objects, links and what only a person can answer, as a file that `mergeDrafts` can
 * meet again. Nothing is approved here, and the database is only read. docs/agents/business-map.md is the guide.
 *
 *     draft-map --database ORDERS_DATABASE_URL                                   which tables there are, and what a draft would cost
 *     draft-map --database ORDERS_DATABASE_URL --tables 'sales.*' --out map.json
 */
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import { ENTRY_KINDS } from '@nexgile/agent-ontology'
import { EMPTY_MAP, type BusinessMap } from '@nexgile/agent-ontology/entry'
import { ConnectionLost, SqlFailed, draftFromDatabase, emptyProgress, estimateDraft, placeDrafts, placeOf, type DraftModel, type DraftProgress, type DraftStep, type ModelPrice, type TableListing } from '@nexgile/agent-ontology/from-sql'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { openNetwork, networkSettings } from '@nexgile/agent-runtime/http'
import { createModelClient, listedModel, localSecrets, readModelSettings } from '@nexgile/agent-runtime/models'
import { DraftModelFailed, WrongAddress, draftModel, openDatabase, type OpenedDatabase } from '@nexgile/agent-runtime/sql-reader'
import type { Output } from './main.ts'

const USAGE = `Usage: draft-map --database <variable> [--tables <pattern>]... [--out <file>]
  --database <variable>  The environment variable with the address, such as postgres://name:password@host/database
                         or sqlserver://name:password@host/database
  --tables <pattern>     sales.orders, or sales.* for all of a schema. Can stand several times. Without it, the tables are only listed
  --out <file>           The map, as JSON. When it is there, the drafts join it, and what a person wrote stays
  --name <name>          What the drafts call this database. Without it, the name in the address
  --example-values       Also read different values of columns that look like a list of choices. Off without it
  --models <file>        Ask a model for titles and meanings: a file with "models:" as in docs/agents/models.md
  --area <id>            The area in that file whose model "main" is asked
  --yes                  Start, although a model costs money`

/** What was read before a break is used again for this long. After it, the database may have changed. */
const GOES_ON_FOR_MS = 24 * 3_600_000
const WRITE_EVERY_MS = 5_000
const BY = { kind: 'program', name: 'draft-map' } as const

/** A mistake of the person who called it: one sentence, and the exit code 2. */
class WrongCall extends Error {}

const mapFile = z.object({
  entries: z.array(z.object({ kind: z.enum(ENTRY_KINDS), content: z.looseObject({ id: z.string() }), state: z.string(), writtenBy: z.looseObject({ kind: z.string() }), writtenAt: z.string() }).loose()),
  removed: z.array(z.looseObject({ kind: z.enum(ENTRY_KINDS), id: z.string() })),
})

export async function draftMap(args: string[], output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<number> {
  try {
    return await run(args, output, env, signal)
  } catch (error) {
    if (error instanceof WrongCall) { output.err(error.message); return 2 }
    // What the database says can name the account, and never the password or the address
    if (error instanceof ConnectionLost || error instanceof SqlFailed || error instanceof DraftModelFailed) { output.err(`${error.message}${error instanceof DraftModelFailed ? ` (${error.code})` : ''}`); return 1 }
    if (signal?.aborted) { output.err('Stopped.'); return 1 }
    throw error
  }
}

async function run(args: string[], output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<number> {
  const options = readOptions(args)
  const { reader, close } = open(options, env)
  try {
    const account = await reader.account()
    if (account.tooMuch.length === 0) output.out(`The account "${account.name}" can only read.`)
    else for (const sentence of [`The account "${account.name}" has more rights than this needs. Nothing is changed, but an account that can only read is safer:`, ...account.tooMuch.map((one) => `- ${one}`)]) output.err(sentence)

    const list = await reader.list()
    if (options.tables.length === 0) { showTables(list, output); return 0 }
    const chosen = choose(list, options.tables)
    const model = options.models === undefined ? null : await openModel(options.models, options.area!, env, signal)
    const estimate = estimateDraft(chosen, model?.price ?? null, model !== null)
    output.out(`${count(chosen.length, 'table')} with ${count(estimate.columns, 'column')} of "${reader.name}".`)
    if (estimate.tooManyForOnePackage) output.err('One package holds at most 1,000 objects. Choose fewer tables, or divide them between packages later.')
    if (model) {
      output.out(`The model "${model.name}" would get ${count(estimate.modelQuestions, 'question')}: about ${number(estimate.inputTokens)} tokens in and ${number(estimate.outputTokens)} out${estimate.cost ? `, about ${estimate.cost.amount} ${estimate.cost.currency}` : '. Nobody set a price for it'}.`)
      if (!options.yes) { output.out('Nothing was sent. Add --yes to start.'); return 0 }
    }

    const before = readMap(options.out)
    const reading = openProgress(`${options.out}.reading`, { database: reader.name, exampleValues: options.exampleValues }, output)
    let drafts
    try {
      drafts = await draftFromDatabase({
        reader,
        tables: chosen,
        exampleValues: options.exampleValues,
        progress: reading.progress,
        save: reading.save,
        report: steps(output),
        ...(model ? { model: model.model } : {}),
        ...(signal ? { signal } : {}),
      })
    } catch (error) {
      reading.write()
      output.err(`What was read so far is in ${reading.path}. The same command goes on from there.`)
      throw error
    }
    const placed = await placeDrafts(before, reader, drafts, BY, new Date().toISOString())
    writeWhole(options.out, `${JSON.stringify(placed.map, null, 2)}\n`)
    reading.remove()

    const links = drafts.links
    const guessed = links.filter((link) => link.how !== 'key').length
    output.out(`Found: ${count(drafts.tables.length, 'object')} and ${count(links.length, 'link')}. The database declares ${links.length - guessed} of the links, and ${guessed} are guesses.`)
    for (const [what, report] of [['Objects', placed.objects], ['Links', placed.links]] as const) output.out(`${what}: ${report.added.length} new, ${report.updated.length} changed, ${report.unchanged.length} as before, ${report.proposed.length} proposed beside what a person wrote, ${report.stayRemoved.length} stay removed.`)
    const questions = placed.map.entries.flatMap((entry) => entry.open ?? []).filter((point) => point.kind === 'question')
    if (questions.length + placed.questions.length > 0) {
      output.out(`${count(questions.length + placed.questions.length, 'question')} for a person:`)
      for (const { text } of [...questions, ...placed.questions].slice(0, 20)) output.out(`- ${text}`)
    }
    const why = { technical: 'a program keeps it for itself', copy: 'a copy', no_columns: 'no column that can be read', odd_name: 'a name that no file may hold', unreadable: 'no right to read it', no_right: 'no right to read it', too_slow: 'too slow', gone: 'gone', failed: 'the database refused' }
    if (drafts.leftOut.length > 0) output.out(`Left out: ${drafts.leftOut.map((one) => `${one.table} (${why[one.why]})`).join(', ')}.`)
    if (drafts.outside.length > 0) output.out(`The database also links to tables that were not chosen: ${[...new Set(drafts.outside.map((one) => one.to))].join(', ')}.`)
    if (drafts.notCompared > 0) output.out(`The values of ${count(drafts.notCompared, 'column')} were not compared, because there were too many.`)
    if (model) output.out(`The model answered with ${number(drafts.usage.input)} tokens in and ${number(drafts.usage.output)} out. Thrown away: ${drafts.thrown.invented} names that do not exist, ${drafts.thrown.impossible} that cannot be, ${drafts.thrown.unusable} texts that no file may hold. Without an answer: ${count(drafts.unanswered, 'question')}.`)
    output.out(`Written: ${options.out}`)
    return 0
  } finally {
    await close()
  }
}

interface Options {
  database: string
  name?: string
  tables: string[]
  out: string
  exampleValues: boolean
  models?: string
  area?: string
  yes: boolean
}

function readOptions(args: string[]): Options {
  let values
  try {
    values = parseArgs({ args, options: { database: { type: 'string' }, name: { type: 'string' }, tables: { type: 'string', multiple: true }, out: { type: 'string' }, 'example-values': { type: 'boolean' }, models: { type: 'string' }, area: { type: 'string' }, yes: { type: 'boolean' } } }).values
  } catch {
    // What parseArgs says repeats the argument, and somebody may have written an address there
    throw new WrongCall(USAGE)
  }
  const { database, name, tables = [], out, models, area } = values
  if (database === undefined) throw new WrongCall(USAGE)
  if (args.some((arg) => arg.includes('://'))) throw new WrongCall('An address stays in the history of the shell, with its password. Put it into an environment variable, and write the name of the variable after --database.')
  if (tables.length > 0 && out === undefined) throw new WrongCall('Say where to write the map: --out <file>')
  if ((models === undefined) !== (area === undefined)) throw new WrongCall('--models and --area belong together: the file with the connections, and the area whose model is asked.')
  if (name !== undefined && (name.trim() === '' || name.length > 200 || /[\p{Cc}\p{Cf}]/u.test(name))) throw new WrongCall('Give the database a name of one line, at most 200 characters.')
  return { database, ...(name === undefined ? {} : { name }), tables: tables.flatMap((one) => one.split(',')).map((one) => one.trim()).filter((one) => one !== ''), out: out ?? '', exampleValues: values['example-values'] === true, ...(models === undefined ? {} : { models, area: area! }), yes: values.yes === true }
}

const ADDRESSES = 'postgres://name:password@host/database or sqlserver://name:password@host/database'

function open(options: Options, env: Record<string, string | undefined>): OpenedDatabase {
  const url = env[options.database]?.trim()
  if (!url) throw new WrongCall(`The variable ${options.database} is empty or not set.`)
  let opened
  try {
    opened = openDatabase({ url, name: options.name ?? (decodeURIComponent(new URL(url).pathname.slice(1)) || 'database') })
  } catch (error) {
    if (error instanceof WrongAddress) throw new WrongCall(`${options.database}: ${error.message}`)
    throw new WrongCall(`${options.database} holds no address, such as ${ADDRESSES}.`)
  }
  if (!opened) throw new WrongCall(`${options.database} is the address of something else. This command reads PostgreSQL and SQL Server: ${ADDRESSES}.`)
  return opened
}

/** `sales.*` and `sales.orders`. A star stands for any letters, and a pattern that fits nothing is a mistake. */
function choose(list: readonly TableListing[], patterns: readonly string[]): TableListing[] {
  const chosen = new Set<TableListing>()
  for (const pattern of patterns) {
    const fits = new RegExp(`^${pattern.split('*').map((part) => part.replace(/[\\^$.|?+()[\]{}]/g, '\\$&')).join('.*')}$`, 'su')
    const found = list.filter((one) => fits.test(placeOf(one)))
    if (found.length === 0) throw new WrongCall(`No table fits "${pattern}". Without --tables, this command lists them all.`)
    for (const one of found) chosen.add(one)
  }
  return list.filter((one) => chosen.has(one))
}

function showTables(list: readonly TableListing[], output: Output): void {
  if (list.length === 0) { output.out('This account sees no tables.'); return }
  const rows = (one: TableListing) => (one.rows.count === null ? '' : `, about ${count(one.rows.count, 'row')}`)
  for (const one of list) output.out(`${placeOf(one)}  ${one.kind === 'view' ? 'view, ' : ''}${count(one.columns, 'column')}${rows(one)}${one.readable ? '' : ', no right to read it'}`)
  output.out(`${count(list.length, 'table')}. Choose some with --tables, such as --tables '${list[0]!.schema}.*', and say where to write the map with --out.`)
}

async function openModel(path: string, area: string, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<{ model: DraftModel; name: string; price: ModelPrice | null }> {
  let file: unknown
  try {
    file = parseYaml(await readFile(path, 'utf8'))
  } catch (error) {
    throw new WrongCall(`${path} cannot be read${(error as { code?: string }).code ? ` (${(error as { code?: string }).code})` : ': it is not YAML'}.`)
  }
  const { models, network } = (typeof file === 'object' && file !== null ? file : {}) as { models?: unknown; network?: unknown }
  const read = readModelSettings(models)
  const net = networkSettings.safeParse(network ?? {})
  if (!read.ok) throw new WrongCall([`${path}:`, ...read.problems.map((problem) => `- ${problem.field}: ${problem.message}`)].join('\n'))
  if (!net.success) throw new WrongCall([`${path}:`, ...net.error.issues.map((issue) => `- network.${issue.path.join('.')}: ${issue.message}`)].join('\n'))
  const choice = read.settings.areas[area]?.main
  if (!choice) throw new WrongCall(`${path} names no model "main" for the area "${area}".`)
  const secrets = localSecrets(env)
  const network_ = await openNetwork({ settings: net.data, secret: (place) => secrets.read(place), readFile: (one) => readFile(one, 'utf8'), env })
  const client = createModelClient({ settings: () => read.settings, secrets, network: network_, reserveTested: async () => false, stops: { covering: async () => null }, tell: async () => {}, clock: systemClock })
  const prices = choice.prices ?? (await listedModel(read.settings.connections[choice.connection]!, choice.known_as ?? choice.model))?.prices
  return { model: draftModel(client, area, signal), name: choice.model, price: prices ? { input: prices.input, output: prices.output, currency: 'USD' } : null }
}

function readMap(path: string): BusinessMap {
  if (!existsSync(path)) return EMPTY_MAP
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
    mapFile.parse(value)
    return value as BusinessMap
  } catch {
    throw new WrongCall(`${path} is there and is no business map. It was not changed. Name another file with --out.`)
  }
}

interface Reading {
  path: string
  progress: DraftProgress
  save(): void
  write(): void
  remove(): void
}

/** What was read is written every few seconds and when something breaks. It can hold example values, so only its owner may read it. */
function openProgress(path: string, about: { database: string; exampleValues: boolean }, output: Output): Reading {
  let progress = emptyProgress()
  let begun = new Date().toISOString()
  if (existsSync(path)) {
    try {
      const file = JSON.parse(readFileSync(path, 'utf8')) as { at: string; about: typeof about; progress: DraftProgress }
      const age = Date.now() - Date.parse(file.at)
      if (file.progress.version === progress.version && JSON.stringify(file.about) === JSON.stringify(about) && age >= 0 && age < GOES_ON_FOR_MS) {
        progress = file.progress
        begun = file.at
        output.out(`Going on from what was read at ${file.at}.`)
      }
    } catch {
      // It was cut while it was written: everything is read again
    }
  }
  let written = Date.now()
  const write = () => { writeWhole(path, JSON.stringify({ at: begun, about, progress })); written = Date.now() }
  return { path, progress, write, save: () => { if (Date.now() - written >= WRITE_EVERY_MS) write() }, remove: () => rmSync(path, { force: true }) }
}

function writeWhole(path: string, text: string): void {
  const beside = `${path}.${process.pid}.tmp`
  try {
    writeFileSync(beside, text, { mode: 0o600 })
    chmodSync(beside, 0o600)
    renameSync(beside, path)
  } catch (error) {
    rmSync(beside, { force: true })
    throw new WrongCall(`${path} cannot be written (${(error as { code?: string }).code ?? 'unknown'}).`)
  }
}

const STEPS: Record<DraftStep, string> = { describe: 'Reading the tables', examples: 'Reading example values', keys: 'Looking for keys', matches: 'Comparing values', search: 'Looking for values in other tables', model: 'Asking the model' }
/** One line for each step, and one more every ten seconds. */
function steps(output: Output): (step: DraftStep, done: number, of: number) => void {
  let last: DraftStep | null = null
  let said = 0
  return (step, done, of) => {
    if (step === last && Date.now() - said < 10_000) return
    last = step
    said = Date.now()
    output.out(`${STEPS[step]}: ${number(done)} of ${number(of)}`)
  }
}

const number = (value: number): string => value.toLocaleString('en-US')
const count = (value: number, word: string): string => `${number(value)} ${word}${value === 1 ? '' : 's'}`
