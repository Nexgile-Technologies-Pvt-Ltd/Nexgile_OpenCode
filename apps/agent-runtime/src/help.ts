/** What somebody reads who asks for help, or has called a command in a wrong way. */
import { closest } from '@nexgile/agent-spec/expr'

/** Every command, in the order in which a new installation needs them. */
export const COMMANDS = {
  run: 'Starts the Runtime, until it is told to stop',
  check: 'Reads the settings, and says everything that is wrong with them',
  migrate: 'Brings the tables of the database up to date, with the login of its owner',
  record: 'Checks and exports the record, finds the cases of a person, and deletes the personal data of a case',
  stops: 'Stops runs, agents or everything, and lets them go on',
  keys: 'Says what still needs each key, and encrypts everything anew with the first one',
  settings: 'Says what was changed in the Console, and writes a settings file with these changes',
  recovery: 'After the database came back from a backup: what waits, and opens the areas again',
  areas: 'Says which areas there are, and deletes everything of a closed one',
  people: 'Takes a list when everybody gets another email address',
  rules: 'Says which rules of the organization hold, and takes new ones from a signed file',
  studio: 'Connects this Runtime with Studio, and ends the connection',
  report: 'Writes down how this installation is, for whoever helps you',
  test: 'Runs the tests of a package. "nexgile-agents test" starts it',
  simulate: 'Lets simulated users talk with the agents of a package',
  improve: 'Writes and tries a change of an agent. A Runtime starts it for Studio',
  boxes: 'The service that makes sealed boxes for code, and a try of it',
  office: 'The service that opens files of old Office programs, and a try of it',
  'draft-map': 'Drafts the business map from a database, a service or written procedures',
  'check-map': 'Checks the business map of a package against its databases and systems',
  'try-read': 'Tests a connection, and tries a read of a package with it',
  'try-models': 'Asks every model of the settings a short question',
  version: 'Prints the version',
} as const
export type CommandName = keyof typeof COMMANDS
export const isCommand = (name: string): name is CommandName => Object.hasOwn(COMMANDS, name)

const NAMES = Object.keys(COMMANDS)

export const asksForHelp = (word: string | undefined): boolean => word === '--help' || word === '-h'

export const helpForAll = (settings: string): string => `The agent Runtime as a program.

Use: <this program> <command> [options]

Commands:
${Object.entries(COMMANDS).map(([name, says]) => `  ${name.padEnd(Math.max(...NAMES.map(({ length }) => length)))}  ${says}`).join('\n')}

"<command> --help" says how one of them is used. Most take --settings <file>. Without it, they read the file
that the variable NEXGILE_AGENTS_SETTINGS names, or ${settings}.
Each ends with 0 when all is well, with 2 when it was called in a wrong way or a setting is wrong, and with 1 when
something else is.`

/** For a word that is no command. */
export function noCommand(word: string | undefined): string {
  if (word === undefined) return `Name a command: ${NAMES.join(', ')}`
  const meant = closest(word, NAMES)
  return `Unknown command ${JSON.stringify(word)}.${meant === null ? '' : ` Did you mean ${JSON.stringify(meant)}?`} There are: ${NAMES.join(', ')}`
}

const plain = (word: string): boolean => /^[a-z][a-z-]{0,40}$/i.test(word)

/**
 * Which word of a command line is not there, and which one was probably meant. Null: the words are right, and something else is not. `usage` says what there is.
 * A value is never repeated: somebody may have put a password there.
 */
export function whatIsWrong(command: string, args: readonly string[], usage: string): string | null {
  const [first] = args
  const parts = [...new Set([...usage.matchAll(new RegExp(`^(?:Usage:| {6}) ${command} ([a-z]+)`, 'gm'))].map((found) => found[1]!))]
  if (parts.length > 0) {
    if (first === undefined) return null
    if (first.startsWith('-')) return `What the command should do comes first, as in "${command} ${parts[0]}".`
    if (!parts.includes(first)) {
      const meant = closest(first, parts)
      return meant === null && !plain(first) ? null : `There is no "${command} ${first}".${meant === null ? '' : ` Did you mean "${command} ${meant}"?`}`
    }
  }
  const options = [...new Set([...usage.matchAll(/--([a-z][a-z-]*)/g)].map((found) => found[1]!))]
  for (const arg of args) {
    const name = arg.startsWith('--') ? arg.slice(2).split('=')[0]! : ''
    if (!plain(name) || options.includes(name)) continue
    const meant = closest(name, options)
    return `There is no option --${name}.${meant === null ? '' : ` Did you mean --${meant}?`}`
  }
  return null
}

/** The usage, and before it what is wrong when that can be said. */
export const wrongCall = (command: string, args: readonly string[], usage: string): string[] => [whatIsWrong(command, args, usage), usage].filter((line) => line !== null)
