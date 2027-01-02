#!/usr/bin/env bun
/** `nexgile`: the agent of the desktop app on this computer, in the terminal (docs/terminal/README.md). */
import { helpText, parseArgs, UsageError, type Args } from './args'
import { ASKING } from './engine/key-store/asking'
import { EngineError } from './engine/start'
import { EXIT, type ExitCode, FailedError } from './exit-codes'
import { openHere } from './here'
import { flushed, openOutput, type Output } from './output'
import { VERSION } from './version'

async function work(args: Args, env: Record<string, string>, output: Output): Promise<ExitCode> {
  if (args.command === 'help') { output.out(helpText()); return EXIT.done }
  if (args.command === 'version') { output.out(args.isJson ? JSON.stringify({ version: VERSION }) : VERSION); return EXIT.done }
  if (args.command === 'cloud') return (await import('./cloud/cloud')).cloud(args.rest, env, output)
  if (args.command === 'data') return (await import('./data/data')).data(args.rest, env, output)
  // Without a terminal nobody can look at a screen: a task that came along is worked on as with -p
  const isWatched = process.stdin.isTTY === true && process.stdout.isTTY === true
  const isChat = args.command === 'chat' || args.command === 'resume'
  if (isChat && !isWatched && !args.isPlain) {
    if (args.command === 'resume' || (!args.rest.length && process.stdin.isTTY)) throw new UsageError('There is no terminal here to show a chat on. Use nexgile -p "task" for work without one, or --plain for lines.')
    args = { ...args, command: 'print' }
  }
  if (isChat && args.isJson && args.command !== 'print') throw new UsageError('--json goes with -p.')
  if (args.maxSteps !== undefined && args.command !== 'print') throw new UsageError('--max-steps goes with -p.')
  if ((args.isYes || args.out !== undefined) && args.command !== 'setup') throw new UsageError(`${args.isYes ? '--yes' : '--out'} goes with nexgile setup.`)
  if (!args.isKept && args.command !== 'print') throw new UsageError('--no-save goes with -p.')

  // Each command is loaded when it is asked for: what all of them need together would double the time until the first sign
  const here = openHere({ env, ...(args.folder ? { folder: args.folder } : {}) })
  here.engine.onAsking = () => output.note(ASKING)
  try {
    switch (args.command) {
      case 'print': return await (await import('./print/run')).runPrint(here, args, output)
      case 'acp': return await (await import('./acp/run')).runAcp(here, args)
      case 'sessions': return await (await import('./commands/sessions')).sessions(here, args, output)
      case 'config': return await (await import('./commands/config')).config(here, args.rest, args.isJson, output)
      case 'mcp': return await (await import('./commands/mcp')).mcp(here, args.rest, args.isJson, output)
      case 'setup': return await (await import('./commands/setup')).setup(here, args, output)
      case 'doctor': return await (await import('./commands/doctor')).doctor(here, args.isJson, output)
      case 'login': return await (await import('./commands/login')).login(here, args.rest, args, output)
      case 'logout': return await (await import('./commands/logout')).logout(here, args.rest, output)
      case 'update': {
        const { placesHere, update } = await import('./commands/update')
        return await update(args, output, placesHere(here.configDir))
      }
      default: {
        const [chat, ...words] = args.command === 'resume' ? args.rest : [undefined, ...args.rest]
        const wanted = chat === undefined ? args : { ...args, resume: chat }
        const message = words.join(' ')
        return args.isPlain || env.TERM === 'dumb'
          ? await (await import('./plain/plain')).runPlain(here, wanted, message)
          : await (await import('./screen/run')).runScreen(here, wanted, output, message)
      }
    }
  } finally {
    await here.close()
  }
}

/** One line that says what is wrong, and never a stack of the program. */
function explain(error: unknown, output: Output): ExitCode {
  if (error instanceof UsageError) { output.note(error.message); return EXIT.usage }
  if (error instanceof EngineError) output.note([error.message, error.details].filter(Boolean).join('\n'))
  else output.note(error instanceof Error ? error.message : String(error))
  if (!(error instanceof FailedError) && process.env.NEXGILE_DEBUG) console.error(error)
  return EXIT.failed
}

async function main(): Promise<void> {
  // As this terminal has it: the commands of the agent see this, and nothing that the program sets for itself
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  const output = openOutput(env)
  let code: ExitCode
  try {
    code = await work(parseArgs(process.argv.slice(2)), env, output)
  } catch (error) {
    code = explain(error, output)
  }
  await flushed()
  process.exit(code)
}

void main()
