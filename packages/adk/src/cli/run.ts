/** The frame of the command line: finds the command, reads its arguments, and prints what it gives back. */
import { parseArgs } from 'node:util'
import type { Call, Command, Option, Result, Surroundings } from './command.ts'
import { COMMANDS } from './commands/index.ts'
import { CommandError, EXIT, wrongUse, type ExitCode } from './exit.ts'
import { countFindings, sayFinding, sayHidden } from './findings.ts'

const NAME = 'nexgile-agents'

/** What every command has. */
const COMMON: Record<string, Option> = {
  json: { says: 'Print one JSON object for programs, also for an error.' },
  yes: { says: 'Ask nothing. Without a terminal nothing is ever asked.' },
  help: { says: 'Show this.' },
}

export interface Streams {
  out(text: string): void
  error(text: string): void
}

const table = (rows: ReadonlyArray<readonly [string, string]>): string => {
  const width = Math.max(...rows.map(([left]) => left.length))
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`).join('\n')
}

/** Everything that draws nothing, but for the few signs that emoji and some languages need, as long as they are not in a row. */
const UNSEEN = /[\u200c\u200d\ufe0e\ufe0f]{3,}|(?![\u200c\u200d\ufe0e\ufe0f])[\p{Cc}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu
const written = (sign: string): string => {
  const code = sign.codePointAt(0)!.toString(16).padStart(4, '0')
  return sign === '\n' ? '\\n' : code.length > 4 ? `\\u{${code}}` : `\\u${code}`
}

/** One text is one line. What came from a file or a Runtime can hold signs that move the cursor, turn the direction of writing or hide words: they are written out. */
export const visible = (text: string): string => text.replaceAll(UNSEEN, (signs) => [...signs].map(written).join(''))

function helpForAll(): string {
  return `${NAME} describes, checks, signs and installs agent packages.

Use: ${NAME} <command> [options]

Commands:
${table(COMMANDS.map(({ name, summary }) => [name, summary]))}

"${NAME} <command> --help" says more about one of them. Begin with "${NAME} init my-agent".
`
}

function helpFor(command: Command): string {
  const options = { ...command.options, ...COMMON }
  return `${command.summary}

Use: ${NAME} ${command.name}${command.words ? ` ${command.words}` : ''} [options]
${command.more ? `\n${command.more}\n` : ''}
Options:
${table(Object.entries(options).map(([name, { value, says }]) => [`--${name}${value ? ` ${value}` : ''}`, says]))}

Exit codes:
${table(Object.entries(command.exits).map(([code, reason]) => [code, reason]))}

${command.examples.length === 1 ? 'Example' : 'Examples'}:
${command.examples.map(({ line, says }) => `  ${line}\n      ${says}`).join('\n')}
`
}

/** The words, options and switches after the name of the command, or an error that says what is wrong without repeating a value. */
function readCall(command: Command, args: string[]): Call {
  const known = { ...command.options, ...COMMON }
  const see = `See "${NAME} ${command.name} --help".`
  const parsed = parseArgs({
    args,
    strict: false,
    allowPositionals: true,
    tokens: true,
    options: { ...Object.fromEntries(Object.entries(known).map(([name, { value }]) => [name, { type: value ? ('string' as const) : ('boolean' as const) }])), help: { type: 'boolean', short: 'h' } },
  })
  const words: string[] = []
  const options: Record<string, string> = {}
  const lists: Record<string, string[]> = {}
  const switches = new Set<string>()
  for (const token of parsed.tokens) {
    if (token.kind === 'positional') words.push(token.value)
    if (token.kind !== 'option') continue
    const option = Object.hasOwn(known, token.name) ? known[token.name] : undefined
    if (!option) {
      const secret = /^(?:key|secret|password|token|access-key|private-key)$/.test(token.name)
      throw wrongUse(`There is no option ${token.rawName}. ${secret ? 'A secret is never an argument, because others on this machine can see arguments: use a variable or a file. ' : ''}${see}`)
    }
    if (!option.value) {
      if (token.value !== undefined) throw wrongUse(`--${token.name} is a switch and takes no value. ${see}`)
      switches.add(token.name)
    } else {
      // "--out --json" is a value that was forgotten, and no file called "--json"
      if (token.value === undefined || token.value === '' || (!token.inlineValue && token.value.startsWith('--'))) throw wrongUse(`--${token.name} needs a value: --${token.name} ${option.value}. ${see}`)
      if (option.many) {
        ;(lists[token.name] ??= []).push(token.value)
        continue
      }
      if (Object.hasOwn(options, token.name)) throw wrongUse(`--${token.name} is there twice. ${see}`)
      options[token.name] = token.value
    }
  }
  const most = command.words ? (command.mostWords ?? 1) : 0
  if (!switches.has('help') && words.length > most) throw wrongUse(`"${command.name}" takes ${most === 0 ? 'nothing' : command.words} after its name, and there is more. ${see}`)
  return { words, options, lists, switches }
}

/** The name of the command, which can have two words (`map draft`), and what stands after it. */
function split(args: readonly string[]): { name: string; rest: string[] } {
  const two = args.slice(0, 2).join(' ')
  return args.length > 1 && COMMANDS.some(({ name }) => name === two) ? { name: two, rest: args.slice(2) } : { name: args[0] ?? '', rest: args.slice(1) }
}

/** Runs one command line. It never throws. */
export async function run(args: string[], around: Surroundings, streams: Streams): Promise<ExitCode> {
  const json = args.includes('--json')
  const lines = (texts: readonly string[] | undefined): string => (texts ?? []).map((text) => `${visible(text)}\n`).join('')
  try {
    const { name, rest } = split(args)
    if (['--help', '-h', 'help'].includes(name) && (rest.length === 0 || name !== 'help')) {
      streams.out(helpForAll())
      return EXIT.ok
    }
    // "map" is only the name of a group, and "stops" is a command too
    const group = COMMANDS.some((one) => one.name === name) ? [] : COMMANDS.filter((one) => one.name.startsWith(`${name} `))
    if (group.length > 0) {
      if (rest.length > 0 && !['--help', '-h'].includes(rest[0]!)) throw wrongUse(`There is no command "${name} ${rest[0]!.slice(0, 40)}". There are: ${group.map((one) => one.name).join(', ')}.`)
      streams.out(`${table(group.map((one) => [one.name, one.summary]))}\n`)
      return rest.length > 0 ? EXIT.ok : EXIT.wrongUse
    }
    if (name === '' || (name.startsWith('-') && name !== '--version')) throw wrongUse(`Name a command: ${COMMANDS.map((command) => command.name).join(', ')}. See "${NAME} --help".`)
    const wanted = name === 'help' ? split(rest).name : name === '--version' ? 'version' : name
    const command = COMMANDS.find((one) => one.name === wanted)
    if (!command) throw wrongUse(`There is no command "${wanted.slice(0, 40)}". There are: ${COMMANDS.map((one) => one.name).join(', ')}.`)
    const call = readCall(command, name === 'help' ? [] : rest)
    if (name === 'help' || call.switches.has('help')) {
      streams.out(helpFor(command))
      return EXIT.ok
    }
    const { ask } = around
    const asks = ask && !json && !call.switches.has('yes') ? async (question: string, before: readonly string[] = []) => (streams.error(lines(before)), await ask(question)) : null
    const { listen } = around
    const listens = listen && asks ? (onLine: (line: string) => void) => {
      const typing = listen(onLine)
      return { ...typing, prompt: (text: string) => typing.prompt(visible(text)) }
    } : null
    const result: Result = await command.run(call, { ...around, ask: asks, listen: listens, ...(json ? {} : { tell: (line) => streams.error(lines([line])) }) })
    const { findings, hidden = { errors: 0, warnings: 0 } } = result
    if (json) streams.out(`${JSON.stringify({ ok: result.exit === EXIT.ok, ...result.json, ...(findings ? { findings } : {}), ...(hidden.errors + hidden.warnings > 0 ? { hidden } : {}) }, null, 2)}\n`)
    else {
      if (findings) (command.name === 'check' ? streams.out : streams.error)(lines([...findings.flatMap(sayFinding), ...sayHidden(hidden)]))
      streams.out(lines(result.lines))
      streams.error(lines([...(findings && result.exit !== EXIT.ok ? [`${countFindings(findings, hidden)}.`] : []), ...(result.notes ?? [])]))
    }
    return result.exit
  } catch (err) {
    // anything else than a CommandError is a mistake of ours. Its text may hold a value that nobody should see in a log of a build server
    const known = err instanceof CommandError ? err : new CommandError(EXIT.problem, 'own_mistake', `This is a mistake of ${NAME} and not yours. Set NEXGILE_DEBUG=1 to see where it is, and tell us.`)
    if (json) streams.out(`${JSON.stringify({ ok: false, error: { ...known.more, code: known.code, message: known.message } }, null, 2)}\n`)
    else streams.error(`${visible(known.message)}\n`)
    if (known !== err && around.env.NEXGILE_DEBUG) streams.error(`${err instanceof Error ? err.stack : String(err)}\n`)
    return known.exit
  }
}
