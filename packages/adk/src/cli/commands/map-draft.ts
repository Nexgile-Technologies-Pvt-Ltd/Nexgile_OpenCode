import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { FILE_KINDS, type EntryKind } from '@nexgile/agent-ontology'
import { byRisk, contentText, keyOf, mergeDrafts, withKnown, type EntryContent, type MapEntry, type MergeReport, type OpenPoint } from '@nexgile/agent-ontology/entry'
import { draftFromOpenApi, nameOfFile, operationsIn, sayTaken, textOfFile, type LeftOut } from '@nexgile/agent-ontology/from-openapi'
import { draftFromDatabase, placeDrafts, placeOf, TooManyObjects, type DraftStep } from '@nexgile/agent-ontology/from-sql'
import { dateProblem, idProblem, OwnerSchema, PACKAGE_LIMITS, TimeZoneSchema } from '@nexgile/agent-spec/schema'
import { digestOf, draftBytes, pathOf, type MapOnDisk, type Said } from '../../map/state.ts'
import type { Call, Command, Result, Surroundings } from '../command.ts'
import { aboutAccount, databaseFrom } from '../database.ts'
import { CommandError, EXIT, fileError, wrongUse } from '../exit.ts'
import { shown } from '../folder.ts'
import { readMapFolder } from '../map-folder.ts'
import { BY, FROM_WHEN, nameOf, saySteps, SHOWN, WHO_OWNS, type Listed, type Source } from '../map-source.ts'
import { MODEL_OPTIONS } from '../model.ts'
import { fromDocuments } from '../documents.ts'
import { count, difference } from '../text.ts'

const MOST_WORDS = 80
const STEPS: Record<DraftStep, string> = { describe: 'Reading the tables', examples: 'Reading example values', days: 'Looking for days that are kept as digits', keys: 'Looking for keys', matches: 'Comparing values', search: 'Looking for values in other tables', model: 'Asking the model' }

/** `sales.*`, `GET *`: a star stands for any letters. A pattern that fits nothing is a mistake. */
function chosen<T>(list: readonly T[], patterns: readonly string[], placeIn: (item: T) => string): T[] {
  const found = new Set<T>()
  for (const pattern of patterns) {
    const fits = new RegExp(`^${pattern.trim().split('*').map((part) => part.replaceAll(/[\\^$.|?+()[\]{}]/g, '\\$&')).join('.*')}$`, 'su')
    const some = list.filter((item) => fits.test(placeIn(item)))
    if (some.length === 0) throw wrongUse(`Nothing fits --choose "${pattern}". Without --choose, this command lists what there is.`)
    for (const item of some) found.add(item)
  }
  return list.filter((item) => found.has(item))
}

function fromOpenApi(file: string, { options, switches }: Call, around: Surroundings): Source {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(file)) throw wrongUse('Nothing is loaded from the network here. Save the description as a file, and give its path.')
  const path = resolve(around.cwd, file)
  const name = nameOf(options.name ?? nameOfFile(file))
  return {
    name,
    async draft({ disk }, said, choose, readAt) {
      let bytes: Buffer
      try {
        bytes = readFileSync(path)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw wrongUse(`There is no file ${shown(path, around.cwd)}.`)
        throw fileError(err, shown(path, around.cwd), 'read')
      }
      const text = textOfFile(bytes)
      if (text === null) throw new CommandError(EXIT.problem, 'wrong_source', `${shown(path, around.cwd)}: This is no text. Give the file that describes the service, as JSON or YAML.`)
      const files = switches.has('files')
      const list = operationsIn(text, { files })
      if (!list.ok) throw new CommandError(EXIT.problem, 'wrong_source', `${shown(path, around.cwd)}: ${list.message}`)
      if (choose.length === 0) return listed('operation', list.operations.map(({ place, title, becomes, deprecated }) => ({ place, says: `${deprecated ? 'goes away' : (becomes ?? 'not used')}, ${title}` })))
      const { connection } = options
      if (connection === undefined) throw wrongUse('Say through which connection the service is called: --connection <name>, as in connections.yaml.')
      const problem = idProblem(connection)
      if (problem) throw wrongUse(`--connection: ${problem}`)
      const drafts = await draftFromOpenApi({ text, ref: name, connection, readAt, choose: chosen(list.operations, choose, ({ place }) => place).map(({ place }) => place), files, ...said })
      if (!drafts.ok) throw new CommandError(EXIT.problem, 'wrong_source', drafts.message)
      const { map, report } = await mergeDrafts(disk.map, drafts.finds, BY, readAt)
      return {
        disk: { ...disk, map }, reports: [report], leftOut: drafts.leftOut,
        questions: drafts.open.filter(({ entry }) => entry === null).map(({ text: says }) => says),
        notes: [
          ...(drafts.taken.length > 0 ? [sayTaken(drafts.taken)] : []),
          ...(drafts.counts.actions > 0 ? ['Each action is drafted as final, with a yes for every call and once in a month, until you say something else.'] : []),
        ],
      }
    },
  }
}

