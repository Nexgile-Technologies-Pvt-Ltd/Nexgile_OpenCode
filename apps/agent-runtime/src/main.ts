/**
 * The agent Runtime as a program. What it does is in `packages/agent-runtime`; this folder reads the settings, connects the parts,
 * and opens the port.
 *
 *     bun run src/main.ts run        starts the Runtime, until it is told to stop (SIGTERM, Ctrl+C)
 *     bun run src/main.ts check      reads the settings and says everything that is wrong with them
 *     bun run src/main.ts migrate    brings the tables of the database up to date, with the login of its owner
 *                                    with --indexes, it builds the indexes for the search by meaning that take long, while the programs work (indexes-part.ts)
 *     bun run src/main.ts record     checks and exports the record, finds the cases of a person, and deletes the personal data of a case (record-command.ts)
 *     bun run src/main.ts stops      stops runs, agents or everything, and lets them go on, also when the sign-in service or the Runtime is down (stops-command.ts)
 *     bun run src/main.ts keys       says what still needs each key of `encryptionKeys`, and encrypts everything anew with the first one (keys-command.ts)
 *     bun run src/main.ts settings   says what administrators changed in the Console, and writes the settings file with these changes in it (settings-command.ts)
 *     bun run src/main.ts recovery   after the database came back from a backup: what waits, and the areas that are opened again (recovery-command.ts)
 *     bun run src/main.ts areas      which areas there are, what a closed one still holds, and its end with everything in it (areas-command.ts)
 *     bun run src/main.ts people     takes the list of a company whose people all get another email address (people-command.ts)
 *     bun run src/main.ts report     how this installation is, without a name or a secret in it, for whoever helps when something is wrong (report-command.ts)
 *     bun run src/main.ts studio     connects this Runtime with Nexgile Studio, says how that is, and ends it (studio-command.ts)
 *     bun run src/main.ts rules      the rules of the whole organisation: which version holds, and one from a signed file (rules-command.ts)
 *     bun run src/main.ts test       runs the tests of a package, with settings and a database for nothing else (test-command.ts). "nexgile-agents test" starts it
 *     bun run src/main.ts improve    writes and tries a change of an agent beside a Runtime with real work, which starts it (improve-command.ts)
 *     bun run src/main.ts draft-map  drafts the business map from a SQL database, the OpenAPI file of a service or written procedures (draft-map.ts). It needs no settings and no Runtime
 *     bun run src/main.ts try-read   checks a connection to a database, an HTTP service or an MCP server, and tries a read of a package with it (try-read.ts). It needs no settings either
 *     bun run src/main.ts check-map  checks the business map of a package in a folder against its databases, its systems and past cases (check-map.ts). It needs no settings either
 *     bun run src/main.ts boxes      the service that makes sealed boxes for code, a program of its own with settings of its own, and a try of it (boxes-command.ts)
 *     bun run src/main.ts office     the service that opens files of old Office programs, a program of its own with settings of its own, and a try of it (office-command.ts)
 *     bun run src/main.ts try-models asks every model of the settings one short question (try-models.ts)
 *     bun run src/main.ts version    prints the version
 *
 * The others take `--settings <file>`, or the file that NEXGILE_AGENTS_SETTINGS names, or /etc/nexgile-agents/runtime.yaml. It ends with 2 when a
 * setting is wrong, and with 1 when something else is. docs/agents/runtime.md is the guide.
 */
