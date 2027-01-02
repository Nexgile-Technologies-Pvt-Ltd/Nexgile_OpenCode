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
import { DRAFT_MAP_USAGE, draftMap } from './draft-map.ts'
import { asksForHelp, COMMANDS, helpForAll, isCommand, noCommand, whatIsWrong, wrongCall, type CommandName } from './help.ts'
import { IMPROVE_USAGE, improveCommand, readImproveCommand } from './improve-command.ts'
import { buildIndexes } from './indexes-part.ts'
import { KEYS_USAGE, keysCommand, readKeysCommand } from './keys-command.ts'
import { errorWords } from './log.ts'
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
import { openAnswer } from './standard-output.ts'
import { readStopsCommand, STOPS_USAGE, stopsCommand } from './stops-command.ts'
import { readStudioCommand, STUDIO_USAGE, studioCommand } from './studio-command.ts'
import { readSimulateCommand, SIMULATE_USAGE, simulateCommand } from './simulate-command.ts'
import { onTerminal } from './terminal.ts'
import { readTestCommand, TEST_USAGE, testCommand } from './test-command.ts'
import { tryModels } from './try-models.ts'
import { TRY_READ_USAGE, tryRead } from './try-read.ts'
import { VERSION } from './version.ts'

export interface Output {
  out(text: string): void
  err(text: string): void
}

const simple = (command: string, options = ''): string => `Usage: ${command} ${options}[--settings <file>]`
/** How each command is used. `check-map` says it itself, with the command line of the ADK. */
const USAGES: Record<Exclude<CommandName, 'check-map' | 'version'>, string> = {
  run: simple('run'),
  check: simple('check'),
  migrate: simple('migrate', '[--indexes] '),
  'try-models': simple('try-models'),
  record: RECORD_USAGE,
  stops: STOPS_USAGE,
  keys: KEYS_USAGE,
  settings: SETTINGS_USAGE,
  recovery: RECOVERY_USAGE,
  areas: AREAS_USAGE,
  people: PEOPLE_USAGE,
  rules: RULES_USAGE,
  studio: STUDIO_USAGE,
  report: REPORT_USAGE,
  test: TEST_USAGE,
  simulate: SIMULATE_USAGE,
  improve: IMPROVE_USAGE,
  boxes: BOXES_USAGE,
  office: OFFICE_USAGE,
  'draft-map': DRAFT_MAP_USAGE,
  'try-read': TRY_READ_USAGE,
}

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

const withArguments = <C extends { settings?: string }>(read: (args: string[]) => C | null, run: (command: C, settings: Settings, output: Output, env: Environment) => Promise<number>) =>
  (args: string[]): OwnCommand | null => {
    const command = read(args)
    return command && { ...(command.settings !== undefined && { settings: command.settings }), run: (settings, output, env) => run(command, settings, output, env) }
  }

/** The commands that take more than `--settings`. */
const OWN_ARGUMENTS: Partial<Record<CommandName, ReturnType<typeof withArguments>>> = {
  record: withArguments(readRecordCommand, (command, settings, output, env) => recordCommand(command, settings, output, env, untilStopped)),
  stops: withArguments(readStopsCommand, stopsCommand),
  keys: withArguments(readKeysCommand, keysCommand),
  settings: withArguments(readSettingsCommand, settingsCommand),
  recovery: withArguments(readRecoveryCommand, recoveryCommand),
  areas: withArguments(readAreasCommand, areasCommand),
  people: withArguments(readPeopleCommand, peopleCommand),
  rules: withArguments(readRulesCommand, rulesCommand),
  studio: withArguments(readStudioCommand, studioCommand),
  test: withArguments(readTestCommand, (command, settings, output, env) => {
    const stopped = untilStopped(command.area !== undefined || settings.development?.endsWithInput)
    return testCommand(command, settings, output, env, stopped, command.pagesOnInput ? lineOfInput(stopped) : null)
  }),
  simulate: withArguments(readSimulateCommand, (command, settings, output, env) => {
    const stopped = untilStopped(command.area !== undefined || settings.development?.endsWithInput)
    return simulateCommand(command, settings, output, env, stopped, command.pagesOnInput ? lineOfInput(stopped) : null)
  }),
  improve: withArguments(readImproveCommand, (command, settings, output, env) => {
    const stopped = untilStopped(true)
    return improveCommand(command, settings, output, env, stopped, command.pagesOnInput ? lineOfInput(stopped) : null)
  }),
}