const listed = (word: string, list: Listed['list']): Listed => ({ list, next: `${count(list.length, word)}. Nothing was written. Choose some with --choose${list[0] ? `, such as --choose '${list[0].place}', or --choose '*' for all` : ''}.` })

function fromSql(variable: string, { options, switches }: Call, around: Surroundings): Source {
  const { name, use } = databaseFrom(variable, options.name, around)
  return {
    name,
    draft: ({ disk }, said, choose, at) => use(async (database) => {
      const { reader } = database
      const rights = await aboutAccount(database)
      const list = await reader.list()
      if (choose.length === 0) return listed('table', list.map((one) => ({ place: placeOf(one), says: `${one.kind === 'view' ? 'view, ' : ''}${count(one.columns, 'column')}${one.rows.count === null ? '' : `, about ${count(one.rows.count, 'row')}`}${one.readable ? '' : ', no right to read it'}` })))
      const drafts = await draftFromDatabase({ reader, tables: chosen(list, choose, placeOf), exampleValues: switches.has('example-values'), most: PACKAGE_LIMITS.entries, report: saySteps(STEPS, around, { everyMs: 5_000 }) })
        .catch((error: unknown) => { throw error instanceof TooManyObjects ? tooManyOf('object', error.objects) : error })
      const placed = await placeDrafts(disk.map, reader, drafts, BY, at, said)
      const asked = said.ask === undefined ? [] : drafts.tables
      const outside = [...new Set(drafts.outside.map(({ to }) => to))]
      return {
        disk: { ...disk, map: placed.map }, reports: [placed.objects, placed.links, placed.numbers],
        leftOut: drafts.leftOut.map(({ table, why, message }) => ({ place: table, title: table, code: why, text: message ?? why.replaceAll('_', ' ') })),
        questions: [
          ...(said.owner === undefined ? [WHO_OWNS('this database')] : []),
          ...(said.valid === undefined ? [FROM_WHEN] : []),
          ...placed.questions.map(({ text }) => text),
        ],
        notes: [...rights, ...(asked.length > 0 ? [`People may ask questions about ${asked.length === 1 ? 'this table' : `these ${asked.length} tables`} over the connection "${said.ask}", as soon as somebody says which rows each role sees, and approves it. Look at what agents may do with each column.`] : []), ...(outside.length > 0 ? [`The database also links to tables that you did not choose: ${outside.slice(0, SHOWN).join(', ')}${outside.length > SHOWN ? ', …' : ''}.`] : [])],
      }
    }),
  }
}

function saidIn({ options }: Call): Said {
  const { owner, 'from-day': day, 'from-sql': database, connection, 'day-zone': clock } = options
  if (owner !== undefined && !OwnerSchema.safeParse(owner).success) throw wrongUse('--owner is a role or a person, such as role:finance-head or person:mia@acme.test.')
  if (day !== undefined && dateProblem(day)) throw wrongUse(`--from-day: ${dateProblem(day)}`)
  if (clock !== undefined && (database === undefined || connection === undefined)) throw wrongUse('--day-zone is for the tables of a database that people may ask questions about. Give --from-sql and --connection with it.')
  if (clock !== undefined && !TimeZoneSchema.safeParse(clock).success) throw wrongUse('--day-zone is a time zone by its place, such as Europe/Berlin.')
  const ask = database === undefined ? undefined : connection
  const problem = ask === undefined ? null : idProblem(ask)
  if (problem) throw wrongUse(`--connection: ${problem}`)
  return { ...(owner === undefined ? {} : { owner }), ...(day === undefined ? {} : { valid: { from: day, until: null } }), ...(ask === undefined ? {} : { ask }), ...(clock === undefined ? {} : { time_zone: clock }) }
}

