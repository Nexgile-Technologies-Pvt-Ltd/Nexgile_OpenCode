import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { byRisk, contentText, keyOf, mergeDrafts, type EntryContent, type MapEntry, type MergeReport, type OpenPoint } from '@nexgile/agent-ontology/entry'
import { draftFromOpenApi, operationsIn, type LeftOut } from '@nexgile/agent-ontology/from-openapi'
import { ConnectionLost, draftFromDatabase, placeDrafts, placeOf, SqlFailed, WrongAddress } from '@nexgile/agent-ontology/from-sql'
import { dateProblem, idProblem, OwnerSchema, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { openDatabase } from '../../map/database.ts'
import { digestOf, draftBytes, pathOf, type MapOnDisk, type Said } from '../../map/state.ts'
import type { Call, Command, Result, Surroundings } from '../command.ts'
import { CommandError, EXIT, fileError, wrongUse } from '../exit.ts'
import { shown } from '../folder.ts'
import { readMapFolder } from '../map-folder.ts'
import { difference } from '../text.ts'

const BY = { kind: 'program', name: 'nexgile-agents map draft' } as const
/** So many lines of one kind are shown. `--json` has all of them. */
const SHOWN = 20
const MOST_WORDS = 80

const count = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`

/** What a source gave: a map with its drafts, or the list from which a person chooses. */
type Drafted = { list: Array<{ place: string; says: string }>; word: string } | { disk: MapOnDisk; reports: MergeReport[]; leftOut: LeftOut[]; questions: string[]; notes: string[] }
interface Source {
  /** What it is called in the sources of the entries. */
  name: string
  draft(disk: MapOnDisk, said: Said, choose: readonly string[], at: string): Promise<Drafted>
}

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

function fromOpenApi(file: string, { options }: Call, around: Surroundings): Source {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(file)) throw wrongUse('Nothing is loaded from the network here. Save the description as a file, and give its path.')
  const path = resolve(around.cwd, file)
  const name = nameOf(options.name ?? basename(file).replace(/\.(?:json|ya?ml)$/i, ''))
  return {
    name,
    async draft(disk, said, choose, readAt) {
      let text: string
      try {
        text = readFileSync(path, 'utf8')
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw wrongUse(`There is no file ${shown(path, around.cwd)}.`)
        throw fileError(err, shown(path, around.cwd), 'read')
      }
      const list = operationsIn(text)
      if (!list.ok) throw new CommandError(EXIT.problem, 'wrong_source', `${shown(path, around.cwd)}: ${list.message}`)
      if (choose.length === 0) return { word: 'operation', list: list.operations.map(({ place, title, becomes, deprecated }) => ({ place, says: `${deprecated ? 'goes away' : (becomes ?? 'not used')}, ${title}` })) }
      const { connection } = options
      if (connection === undefined) throw wrongUse('Say through which connection the service is called: --connection <name>, as in connections.yaml.')
      const problem = idProblem(connection)
      if (problem) throw wrongUse(`--connection: ${problem}`)
      const drafts = await draftFromOpenApi({ text, ref: name, connection, readAt, choose: chosen(list.operations, choose, ({ place }) => place).map(({ place }) => place), ...said })
      if (!drafts.ok) throw new CommandError(EXIT.problem, 'wrong_source', drafts.message)
      const { map, report } = await mergeDrafts(disk.map, drafts.finds, BY, readAt)
      return {
        disk: { ...disk, map }, reports: [report], leftOut: drafts.leftOut,
        questions: drafts.open.filter(({ entry }) => entry === null).map(({ text: says }) => says),
        notes: drafts.counts.actions > 0 ? ['Each action is drafted as final, with a yes for every call and once in a month, until you say something else.'] : [],
      }
    },
  }
}

const ADDRESSES = 'postgres://name:password@host/database or sqlserver://name:password@host/database'

function fromSql(variable: string, { options, switches }: Call, { env }: Surroundings): Source {
  // an address in the history of a shell is a password in the history of a shell. So what was given is not repeated here
  if (!/^[a-z_]\w*$/i.test(variable)) throw wrongUse('--from-sql takes the name of a variable, such as --from-sql ORDERS_DATABASE_URL. The address itself would stay in the history of the shell, with its password: put it into the variable.')
  const url = env[variable]?.trim()
  if (!url) throw wrongUse(`The variable ${variable} is empty or not set. It has the address of the database: ${ADDRESSES}.`)
  if (!URL.canParse(url)) throw wrongUse(`The variable ${variable} holds no address, such as ${ADDRESSES}.`)
  const name = nameOf(options.name ?? (databaseIn(url) || 'database'))
  return {
    name,
    async draft(disk, said, choose, at) {
      let opened
      try {
        opened = await openDatabase(url, name)
      } catch (err) {
        throw wrongUse(`${variable}: ${err instanceof WrongAddress ? err.message : 'this address cannot be read.'}`)
      }
      if (!opened) throw wrongUse(`${variable} is the address of something else. This command reads PostgreSQL and SQL Server: ${ADDRESSES}.`)
      const { reader, close } = opened
      try {
        const { name: account, tooMuch } = await reader.account()
        const rights = tooMuch.length === 0 ? [] : [`The account "${account}" may do more than read. Nothing was changed, but an account that can only read is safer: ${tooMuch.join(' ')}`]
        const list = await reader.list()
        if (choose.length === 0) return { word: 'table', list: list.map((one) => ({ place: placeOf(one), says: `${one.kind === 'view' ? 'view, ' : ''}${count(one.columns, 'column')}${one.rows.count === null ? '' : `, about ${count(one.rows.count, 'row')}`}${one.readable ? '' : ', no right to read it'}` })) }
        const drafts = await draftFromDatabase({ reader, tables: chosen(list, choose, placeOf), exampleValues: switches.has('example-values') })
        const placed = await placeDrafts(disk.map, reader, drafts, BY, at, said)
        const outside = [...new Set(drafts.outside.map(({ to }) => to))]
        return {
          disk: { ...disk, map: placed.map }, reports: [placed.objects, placed.links],
          leftOut: drafts.leftOut.map(({ table, why, message }) => ({ place: table, title: table, code: why, text: message ?? why.replaceAll('_', ' ') })) as unknown as LeftOut[],
          questions: [
            ...(said.owner === undefined ? ['Who is responsible for what the map says about this database? Give --owner role:… or --owner person:….'] : []),
            ...(said.valid === undefined ? ['From which day do these entries hold? Give --from-day, such as --from-day 2027-01-01.'] : []),
            ...placed.questions.map(({ text }) => text),
          ],
          notes: [...rights, ...(outside.length > 0 ? [`The database also links to tables that you did not choose: ${outside.slice(0, SHOWN).join(', ')}${outside.length > SHOWN ? ', …' : ''}.`] : [])],
        }
      } catch (err) {
        // what a database says can name the account, and never the password or the address
        if (err instanceof ConnectionLost) throw new CommandError(EXIT.notReachable, 'not_reachable', `${err.message} Nothing was written.`)
        if (err instanceof SqlFailed) throw new CommandError(/^28|^18456$/.test(err.code) ? EXIT.notAllowed : EXIT.problem, 'database', `The database says: ${err.message} (${err.code}). Nothing was written.`)
        throw err
      } finally {
        await close().catch(() => {})
      }
    },
  }
}

function databaseIn(url: string): string {
  const written = new URL(url).pathname.slice(1)
  try {
    return decodeURIComponent(written)
  } catch {
    return written
  }
}

function nameOf(text: string): string {
  if (text.trim() === '' || text.length > PACKAGE_LIMITS.title || /[\p{Cc}\p{Cf}]/u.test(text)) throw wrongUse(`--name is one line of at most ${PACKAGE_LIMITS.title} characters.`)
  return text
}

function saidIn({ options }: Call): Said {
  const { owner, 'from-day': day } = options
  if (owner !== undefined && !OwnerSchema.safeParse(owner).success) throw wrongUse('--owner is a role or a person, such as role:finance-head or person:mia@acme.test.')
  if (day !== undefined && dateProblem(day)) throw wrongUse(`--from-day: ${dateProblem(day)}`)
  return { ...(owner === undefined ? {} : { owner }), ...(day === undefined ? {} : { valid: { from: day, until: null } }) }
}

const tooMany = (what: string, most: number) => new CommandError(EXIT.problem, 'too_many', `The package would have ${what}, and ${most.toLocaleString('en-US')} are possible. Nothing was written. Choose fewer.`)

/** What the machine would write now in the place of what a person wrote. */
function proposalLines(entry: MapEntry): string[] {
  // when it was read, and the digest of what was read, tell a person nothing
  const says = ({ source: _, ...content }: EntryContent): object => JSON.parse(contentText(content as EntryContent)) as object
  return (entry.proposals ?? []).map(({ content }) => `${keyOf(entry)}: ${difference(says(entry.content), says(content), MOST_WORDS) || 'only the words in its source changed'}`)
}
const first = (title: string, all: readonly string[]): string[] => (all.length === 0 ? [] : [title, ...all.slice(0, SHOWN).map((line) => `- ${line}`), ...(all.length > SHOWN ? [`- and ${all.length - SHOWN} more, all of them with --json`] : [])])

export const mapDraft: Command = {
  name: 'map draft',
  summary: 'Draft objects, links, reads and actions from a service or a database',
  words: '[folder]',
  options: {
    'from-openapi': { value: '<file>', says: 'The description of a service: OpenAPI 3.0 or 3.1, as JSON or YAML.' },
    'from-sql': { value: '<variable>', says: 'The name of the variable with the address of a database: PostgreSQL or SQL Server.' },
    'from-document': { value: '<file>', says: 'A written procedure. This part is not there yet.' },
    choose: { value: '<pattern>', many: true, says: 'What to draft: "POST /refunds", "GET *", sales.orders, "sales.*". Without it, what there is is listed.' },
    connection: { value: '<name>', says: 'For a service: the connection through which it is called, as in connections.yaml.' },
    name: { value: '<name>', says: 'What the drafts call this source. Without it, the name of the file or of the database.' },
    owner: { value: '<owner>', says: 'Who is responsible for the drafts, such as role:finance-head. It is remembered for this source.' },
    'from-day': { value: '<day>', says: 'From which day they hold, such as 2027-01-01. It is remembered too.' },
    'example-values': { says: 'For a database: also read different values of columns that look like a list of choices.' },
    'keep-mine': { says: 'Turn down what the source says differently from you. It comes back only when the source changes.' },
  },
  more: 'Each draft is a file below ontology/ with the state "draft" and its open questions as comments on top. An agent uses no draft. Run\nagain, it changes only drafts that nobody has touched; what is found for the others is shown as a proposal. What it has to remember is\nin .nexgile-map.json: keep that file in Git.',
  examples: [
    { line: "nexgile-agents map draft --from-openapi ledgerly.json --choose '*' --connection ledgerly --owner role:finance-head", says: 'Drafts everything that the service can do.' },
    { line: "nexgile-agents map draft --from-sql ORDERS_DATABASE_URL --choose 'sales.*'", says: 'Drafts the tables of one schema, and the links between them.' },
  ],
  exits: { 0: 'The drafts are written, or nothing was new, or the list is printed.', 1: 'The source or a file of the package has a problem. Nothing was written.', 2: 'Wrong use, or a file, a folder or a variable that is not there.', 3: 'The database does not let this account in.', 4: 'The database cannot be reached.' },
  async run(call, around): Promise<Result> {
    const { options, lists, switches, words } = call
    if (options['from-document'] !== undefined) throw new CommandError(EXIT.problem, 'not_there_yet', 'Drafts from a document are not there yet: they come with issue #1390.')
    const given = (['from-openapi', 'from-sql'] as const).filter((name) => options[name] !== undefined)
    if (given.length !== 1) throw wrongUse('Give one source: --from-openapi <file> or --from-sql <variable>.')
    const mine = saidIn(call)
    const source = given[0] === 'from-openapi' ? fromOpenApi(options['from-openapi']!, call, around) : fromSql(options['from-sql']!, call, around)
    const at = new Date().toISOString()
    const read = await readMapFolder(words[0], around, at)
    if (!read.ok) return { exit: EXIT.problem, json: {}, findings: read.findings }
    const { folder } = read
    const said = { ...folder.disk.said[source.name], ...mine }

    const drafted = await source.draft(folder.disk, said, lists.choose ?? [], at)
    if ('list' in drafted) {
      const { list, word } = drafted
      return { exit: EXIT.ok, json: { list }, lines: list.map(({ place, says }) => `${place}  ${says}`), notes: [`${count(list.length, word)}. Nothing was written. Choose some with --choose${list[0] ? `, such as --choose '${list[0].place}', or --choose '*' for all` : ''}.`] }
    }

    const { reports, leftOut, questions, notes } = drafted
    const sum = (field: 'added' | 'updated' | 'proposed' | 'unchanged' | 'stayRemoved') => reports.flatMap((report) => report[field])
    const [added, updated, unchanged, stayRemoved] = [sum('added'), sum('updated'), sum('unchanged'), sum('stayRemoved')]
    const entries = switches.has('keep-mine') ? drafted.disk.map.entries.map(({ proposals: _, ...entry }): MapEntry => entry) : drafted.disk.map.entries
    for (const kind of ['object', 'link', 'read', 'action'] as const) {
      const all = entries.filter((entry) => entry.kind === kind).length
      if (all > PACKAGE_LIMITS.entries) throw tooMany(`${all.toLocaleString('en-US')} entries of the kind "${kind}"`, PACKAGE_LIMITS.entries)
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
      json: { written: changed, added, updated, unchanged, proposed: waiting.map((entry) => ({ entry: keyOf(entry), proposals: entry.proposals })), stay_removed: stayRemoved, open, questions, left_out: leftOut },
      lines: changed.map(folder.show),
      notes: [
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