import { tidiesInTime } from '@nexgile/agent-runtime/own-process'
import { openingError, StoreError } from '@nexgile/agent-runtime/store'
import { AREAS_USAGE, areasCommand, readAreasCommand } from './areas-command.ts'
import { BOXES_USAGE, boxesCommand, readBoxesCommand } from './boxes-command.ts'
import { whyAway } from './database-away.ts'
import { draftMap } from './draft-map.ts'
import { IMPROVE_USAGE, improveCommand, readImproveCommand } from './improve-command.ts'
import { buildIndexes } from './indexes-part.ts'
import { KEYS_USAGE, keysCommand, readKeysCommand } from './keys-command.ts'
import { migrateDatabase, startProgram, type Program } from './program.ts'
import { OFFICE_USAGE, officeCommand, readOfficeCommand } from './office-command.ts'
import { PEOPLE_USAGE, peopleCommand, readPeopleCommand } from './people-command.ts'
import { readRecordCommand, RECORD_USAGE, recordCommand } from './record-command.ts'
import { readRecoveryCommand, RECOVERY_USAGE, recoveryCommand } from './recovery-command.ts'
import type { Environment } from './models-part.ts'
import { readReportCommand, REPORT_USAGE, reportCommand } from './report-command.ts'
import { readRulesCommand, RULES_USAGE, rulesCommand } from './rules-command.ts'
import { DEFAULT_SETTINGS, readSettings, sayProblem, type Settings, SettingsError, settingsText } from './settings.ts'
import { readSettingsCommand, SETTINGS_USAGE, settingsCommand } from './settings-command.ts'
import { doubtsIn } from './settings-doubts.ts'
import { readStopsCommand, STOPS_USAGE, stopsCommand } from './stops-command.ts'
import { readStudioCommand, STUDIO_USAGE, studioCommand } from './studio-command.ts'
import { readSimulateCommand, SIMULATE_USAGE, simulateCommand } from './simulate-command.ts'
import { onTerminal } from './terminal.ts'
import { readTestCommand, TEST_USAGE, testCommand } from './test-command.ts'
import { tryModels } from './try-models.ts'
import { tryRead } from './try-read.ts'
import { VERSION } from './version.ts'

export interface Output {
  out(text: string): void
  err(text: string): void
}

const COMMANDS = 'run, check, migrate, record, stops, keys, settings, recovery, areas, people, rules, studio, report, test, simulate, improve, boxes, office, draft-map, check-map, try-read, try-models, version'

/** In development nobody waits for the end of long work: an open run goes on at the next start. */
const DEVELOPMENT_STOP_MS = 5_000
/** A proxy that sends a request on a connection within this time hears that the program ends, and goes to another one for the next. */
const GOODBYE_MS = 1_000

/** Aborted when the program is told to stop. A second time ends it at once. */
function untilStopped(endsWithInput = false): AbortSignal {
  const told = new AbortController()
  // nobody holds the other end of a file such as /dev/null, which ends at once. It is a stream without `unref`
  if (endsWithInput && 'unref' in process.stdin) {
    for (const event of ['end', 'close', 'error']) process.stdin.once(event, () => told.abort())
    process.stdin.resume()
    // else a program that could not start would stay until then
    process.stdin.unref()
  }
  const signals = process as unknown as { on(event: 'SIGTERM' | 'SIGINT', listener: () => void): void }
  for (const name of ['SIGTERM', 'SIGINT'] as const) signals.on(name, () => (told.signal.aborted ? process.exit(1) : told.abort()))
  return told.signal
}

/** The first line of the standard input, from the program that has started this one. What comes after it is only its end. */
function lineOfInput(stopped: AbortSignal): Promise<string> {
  const { stdin } = process
  return new Promise((resolve, reject) => {
    const pieces: Buffer[] = []
    const over = (then: () => void): void => {
      stdin.off('data', take)
      stopped.removeEventListener('abort', end)
      stdin.unref()
      then()
    }
    const end = (): void => over(() => reject(new Error('The standard input ended before its first line.')))
    const take = (piece: Buffer): void => {
      const at = piece.indexOf(10)
      pieces.push(at < 0 ? piece : piece.subarray(0, at))
      if (at >= 0) over(() => resolve(Buffer.concat(pieces).toString('utf8')))
    }
    // the program would end before the line is there
    stdin.ref()
    stdin.on('data', take)
    if (stopped.aborted) end()
    else stopped.addEventListener('abort', end, { once: true })
  })
}

interface OwnCommand {
  settings?: string
  run(settings: Settings, output: Output, env: Environment): Promise<number>
}

const withArguments = <C extends { settings?: string }>(usage: string, read: (args: string[]) => C | null, run: (command: C, settings: Settings, output: Output, env: Environment) => Promise<number>) =>
  (args: string[]): { usage: string; own: OwnCommand | null } => {
    const command = read(args)
    return { usage, own: command && { ...(command.settings !== undefined && { settings: command.settings }), run: (settings, output, env) => run(command, settings, output, env) } }
  }