/** Runs one command; the answer is the exit code. */
export async function main(args: string[], output: Output, env: Record<string, string | undefined> = process.env): Promise<number> {
  const [command, ...rest] = args
  const about = command === 'help' ? rest[0] : asksForHelp(command) ? undefined : asksForHelp(rest.at(-1)) ? command : null
  if (about === undefined) {
    output.out(helpForAll(DEFAULT_SETTINGS))
    return 0
  }
  if (about !== null && isCommand(about) && about !== 'check-map' && about !== 'version') {
    output.out(`${COMMANDS[about]}.\n\n${USAGES[about]}`)
    return 0
  }
  if (command === 'help') return await main(about === 'check-map' ? [about, '--help'] : [about!], output, env)
  if (command === '--version') return await main(['version'], output, env)
  if (command === undefined || !isCommand(command)) {
    output.err(noCommand(command))
    return 2
  }
  if (command === 'version') {
    output.out(VERSION)
    return 0
  }
  // with the command line of the ADK, which the Runtime itself does not need
  if (command === 'check-map') return await (await import('./check-map.ts')).checkMap(rest, output, env, untilStopped())
  const wrong = (): number => {
    for (const line of wrongCall(command, rest, USAGES[command])) output.err(line)
    return 2
  }
  if (command === 'boxes') {
    const boxes = readBoxesCommand(rest)
    return boxes ? await boxesCommand(boxes, output, env, untilStopped) : wrong()
  }
  if (command === 'office') {
    const office = readOfficeCommand(rest)
    return office ? await officeCommand(office, output, env, untilStopped) : wrong()
  }
  // also with settings that cannot be read: that can be what is wrong
  if (command === 'report') {
    const report = readReportCommand(rest)
    return report ? await reportCommand(report, output, env) : wrong()
  }
  if (command === 'draft-map' || command === 'try-read') {
    if (whatIsWrong(command, rest, USAGES[command]) !== null) return wrong()
    return await (command === 'draft-map' ? draftMap : tryRead)(rest, output, env, untilStopped())
  }
  const own = OWN_ARGUMENTS[command]?.(rest)
  if (own === null) return wrong()
  const onlyIndexes = command === 'migrate' && rest.includes('--indexes')
  if (onlyIndexes) rest.splice(rest.indexOf('--indexes'), 1)
  const [flag, path = env.NEXGILE_AGENTS_SETTINGS || DEFAULT_SETTINGS] = !own ? rest : own.settings === undefined ? [] : ['--settings', own.settings]
  if (!own && (rest.length > 2 || (flag !== undefined && (flag !== '--settings' || rest.length < 2)))) return wrong()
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
      program = await startProgram(settings, { signal: told, env, ...(settings.development ? { stopMs: DEVELOPMENT_STOP_MS } : { goodbyeMs: GOODBYE_MS, keepsConsole: true, tellsStandstill: true }) })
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

/** For what nobody has foreseen. Its text may hold a value that nobody should see in a log, so only the kind of the error is said, and where it was. */
function sayMistake(err: unknown, output: Output, env: Environment): number {
  const { error, code, at } = errorWords(err)
  output.err(`This is a mistake of the Runtime and not yours: ${[error, code, at && `at ${at}`].filter(Boolean).join(', ')}. Set NEXGILE_DEBUG=1 to see all of it, and tell us.`)
  if (env.NEXGILE_DEBUG) output.err(err instanceof Error ? (err.stack ?? String(err)) : String(err))
  return 1
}

if (import.meta.main) {
  const answer = openAnswer()
  const output: Output = { out: (text) => answer.print(`${onTerminal(text)}\n`), err: (text) => console.error(onTerminal(text)) }
  const exit = await main(process.argv.slice(2), output).catch((err: unknown) => sayMistake(err, output, process.env))
  const lost = await answer.end()
  // a script that reads an empty file has to hear of it
  if (lost !== null) output.err(`The answer could not be written (${lost}).${exit === 0 ? ' What the command had to do is done.' : ''}`)
  process.exitCode = lost !== null && exit === 0 ? 1 : exit
}
