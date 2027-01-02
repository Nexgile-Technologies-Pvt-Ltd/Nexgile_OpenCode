/**
 * Drafts the business map from a SQL database (ONT-2): objects, links and what only a person can answer, as a file that `mergeDrafts` can
 * meet again. Nothing is approved here, and the database is only read. docs/agents/business-map.md is the guide. With `--openapi`, the
 * drafts come from the description of a service (ONT-3, draft-map-openapi.ts), and with `--document` from written procedures (ONT-4,
 * draft-map-document.ts).
 *
 *     draft-map --database ORDERS_DATABASE_URL                                   which tables there are, and what a draft would cost
 *     draft-map --database ORDERS_DATABASE_URL --tables 'sales.*' --out map.json
 */
import { parseArgs } from 'node:util'
import { ADDRESSES as SQL_ADDRESSES, ConnectionLost, DATABASES as SQL_DATABASES, SqlFailed, draftFromDatabase, emptyProgress, estimateDraft, placeDrafts, placeOf, type DraftStep, type TableListing } from '@nexgile/agent-ontology/from-sql'
import { openDatabase } from '@nexgile/agent-runtime/connectors/sql'
import { idProblem } from '@nexgile/agent-spec/schema'
import { DraftModelFailed, WrongAddress, type OpenedDatabase } from '@nexgile/agent-runtime/sql-reader'
import { draftMapFromDocuments, DOCUMENT_USAGE } from './draft-map-document.ts'
import { count, number, openProgress, readMap, saySteps, sayReport, WrongCall, writeWhole } from './draft-map-file.ts'
import { BOTH_NEEDED, openModel, sayCost } from './draft-map-model.ts'
import { draftMapFromOpenApi, OPENAPI_USAGE } from './draft-map-openapi.ts'
import type { Output } from './main.ts'

export const DRAFT_MAP_USAGE = `Usage: draft-map --database <variable> [--tables <pattern>]... [--out <file>]
  --database <variable>  The environment variable with the address, such as postgres://name:password@host/database.
                         In the same way: sqlserver://, oracle:// with the service in place of the database, mysql://, mariadb://, mongodb://
  --tables <pattern>     sales.orders, or sales.* for all of a schema. Can stand several times. Without it, the tables are only listed
  --out <file>           The map, as JSON. When it is there, the drafts join it, and what a person wrote stays
  --name <name>          What the drafts call this database. Without it, the name in the address
  --ask <connection>     People may ask questions about these tables: also say what may be done with each column, and propose numbers.
                         <connection> is the name of the database in the connections.yaml of the package
  --example-values       Also read different values of columns that look like a list of choices. Off without it
  --models <file>        Ask a model for titles and meanings: a file with "models:" as in docs/agents/models.md
  --area <id>            The area in that file whose model "main" is asked
  --yes                  Start, although a model costs money
${OPENAPI_USAGE}
${DOCUMENT_USAGE}`

const BY = { kind: 'program', name: 'draft-map' } as const
/** The command line of a developer (`nexgile map draft`) has no driver for documents, so its texts do not name them. */
const DATABASES = SQL_DATABASES.replace(' or MariaDB', ', MariaDB or MongoDB')
const ADDRESSES = SQL_ADDRESSES.replace(' or mariadb://', ', mariadb:// or mongodb://')

