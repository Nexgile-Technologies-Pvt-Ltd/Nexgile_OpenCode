/** The command line: finds the command that somebody has typed. */
import { startOf } from '@nexgile/agent-spec/cut'
import { closest } from '@nexgile/agent-spec/expr'
import type { Command, Surroundings } from './command.ts'
import { COMMANDS } from './commands/index.ts'
import { type CommandError, EXIT, wrongUse, type ExitCode } from './exit.ts'
import { answer, NAME, table, type Found, type Streams } from './frame.ts'

/** Runs one command line. It never throws. */
export const run = (args: string[], around: Surroundings, streams: Streams): Promise<ExitCode> => answer(args, around, streams, NAME, () => find(args, streams))

function helpForAll(): string {
  return `${NAME} describes, checks, signs and installs agent packages.

Use: ${NAME} <command> [options]

Commands:
${table(COMMANDS.map(({ name, summary }) => [name, summary]))}

"${NAME} <command> --help" says more about one of them. Begin with "${NAME} init my-agent".
`
}

/** The name of the command, which can have two words (`map draft`), and what stands after it. */
function split(args: readonly string[]): { name: string; rest: string[] } {
  const two = args.slice(0, 2).join(' ')
  return args.length > 1 && COMMANDS.some(({ name }) => name === two) ? { name: two, rest: args.slice(2) } : { name: args[0] ?? '', rest: args.slice(1) }
}

/** What was probably meant, and which commands there are. `longer`: with the word behind it, as in `maps draft`. */
function noCommand(typed: string, among: readonly Command[] = COMMANDS, longer = typed): CommandError {
  const names = COMMANDS.map(({ name }) => name)
  const meant = closest(typed, names) ?? closest(longer, names)
  return wrongUse(`There is no command "${startOf(typed, 40)}".${meant === null ? '' : ` Did you mean "${meant}"?`} There are: ${among.map(({ name }) => name).join(', ')}.`)
}

const asksForHelp = (word: string | undefined): boolean => word === '--help' || word === '-h'

/** The command that a line names. An exit code: the line asked what there is, and has its answer. */
function find(args: string[], streams: Streams): Found | ExitCode {
  const { name, rest } = split(args)
  if (['--help', '-h', 'help'].includes(name) && (rest.length === 0 || name !== 'help')) {
    streams.out(helpForAll())
    return EXIT.ok
  }
  // "map" is only the name of a group, and "stops" is a command too
  const group = COMMANDS.some((one) => one.name === name) ? [] : COMMANDS.filter((one) => one.name.startsWith(`${name} `))
  if (group.length > 0) {
    const [next] = rest
    if (next !== undefined && !next.startsWith('-')) throw noCommand(`${name} ${next}`, group)
    // a program reads one object and no list for people
    if (next !== undefined && !asksForHelp(next)) throw wrongUse(`Name the whole command: ${group.map((one) => one.name).join(', ')}. Its options stand behind it.`)
    streams.out(`${table(group.map((one) => [one.name, one.summary]))}\n`)
    return rest.length > 0 ? EXIT.ok : EXIT.wrongUse
  }
  if (name === '' || (name.startsWith('-') && name !== '--version')) {
    const at = rest.findIndex((word) => COMMANDS.some((one) => one.name.split(' ')[0] === word))
    const behind = at < 0 ? undefined : split(rest.slice(at)).name
    throw wrongUse(`Name a command${behind === undefined ? '' : ` first, and its options behind it, as in "${NAME} ${behind} ${startOf(name.split('=')[0]!, 40)}"`}: ${COMMANDS.map((command) => command.name).join(', ')}. See "${NAME} --help".`)
  }
  const wanted = name === 'help' ? split(rest).name : name === '--version' ? 'version' : name
  const command = COMMANDS.find((one) => one.name === wanted)
  if (!command) throw noCommand(wanted, COMMANDS, args.slice(name === 'help' ? 1 : 0).slice(0, 2).join(' '))
  // "stops" takes no word, so this is "stops lift" with a mistake in it
  const [next] = rest
  const longer = name !== 'help' && !command.words && next !== undefined && !next.startsWith('-') ? closest(`${name} ${next}`, COMMANDS.filter((one) => one.name.startsWith(`${name} `)).map((one) => one.name)) : null
  if (longer !== null) throw wrongUse(`There is no command "${startOf(`${name} ${next}`, 40)}". Did you mean "${longer}"?`)
  return { command, typed: `${NAME} ${command.name}`, rest: name === 'help' ? ['--help'] : rest }
}
