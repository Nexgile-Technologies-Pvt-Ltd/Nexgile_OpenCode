/** The command line: finds the command that somebody has typed. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Surroundings } from './command.ts'
import { COMMANDS } from './commands/index.ts'
import { EXIT, wrongUse, type ExitCode } from './exit.ts'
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
    if (rest.length > 0 && !['--help', '-h'].includes(rest[0]!)) throw wrongUse(`There is no command "${name} ${startOf(rest[0]!, 40)}". There are: ${group.map((one) => one.name).join(', ')}.`)
    streams.out(`${table(group.map((one) => [one.name, one.summary]))}\n`)
    return rest.length > 0 ? EXIT.ok : EXIT.wrongUse
  }
  if (name === '' || (name.startsWith('-') && name !== '--version')) throw wrongUse(`Name a command: ${COMMANDS.map((command) => command.name).join(', ')}. See "${NAME} --help".`)
  const wanted = name === 'help' ? split(rest).name : name === '--version' ? 'version' : name
  const command = COMMANDS.find((one) => one.name === wanted)
  if (!command) throw wrongUse(`There is no command "${startOf(wanted, 40)}". There are: ${COMMANDS.map((one) => one.name).join(', ')}.`)
  return { command, typed: `${NAME} ${command.name}`, rest: name === 'help' ? ['--help'] : rest }
}