/** The commands that take more than `--settings`. */
const OWN_ARGUMENTS: Record<string, ReturnType<typeof withArguments>> = {
  record: withArguments(RECORD_USAGE, readRecordCommand, recordCommand),
  stops: withArguments(STOPS_USAGE, readStopsCommand, stopsCommand),
  keys: withArguments(KEYS_USAGE, readKeysCommand, keysCommand),
  settings: withArguments(SETTINGS_USAGE, readSettingsCommand, settingsCommand),
  recovery: withArguments(RECOVERY_USAGE, readRecoveryCommand, recoveryCommand),
  areas: withArguments(AREAS_USAGE, readAreasCommand, areasCommand),
  people: withArguments(PEOPLE_USAGE, readPeopleCommand, peopleCommand),
  rules: withArguments(RULES_USAGE, readRulesCommand, rulesCommand),
  studio: withArguments(STUDIO_USAGE, readStudioCommand, studioCommand),
  test: withArguments(TEST_USAGE, readTestCommand, (command, settings, output, env) => {
    const stopped = untilStopped(command.area !== undefined || settings.development?.endsWithInput)
    return testCommand(command, settings, output, env, stopped, command.pagesOnInput ? lineOfInput(stopped) : null)
  }),
  simulate: withArguments(SIMULATE_USAGE, readSimulateCommand, (command, settings, output, env) => {
    const stopped = untilStopped(command.area !== undefined || settings.development?.endsWithInput)
    return simulateCommand(command, settings, output, env, stopped, command.pagesOnInput ? lineOfInput(stopped) : null)
  }),
  improve: withArguments(IMPROVE_USAGE, readImproveCommand, (command, settings, output, env) => {
    const stopped = untilStopped(true)
    return improveCommand(command, settings, output, env, stopped, command.pagesOnInput ? lineOfInput(stopped) : null)
  }),
}

