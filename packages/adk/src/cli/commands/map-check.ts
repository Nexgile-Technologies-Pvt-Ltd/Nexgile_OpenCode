import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { type AskSeveral, checkMap, databasesOf, sourcesOfThing, reportOn, RESULTS_FORMAT, resultsFile, sayReport, withResults, type AnsweredRecords, type Looks } from '@nexgile/agent-ontology/checks'
import { ConnectionLost, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { keyOf, reviewRank, type BusinessMap, type CheckResult, type MapEntry } from '@nexgile/agent-ontology/entry'
import { startOf } from '@nexgile/agent-spec/cut'
import { isZone } from '@nexgile/agent-spec/expr'
import { bytesOfDraft, type PackageFiles } from '@nexgile/agent-spec/files'
import { LARGEST_PAST_FILE, readPastFile, type PastFile } from '@nexgile/agent-spec/make-tests'
import { digestOf, pathOf, valueWith, writtenKeyOf } from '../../map/state.ts'
import type { Call, Command, Option, Result, Surroundings } from '../command.ts'
import type { OpenedDatabase } from '../../map/database.ts'
import { aboutAccount, databasesFrom, type NamedDatabase } from '../database.ts'
import { CommandError, EXIT, fileError, wrongUse } from '../exit.ts'
import { shown } from '../folder.ts'
import { entryIn, readMapFolder, today } from '../map-folder.ts'
import { readNamed } from '../named-file.ts'
import { processesIn } from '../process.ts'
import { compareText, count } from '../text.ts'
import { writeWhole } from '../whole-file.ts'
import { assertBeside } from './build.ts'

/**
 * Systems that reads and actions call. This package has no connectors, so only the program of the Runtime brings them: its command
 * `check-map` is this one with them.
 */
export interface SystemCalls {
  /** What a person types to start the command. */
  typed: string
  options: Record<string, Option>
  examples: Command['examples']
  /** What else `--help` says about them. */
  more: string
  /** Puts the rows of several databases together, for the numbers over things. Only the Runtime brings the process for it. */
  several?: AskSeveral
  /** Null: the command line names no system. */
  open(call: Call, around: Surroundings): OpenedSystems | null
}
export interface OpenedSystems {
  /** The connections that can be called, by the names in connections.yaml. */
  names: ReadonlySet<string>
  check(what: { map: BusinessMap; files: PackageFiles; only: (entry: MapEntry) => boolean; report: (done: number, all: number) => void }): Promise<{ looks: Looks; records: ReadonlyMap<string, readonly AnsweredRecords[]> }>
  close(): Promise<void>
}

const BY = { kind: 'program', name: 'nexgile-agents map check' } as const

/** A short work says nothing before its end. */
const TELL_MS = 5_000

type Outcome = CheckResult['outcome']
const SAYS: Record<Outcome, string> = { passed: 'passed', failed: 'failed', not_run: 'not known' }
const outcomeOf = (results: readonly CheckResult[]): Outcome => (['failed', 'not_run'] as const).find((one) => results.some(({ outcome }) => outcome === one)) ?? 'passed'

function casesIn(word: string, around: Surroundings): PastFile {
  const { bytes, name } = readNamed(word, around, 'a table of past cases, as CSV or JSON', LARGEST_PAST_FILE)
  const read = readPastFile(bytes)
  if (read.file === null) throw new CommandError(EXIT.problem, 'wrong_file', `${name}: ${read.message}`)
  return read.file
}

export const mapCheckWith = (calls?: SystemCalls): Command => ({
  name: 'map check',
  summary: 'Check the business map against real data, before a person reads it',
  words: '[folder]',
  options: {
    'from-sql': { value: '<variable>', many: true, says: 'For objects, links and numbers: the variable with the address of their database. For a thing, once for each source: crm=CRM_URL.' },
    name: { value: '<name>', says: 'What the entries call this database, as in "map draft". Without it, the name of the database.' },
    'time-zone': { value: '<zone>', many: true, says: 'For numbers: the clock of times that a database writes without a zone. Without it, UTC. For one of several: erp=Europe/Berlin.' },
    cases: { value: '<file>', says: 'For rules: settled cases of the past, as CSV or JSON. A column belongs to a field when it has its name.' },
    ...calls?.options,
    entry: { value: '<entry>', many: true, says: 'Only this one, such as link/customer-of-order, or the path of its file.' },
    report: { value: '<workflow>', many: true, says: 'Say whether the data of this process is ready for an agent, on one page. Without a workflow, name its objects: object/order.' },
    results: { value: '<file>', says: 'Write the results of this call for a project of Studio too. Then --without-examples holds, because this file is for others.' },
    'with-examples': { says: 'With --results: write the keys of a few rows all the same.' },
    'without-examples': { says: 'Write no key and no value of a row, only how many there are.' },
  },
  more: `Nothing in the database changes. What was found stands in .nexgile-map.json, with the keys of a few rows but no personal data. A draft for\nwhich every check has passed gets the state "tested", and still needs its approval. What cannot be checked stays a draft. The list has the\norder of a review: what can do the most harm comes first. Each check is explained in docs/agents/map-checks.md.${calls ? `\n${calls.more}` : ''}`,
  examples: [
    { line: `${calls?.typed ?? 'nexgile-agents map check'} shop --from-sql ORDERS_DATABASE_URL`, says: 'Is each key a key, and does each link find its other side?' },
    { line: `${calls?.typed ?? 'nexgile-agents map check'} shop --cases refunds-2026.csv`, says: 'What do the rules say to the cases of last year, and what did people decide?' },
    { line: `${calls?.typed ?? 'nexgile-agents map check'} shop --from-sql ORDERS_DATABASE_URL --report refund`, says: 'Is the data of the process "refund" ready for an agent?' },
    { line: `${calls?.typed ?? 'nexgile-agents map check'} shop --from-sql ORDERS_DATABASE_URL --results results.json`, says: 'Writes a file that somebody takes in on the page of the business map in Studio.' },
    ...(calls?.examples ?? []),
  ],
  exits: { 0: 'Nothing speaks against an entry. Some may be not known.', 1: 'A check has failed, or a file cannot be read.', 2: 'Wrong use, or a file, a folder, a variable or an entry that is not there.', 3: 'The database does not let this account in.', 4: 'The database cannot be reached.' },
  async run(call, around): Promise<Result> {
    const systems = calls?.open(call, around) ?? null
    try {
      return await checkWith(systems, call, around, calls)
    } finally {
      await systems?.close()
    }
  },
})

export const mapCheck = mapCheckWith()

/** `calls`: this program can call systems, also when nobody named one. */
async function checkWith(systems: OpenedSystems | null, { words, options, lists, switches }: Call, around: Surroundings, calls: SystemCalls | undefined): Promise<Result> {
  const { name, cases: file, results: forStudio } = options
  const [variables, zones] = [lists['from-sql'] ?? [], lists['time-zone'] ?? []]
  if (variables.length === 0 && file === undefined && !systems) throw wrongUse(`Say what to check with: --from-sql <variable> for objects, links and numbers, --cases <file> for rules, ${calls ? '--connection <name>=<file> for reads and actions, or several of them' : 'or both'}.`)
  if (name !== undefined && variables.length === 0) throw wrongUse('--name belongs to --from-sql.')
  if (zones.length > 0 && variables.length === 0) throw wrongUse('--time-zone belongs to --from-sql.')
  if (switches.has('with-examples') && forStudio === undefined) throw wrongUse('--with-examples belongs to --results. Without --results, the examples are always written.')
  if (switches.has('with-examples') && switches.has('without-examples')) throw wrongUse('--with-examples and --without-examples do not go together.')
  const examples = forStudio === undefined ? !switches.has('without-examples') : switches.has('with-examples')
  const databases = databasesFrom(variables, name, around)
  const cases = file === undefined ? undefined : casesIn(file, around)
  const at = new Date().toISOString()
  const read = await readMapFolder(words[0], around, at)
  if (!read.ok) return { exit: EXIT.problem, json: {}, findings: read.findings }
  if (forStudio !== undefined) refusePlace(forStudio, read.folder.folder, around)
  const { map } = read.folder.disk

  const processes = lists.report ? processesIn(lists.report, read.folder.files, map) : []
  const zoneOf = zonesIn(zones, databases.map((one) => one.name))
  const chosen = chooseIn(map, { wanted: lists.entry?.map(entryIn), databases: databases.map((one) => one.name), cases: cases !== undefined, systems: systems?.names ?? null })

  let told = Date.now()
  const report = (done: number, all: number) => {
    if (Date.now() - told < TELL_MS || done === all) return
    told = Date.now()
    around.tell?.(`${done} of ${count(all, 'entry', 'entries')} checked.`)
  }
  const only = (entry: MapEntry) => chosen.has(entry)
  // first the calls: their answers are the records of the objects that have no database
  const called = systems ? await systems.check({ map, files: read.folder.files, only, report }) : null
  const look = (opened: Parameters<typeof checkMap>[0]['databases']): Promise<Looks> =>
    checkMap({ map, databases: opened, today: today(), only, examples, report, ...(cases ? { cases } : {}), ...(called ? { records: called.records } : {}), ...(calls?.several ? { several: calls.several } : {}) })
  const withAll = async (waiting: readonly NamedDatabase[], open: ReadonlyMap<string, OpenedDatabase>): Promise<readonly [Looks, string[]]> => {
    const [first, ...rest] = waiting
    if (first) return first.use((opened) => withAll(rest, new Map([...open, [first.name, opened]])))
    const looks = await look(new Map([...open].map(([called, opened]) => [called, { ...opened, ...zoneOf(called) }])))
    const accounts = await Promise.all([...open].map(async ([called, opened]) => (await accountOf(opened, open.size > 1)).map((text) => (open.size > 1 ? `${called}: ${text}` : text))))
    return [looks, accounts.flat()]
  }
  const [others, rights] = await withAll(databases, new Map())
  const looks: Looks = new Map([...others, ...(called?.looks ?? [])])

  // that can take minutes. A file that somebody has changed meanwhile keeps what they wrote, and its entry gets no result
  const again = await readMapFolder(words[0], around, at)
  if (!again.ok) return { exit: EXIT.problem, json: {}, findings: again.findings, notes: ['A file was changed while the map was checked, and it cannot be read now. Nothing was written.'] }
  const { folder } = again
  const before = new Map(folder.disk.map.entries.map((entry) => [keyOf(entry), entry]))
  const next = await withResults(folder.disk.map, looks, BY, at)
  const [files, written] = [new Map<string, Uint8Array>(), { ...folder.disk.written }]
  for (const entry of next.entries) {
    if (entry.state === before.get(keyOf(entry))!.state) continue
    const path = pathOf(entry.kind, entry.content.id)
    // the file as its author wrote it, and only the state is another. A rule and its variants can both have another one
    const now = new Map([...folder.files, ...files])
    const bytes = bytesOfDraft(path, valueWith(now, next, entry)!, now.get(path))
    files.set(path, bytes)
    written[writtenKeyOf(entry.kind, entry.content.id)] = await digestOf(bytes)
  }
  const changed = await folder.write(files, { ...folder.disk, map: next, written })

  const checked = next.entries.filter((entry) => looks.has(keyOf(entry)) && entry !== before.get(keyOf(entry)))
  if (forStudio !== undefined) {
    const file = resultsFile(new Map(checked.map((entry) => [keyOf(entry), looks.get(keyOf(entry))!])), 'map-check', at)
    await writeWhole([{ path: resolve(around.cwd, forStudio), bytes: new TextEncoder().encode(`${JSON.stringify(file, null, 1)}\n`) }], 'replace', (path) => shown(path, around.cwd))
  }
  const found = checked.sort((a, b) => reviewRank(a) - reviewRank(b) || compareText(a.content.title, b.content.title)).map((entry) => {
    const { object, link, rule, number, thing } = looks.get(keyOf(entry))!
    const results = entry.checks!.results
    return { entry: keyOf(entry), title: entry.content.title, file: folder.show(pathOf(entry.kind, entry.content.id)), outcome: outcomeOf(results), state: entry.state, results, ...(object ? { object } : {}), ...(link ? { link } : {}), ...(rule ? { rule } : {}), ...(number ? { number } : {}), ...(thing ? { thing } : {}) }
  })
  const number = (outcome: Outcome) => found.filter((one) => one.outcome === outcome).length
  const [good, bad, open] = [number('passed'), number('failed'), number('not_run')]
  const reports = processes.map((process) => reportOn(process, next, looks, today()))
  return {
    exit: bad > 0 ? EXIT.problem : EXIT.ok,
    json: { written: changed.map(folder.show), ...(forStudio !== undefined && { results: shown(resolve(around.cwd, forStudio), around.cwd) }), passed: good, failed: bad, not_known: open, entries: found, ...(reports.length > 0 ? { reports } : {}) },
    // who asks for the page of a process wants to give it to somebody. What each check said is in the file
    lines: reports.length > 0 ? reports.flatMap((one, index) => [...(index > 0 ? [''] : []), ...sayReport(one)]) : found.flatMap(({ file: place, title, outcome, results }) => {
      const says = results.filter((one) => one.outcome !== 'passed' || one.note !== undefined)
      return says.length === 0 ? [] : [`${place} ${SAYS[outcome]} ${title}`, ...says.map((one) => `    ${one.name}${one.outcome === 'passed' ? '' : `, ${SAYS[one.outcome]}`}: ${one.note ?? 'nobody knows why.'}`)]
    }),
    notes: [
      `${count(found.length, 'entry', 'entries')} checked: ${good} passed, ${bad} failed, ${open} not known.`,
      ...(open > 0 ? ['What is not known is not tested. It stays a draft.'] : []),
      ...(checked.length < looks.size ? [`${count(looks.size - checked.length, 'entry was', 'entries were')} changed meanwhile. Check ${looks.size - checked.length === 1 ? 'it' : 'them'} again.`] : []),
      ...rights,
    ],
  }
}

/** What would cost somebody a file, or spoil the package, is said before the checks, which can take minutes. */
function refusePlace(word: string, folder: string, around: Surroundings): void {
  assertBeside(folder, resolve(around.cwd, word), around, 'this file')
  let there: string
  try {
    there = readFileSync(resolve(around.cwd, word), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
    throw fileError(err, word, 'read')
  }
  if (!there.slice(0, 100).includes(RESULTS_FORMAT)) throw new CommandError(EXIT.problem, 'not_ours', `${word} is there, and this command has not written it. Choose another place, or delete the file.`)
}

/** The entries that can be checked with what was given. Asking for one that cannot, or for nothing at all, is wrong use. */
function chooseIn(map: BusinessMap, { wanted, databases, cases, systems }: { wanted: string[] | undefined; databases: readonly string[]; cases: boolean; systems: ReadonlySet<string> | null }): ReadonlySet<MapEntry> {
  const known = new Set(map.entries.map(keyOf))
  for (const key of wanted ?? []) if (!known.has(key)) throw wrongUse(`There is no ${key} in the package.`)
  const inside = new Map<unknown, string[]>(map.entries.filter(({ kind }) => kind === 'object').map(({ content }) => [content.id, databasesOf(content)]))
  // a link and a number lie where their objects do, also one that a person wrote, and one that names a thing where that thing does
  const inSources = new Map<unknown, string[]>(map.entries.filter(({ kind }) => kind === 'thing').map(({ content }) => [content.id, sourcesOfThing(content)]))
  const placesOfSide = (side: unknown): string[] => { const { object, thing } = (side ?? {}) as { object?: string; thing?: string }; return inside.get(object) ?? inSources.get(thing) ?? [] }
  const placesOf = ({ kind, content }: MapEntry): string[] => (kind === 'thing' ? inSources.get(content.id)! : kind === 'link' ? [content.from, content.to].flatMap(placesOfSide) : kind === 'number' ? placesOfSide(content) : databasesOf(content))
  const isInDatabase = (entry: MapEntry) => ['object', 'link', 'number', 'thing'].includes(entry.kind) && placesOf(entry).some((place) => databases.includes(place))
  const isCalled = ({ kind, content }: MapEntry) => (kind === 'read' || kind === 'action') && systems !== null && systems.has(String(content.connection))
  const read = new Set(map.entries.flatMap((entry) => (entry.kind === 'read' && isCalled(entry) && typeof entry.content.object === 'string' ? [entry.content.object] : [])))
  const isAnswered = ({ kind, content }: MapEntry) => kind === 'object' && read.has(content.id) && databasesOf(content).length === 0

  const possible = map.entries.filter((entry) => (entry.kind === 'rule' ? cases : isInDatabase(entry) || isCalled(entry) || isAnswered(entry)))
  const empty = databases.find((database) => !map.entries.some((entry) => isInDatabase(entry) && placesOf(entry).includes(database)))
  if (empty !== undefined) {
    const names = [...new Set(map.entries.flatMap(placesOf))].sort(compareText)
    throw wrongUse(`No object and no link of this map is from "${empty}". ${names.length === 0 ? 'None names a database: "map draft --from-sql" makes them.' : `Say ${databases.length > 1 ? 'in front of the variable' : 'with --name'} which one it is: ${names.join(', ')}.`}`)
  }
  if (cases && !possible.some(({ kind }) => kind === 'rule')) throw wrongUse('--cases is for rules, and this map has none.')
  if (systems && !possible.some(isCalled)) throw wrongUse(`No read and no action of this map uses ${[...systems].map((name) => `"${name}"`).join(', ')}.`)
  const chosen = new Set(wanted ? possible.filter((entry) => wanted.includes(keyOf(entry))) : possible)
  const left = (wanted ?? []).filter((key) => ![...chosen].some((entry) => keyOf(entry) === key))
  if (left.length > 0) throw wrongUse(`${left.join(', ')} cannot be checked with this: a database is for objects, links, numbers and things, --cases is for rules, and reads and actions are checked ${systems ? 'with their connection' : 'in a Runtime'}.`)
  return chosen
}

/** `Europe/Berlin` for all of them, or `erp=Europe/Berlin` for one. */
function zonesIn(words: readonly string[], names: readonly string[]): (name: string) => { zone?: string } {
  const zones = new Map<string | null, string>()
  for (const word of words) {
    const [, name = null, zone = ''] = /^(?:([a-z0-9][a-z0-9-]*)=)?(.*)$/s.exec(word)!
    if (!isZone(zone)) throw wrongUse(`"${startOf(zone, 80)}" is no time zone. Write a name such as Europe/Berlin, or UTC.`)
    if (name !== null && !names.includes(name)) throw wrongUse(`--time-zone names "${name}", and no --from-sql has that name.`)
    if (zones.has(name)) throw wrongUse(name === null ? '--time-zone is there twice. For several databases write erp=Europe/Berlin.' : `--time-zone names "${name}" twice.`)
    zones.set(name, zone)
  }
  return (name) => { const zone = zones.get(name) ?? zones.get(null); return zone === undefined ? {} : { zone } }
}

/** What an account may do. One of several that is away has said so in its checks, and is no reason to write nothing. */
async function accountOf(database: OpenedDatabase, isOneOfSeveral: boolean): Promise<string[]> {
  try {
    return await aboutAccount(database)
  } catch (error) {
    // the others are looked at all the same, and somebody has to know why nobody looked at this one
    if (isOneOfSeveral && error instanceof ConnectionLost) return [error.message]
    if (isOneOfSeveral && error instanceof SqlFailed) return []
    throw error
  }
}