const tooMany = (what: string, most: number) => new CommandError(EXIT.problem, 'too_many', `The package would have ${what}, and ${most.toLocaleString('en-US')} are possible. Nothing was written. Choose fewer.`)
const tooManyOf = (kind: EntryKind, all: number) => tooMany(`${all.toLocaleString('en-US')} entries of the kind "${kind}"`, PACKAGE_LIMITS.entries)

/** What the machine would write now in the place of what a person wrote. */
function proposalLines(entry: MapEntry): string[] {
  // when it was read, and the digest of what was read, tell a person nothing
  const says = ({ source: _, ...content }: EntryContent): object => JSON.parse(contentText(content as EntryContent)) as object
  return (entry.proposals ?? []).map(({ content }) => `${keyOf(entry)}: ${difference(says(entry.content), says(withKnown(content, entry.content)), MOST_WORDS) || 'only the words in its source changed'}`)
}
const first = (title: string, all: readonly string[]): string[] => (all.length === 0 ? [] : [title, ...all.slice(0, SHOWN).map((line) => `- ${line}`), ...(all.length > SHOWN ? [`- and ${all.length - SHOWN} more, all of them with --json`] : [])])

export const mapDraft: Command = {
  name: 'map draft',
  summary: 'Draft the business map from a service, a database or written procedures',
  words: '[folder]',
  options: {
    'from-openapi': { value: '<file>', says: 'What a service can do: OpenAPI 2.0, 3.0 or 3.1 as JSON or YAML, WSDL 1.1 of a SOAP service, a Postman collection, or cURL commands.' },
    'from-sql': { value: '<variable>', says: 'The name of the variable with the address of a database: PostgreSQL, SQL Server, Oracle, MySQL or MariaDB.' },
    'from-document': { value: '<file>', many: true, says: 'The text of a written procedure, .txt or .md. A model reads it. Several together are compared with each other.' },
    choose: { value: '<pattern>', many: true, says: 'What to draft: "POST /refunds", "GET *", sales.orders, "sales.*". Without it, what there is is listed.' },
    connection: { value: '<name>', says: 'As in connections.yaml. A service is called through it. A database: people may ask questions about its tables.' },
    name: { value: '<name>', says: 'What the drafts call this source. Without it, the name of the file or of the database.' },
    owner: { value: '<owner>', says: 'Who is responsible for the drafts, such as role:finance-head. It is remembered for this source.' },
    'from-day': { value: '<day>', says: 'From which day they hold, such as 2027-01-01. It is remembered too.' },
    'day-zone': { value: '<zone>', says: 'For a database with --connection: by which clock a day begins, such as Europe/Berlin. UTC without it. It is remembered too.' },
    files: { says: 'For a service: also draft calls that take or give files. Without it they are left out, each with its reason.' },
    'example-values': { says: 'For a database: also read different values of columns that look like a list of choices.' },
    ...MODEL_OPTIONS,
    'keep-mine': { says: 'Turn down what the source says differently from you. It comes back only when the source changes.' },
  },
  more: 'Each draft is a file below ontology/ with the state "draft" and its open questions as comments on top. An agent uses no draft. Run\nagain, it changes only drafts that nobody has touched; what is found for the others is shown as a proposal. What it has to remember is\nin .nexgile-map.json: keep that file in Git.',
  examples: [
    { line: "nexgile-agents map draft --from-openapi ledgerly.json --choose '*' --connection ledgerly --owner role:finance-head", says: 'Drafts everything that the service can do.' },
    { line: "nexgile-agents map draft --from-sql ORDERS_DATABASE_URL --choose 'sales.*'", says: 'Drafts the tables of one schema, and the links between them.' },
    { line: "nexgile-agents map draft --from-sql ORDERS_DATABASE_URL --choose 'sales.*' --connection warehouse", says: 'The same, for tables that people may ask questions about: also what may be done with each column.' },
    { line: 'nexgile-agents map draft --from-document refunds.txt --model claude-haiku-5-5 --model-service https://api.anthropic.com/v1 --model-key ANTHROPIC_API_KEY', says: 'Says how much a model would read, asks you, and drafts the rules of a procedure.' },
  ],
  exits: { 0: 'The drafts are written, or nothing was new, or the list is printed.', 1: 'The source or a file of the package has a problem. Nothing was written.', 2: 'Wrong use, or a file, a folder or a variable that is not there.', 3: 'The database does not let this account in, or the service of the model does not know the key.', 4: 'The database or the model cannot be reached, or cannot answer now.' },
  async run(call, around): Promise<Result> {
    const { options, lists, switches, words } = call
    const { 'from-openapi': service, 'from-sql': variable } = options
    const documents = lists['from-document']
    if ([service, variable, documents].filter((given) => given !== undefined).length !== 1) throw wrongUse('Give one source: --from-openapi <file>, --from-sql <variable> or --from-document <file>.')
    if (documents === undefined && Object.keys(MODEL_OPTIONS).some((name) => options[name] !== undefined)) throw wrongUse('--model is for documents. A service and a database are read without a model.')
    const mine = saidIn(call)
    const source = service !== undefined ? fromOpenApi(service, call, around) : variable !== undefined ? fromSql(variable, call, around) : fromDocuments(documents!, call, around)
    const at = new Date().toISOString()
    const read = await readMapFolder(words[0], around, at)
    if (!read.ok) return { exit: EXIT.problem, json: {}, findings: read.findings }
    const { folder } = read
    const said = { ...folder.disk.said[source.name], ...mine }

    const drafted = await source.draft(folder, said, lists.choose ?? [], at)
    if ('list' in drafted) {
      const { list, next } = drafted
      return { exit: EXIT.ok, json: { list }, lines: list.map(({ place, says }) => `${place}  ${says}`), notes: [next] }
    }

    const { reports, leftOut, questions, notes, found = [], json: more = {} } = drafted
    const sum = (field: 'added' | 'updated' | 'proposed' | 'unchanged' | 'stayRemoved') => reports.flatMap((report) => report[field])
    const [added, updated, unchanged, stayRemoved] = [sum('added'), sum('updated'), sum('unchanged'), sum('stayRemoved')]
    const entries = switches.has('keep-mine') ? drafted.disk.map.entries.map(({ proposals: _, ...entry }): MapEntry => entry) : drafted.disk.map.entries
    for (const kind of FILE_KINDS) {
      const all = entries.filter((entry) => entry.kind === kind).length
      if (all > PACKAGE_LIMITS.entries) throw tooManyOf(kind, all)
    }
    const all = new Set([...folder.files.keys(), ...entries.map(({ kind, content }) => pathOf(kind, content.id))]).size
    if (all > PACKAGE_LIMITS.files) throw tooMany(`${all.toLocaleString('en-US')} files`, PACKAGE_LIMITS.files)

    const files = new Map<string, Uint8Array>()
    const written = { ...drafted.disk.written }
    const machine = new Set([...added, ...updated, ...unchanged])
    for (const entry of entries) {
      const key = keyOf(entry)
      // also an unchanged one: what is open about it may be said in other words now
      if (!machine.has(key) || entry.writtenBy.kind !== 'program' || entry.state !== 'draft') continue
      const bytes = draftBytes(entry)
      files.set(pathOf(entry.kind, entry.content.id), bytes)
      written[key] = await digestOf(bytes)
    }
    const disk = { ...drafted.disk, map: { ...drafted.disk.map, entries }, written, said: Object.keys(said).length > 0 ? { ...folder.disk.said, [source.name]: said } : folder.disk.said }
    const changed = await folder.write(files, disk)

    const open: Array<OpenPoint & { entry: string }> = entries.filter((entry) => machine.has(keyOf(entry))).flatMap((entry) => (entry.open ?? []).map((point) => ({ ...point, entry: keyOf(entry) }))).sort(byRisk)
    const waiting = entries.filter(({ proposals }) => proposals?.length)
    return {
      exit: EXIT.ok,
      json: { written: changed, added, updated, unchanged, proposed: waiting.map((entry) => ({ entry: keyOf(entry), proposals: entry.proposals })), stay_removed: stayRemoved, open, questions, left_out: leftOut, ...more },
      lines: changed.map(folder.show),
      notes: [
        ...found,
        `${count(added.length, 'new draft')}, ${updated.length} changed, ${unchanged.length} as before${stayRemoved.length > 0 ? `, ${stayRemoved.length} that you took out before` : ''}.`,
        ...notes,
        ...first('Left out:', leftOut.map(({ place, text }) => `${place}: ${text}`)),
        ...first('You wrote something else than the source says now. Change your file, or turn it down with --keep-mine:', waiting.flatMap(proposalLines)),
        ...questions,
        ...(open.length > 0 ? [`${count(open.length, 'open point')}, ${open.filter(({ risk }) => risk === 'high').length} with a high risk. Each is a comment on top of its file.`] : []),
      ],
    }
  },
}