/** Runs one command; the answer is the exit code. */
export async function main(args: string[], output: Output, env: Record<string, string | undefined> = process.env): Promise<number> {
  const [command, ...rest] = args
  if (command === 'version') {
    output.out(VERSION)
    return 0
  }
  if (command === 'boxes') {
    const boxes = readBoxesCommand(rest)
    if (boxes) return await boxesCommand(boxes, output, env, untilStopped)
    output.err(BOXES_USAGE)
    return 2
  }
  if (command === 'office') {
    const office = readOfficeCommand(rest)
    if (office) return await officeCommand(office, output, env, untilStopped)
    output.err(OFFICE_USAGE)
    return 2
  }
  // also with settings that cannot be read: that can be what is wrong
  if (command === 'report') {
    const report = readReportCommand(rest)
    if (report) return await reportCommand(report, output, env)
    output.err(REPORT_USAGE)
    return 2
  }
  if (command === 'draft-map') return await draftMap(rest, output, env, untilStopped())
  // with the command line of the ADK, which the Runtime itself does not need
  if (command === 'check-map') return await (await import('./check-map.ts')).checkMap(rest, output, env, untilStopped())
  if (command === 'try-read') return await tryRead(rest, output, env, untilStopped())
  const reading = command !== undefined && Object.hasOwn(OWN_ARGUMENTS, command) ? OWN_ARGUMENTS[command]!(rest) : null
  if (reading?.own === null) {
    output.err(reading.usage)
    return 2
  }
  const own = reading?.own ?? null
  if (!own && command !== 'run' && command !== 'check' && command !== 'migrate' && command !== 'try-models') {
    output.err(command === undefined ? `Name a command: ${COMMANDS}` : `Unknown command ${JSON.stringify(command)}. There are: ${COMMANDS}`)
    return 2
  }
  const onlyIndexes = command === 'migrate' && rest.includes('--indexes')
  if (onlyIndexes) rest.splice(rest.indexOf('--indexes'), 1)
  const [flag, path = env.NEXGILE_AGENTS_SETTINGS || DEFAULT_SETTINGS] = !own ? rest : own.settings === undefined ? [] : ['--settings', own.settings]
  if (!own && (rest.length > 2 || (flag !== undefined && (flag !== '--settings' || rest.length < 2)))) {
    output.err(`Usage: ${command} ${command === 'migrate' ? '[--indexes] ' : ''}[--settings <file>]`)
    return 2
  }
  let database: string | null = null
  try {
    const settings = readSettings(path, env)
    database = (command === 'migrate' && settings.database.ownerUrl) || settings.database.url
    if (own) return await own.run(settings, output, env)
    if (command === 'check') {
      output.out(`${path}: every setting can be read. ${settings.areas.length} ${settings.areas.length === 1 ? 'area' : 'areas'}: ${settings.areas.map((area) => area.id).join(', ')}.`)
      const doubts = doubtsIn(settingsText(path), { folder: settings.folder, env })
      if (doubts.length > 0) output.out(`\nLook at ${doubts.length === 1 ? 'this' : 'these'} once more: the program starts with ${doubts.length === 1 ? 'it' : 'them'}, and it is hardly what you mean.\n${doubts.map(sayProblem).join('\n')}`)
      return 0
    }
    if (command === 'try-models') return await tryModels(settings, output, env, untilStopped())
    if (command === 'migrate') {
      const { ownerUrl } = settings.database
      if (!ownerUrl) throw new SettingsError([{ field: 'database.ownerUrl', message: 'is missing: only the owner of the database can change its tables. The variable NEXGILE_AGENTS_DATABASE_OWNER_URL can hold it too' }])
      if (onlyIndexes) return (await buildIndexes(ownerUrl, output, untilStopped())) ? 0 : 1
      const applied = await migrateDatabase(ownerUrl, settings.database.url, { onNote: (note, { left }) => left && output.out(`${note[0]!.toUpperCase()}${note.slice(1)}`), onWait: () => output.err('The tables are not up to date yet. It is still at it, or another program changes them at the same moment.'), onAgain: (note) => output.err(`${note}.`), onLetters: (problem) => output.err(problem), onCounted: (tables, problem) => (problem === null ? output.out(`PostgreSQL has looked at ${tables} ${tables === 1 ? 'table' : 'tables'} of which it knew nothing, as after a move to a newer version. Now it finds rows there quickly.`) : output.err(`PostgreSQL could not look at all tables, so it may be slow for some time. Run "analyze" in the database as its owner. ${problem}`)) })
      output.out(applied.length === 0 ? 'The tables are up to date.' : `Brought up to date: ${applied.join(', ')}`)
      return 0
    }
    // before the start: a stop that comes during it is not lost
    const told = untilStopped(settings.development?.endsWithInput)
    tidiesInTime({ tidy: () => Bun.gc(true) })
    let program: Program
    try {
      program = await startProgram(settings, { signal: told, env, ...(settings.development ? { stopMs: DEVELOPMENT_STOP_MS } : { goodbyeMs: GOODBYE_MS, keepsConsole: true }) })
    } catch (err) {
      if (told.aborted) return 0
      // it names its setting, which can be about a certificate too: that of a proxy or of the store of files, and not that of the database
      if (err instanceof SettingsError) throw err
      // a part of it may be the first that finds no free connection, and its library says so in its own words
      throw openingError(err, 'the start of the program')
    }
    if (!told.aborted) await new Promise((resolve) => told.addEventListener('abort', resolve, { once: true }))
    await program.stop()
    return 0
  } catch (err) {
    if (err instanceof SettingsError) {
      output.err(`${path}: ${err.problems.length === 1 ? 'a setting is' : `${err.problems.length} settings are`} wrong.\n${err.message}`)
      return 2
    }
    if (err instanceof StoreError) {
      const away = err.code === 'unreachable' && !err.objectStore && database !== null ? await whyAway(database) : null
      output.err(away ? `${err.message} It is the one at ${away.host}:${away.port}. ${away.says}` : err.message)
      return ['wrong_login', 'wrong_encryption', 'shared_connections', 'wrong_letters'].includes(err.code) ? 2 : 1
    }
    throw err
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), { out: (text) => console.log(onTerminal(text)), err: (text) => console.error(onTerminal(text)) })
}