export async function draftMap(args: string[], output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<number> {
  try {
    const has = (option: string) => args.some((arg) => arg.split('=')[0] === option)
    if (has('--openapi')) return await draftMapFromOpenApi(args, output)
    return has('--document') ? await draftMapFromDocuments(args, output, env, signal) : await run(args, output, env, signal)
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
    const forQuestions = options.ask !== undefined
    const estimate = estimateDraft(chosen, model?.price ?? null, model !== null, { questions: forQuestions })
    output.out(`${count(chosen.length, 'table')} with ${count(estimate.columns, 'column')} of "${reader.name}".`)
    if (estimate.tooManyForOnePackage) output.err('One package holds at most 1,000 objects. Choose fewer tables, or divide them between packages later.')
    if (model) {
      output.out(sayCost(model.name, estimate))
      if (!options.yes) { output.out('Nothing was sent. Add --yes to start.'); return 0 }
    }

    const before = readMap(options.out)
    const reading = openProgress(`${options.out}.reading`, { database: reader.name, exampleValues: options.exampleValues, ...(forQuestions && { questions: true }) }, emptyProgress(), output)
    let drafts
    try {
      drafts = await draftFromDatabase({
        reader,
        tables: chosen,
        exampleValues: options.exampleValues,
        questions: forQuestions,
        progress: reading.progress,
        save: reading.save,
        report: saySteps(STEPS, output),
        ...(model ? { model: model.model } : {}),
        ...(signal ? { signal } : {}),
      })
    } catch (error) {
      reading.write()
      output.err(`What was read so far is in ${reading.path}. The same command goes on from there.`)
      throw error
    }
    const placed = await placeDrafts(before, reader, drafts, BY, new Date().toISOString(), options.ask === undefined ? {} : { ask: options.ask })
    writeWhole(options.out, `${JSON.stringify(placed.map, null, 2)}\n`)
    reading.remove()

    const links = drafts.links
    const guessed = links.filter((link) => link.how !== 'key').length
    output.out(`Found: ${count(drafts.tables.length, 'object')} and ${count(links.length, 'link')}. The database declares ${links.length - guessed} of the links, and ${guessed} are guesses.`)
    for (const [what, report] of [['Objects', placed.objects], ['Links', placed.links], ...(forQuestions ? [['Numbers', placed.numbers] as const] : [])] as const) output.out(`${what}: ${sayReport(report)}`)
    const questions = placed.map.entries.flatMap((entry) => entry.open ?? []).filter((point) => point.kind === 'question')
    if (questions.length + placed.questions.length > 0) {
      output.out(`${count(questions.length + placed.questions.length, 'question')} for a person:`)
      for (const { text } of [...questions, ...placed.questions].slice(0, 20)) output.out(`- ${text}`)
    }
    const why = { technical: 'a program keeps it for itself', copy: 'a copy', throwaway: 'a name that says it is not kept', no_columns: 'no column that can be read', odd_name: 'a name that no file may hold', unreadable: 'no right to read it', no_right: 'no right to read it', too_slow: 'too slow', gone: 'gone', failed: 'the database refused' }
    if (drafts.leftOut.length > 0) output.out(`Left out: ${drafts.leftOut.map((one) => `${one.table} (${one.why === 'failed' && one.message ? one.message.replace(/\.$/, '') : why[one.why]})`).join(', ')}.`)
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
  /** The connection through which people will ask. */
  ask?: string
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
    values = parseArgs({ args, options: { database: { type: 'string' }, name: { type: 'string' }, ask: { type: 'string' }, tables: { type: 'string', multiple: true }, out: { type: 'string' }, 'example-values': { type: 'boolean' }, models: { type: 'string' }, area: { type: 'string' }, yes: { type: 'boolean' } } }).values
  } catch {
    // What parseArgs says repeats the argument, and somebody may have written an address there
    throw new WrongCall(DRAFT_MAP_USAGE)
  }
  const { database, name, ask, tables = [], out, models, area } = values
  if (database === undefined) throw new WrongCall(DRAFT_MAP_USAGE)
  if (args.some((arg) => arg.includes('://'))) throw new WrongCall('An address stays in the history of the shell, with its password. Put it into an environment variable, and write the name of the variable after --database.')
  if (tables.length > 0 && out === undefined) throw new WrongCall('Say where to write the map: --out <file>')
  if ((models === undefined) !== (area === undefined)) throw new WrongCall(BOTH_NEEDED)
  if (name !== undefined && (name.trim() === '' || name.length > 200 || /[\p{Cc}\p{Cf}]/u.test(name))) throw new WrongCall('Give the database a name of one line, at most 200 characters.')
  const problem = ask === undefined ? null : idProblem(ask)
  if (problem) throw new WrongCall(`--ask: ${problem}`)
  return { database, ...(name === undefined ? {} : { name }), ...(ask === undefined ? {} : { ask }), tables: tables.flatMap((one) => one.split(',')).map((one) => one.trim()).filter((one) => one !== ''), out: out ?? '', exampleValues: values['example-values'] === true, ...(models === undefined ? {} : { models, area: area! }), yes: values.yes === true }
}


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
  if (!opened) throw new WrongCall(`${options.database} is the address of something else. This command reads ${DATABASES}: ${ADDRESSES}.`)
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

const STEPS: Record<DraftStep, string> = { describe: 'Reading the tables', examples: 'Reading example values', days: 'Looking for days that are kept as digits', keys: 'Looking for keys', matches: 'Comparing values', search: 'Looking for values in other tables', model: 'Asking the model' }
