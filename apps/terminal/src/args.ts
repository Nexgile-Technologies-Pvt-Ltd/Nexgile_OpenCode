/** What was written after `nexgile`. A word that is not known is refused with what is close to it: a typing mistake must not become a task. */
import { PERMISSION_MODE_ORDER, type PermissionMode } from '@nexgile/shared/agent/mode-types'
import { THINKING_LEVEL_IDS, type ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'

export const COMMANDS = ['resume', 'sessions', 'login', 'logout', 'config', 'mcp', 'acp', 'setup', 'doctor', 'cloud', 'data', 'update', 'help', 'version'] as const
export type CommandName = (typeof COMMANDS)[number]

export interface Args {
  command: CommandName | 'chat' | 'print'
  /** What follows the command, or the words of the message */
  rest: string[]
  isJson: boolean
  /** Lines instead of the full screen */
  isPlain: boolean
  model?: string
  mode?: PermissionMode
  thinking?: ThinkingLevel
  maxSteps?: number
  maxCostUsd?: number
  folder?: string
  /** Go on with this chat (its id or a part of its name), or with the newest of the folder */
  resume?: string | true
  sources: string[]
  /** Trust the folder before anything else, for a script whose owner knows what is in it */
  isTrusted: boolean
  /** Do not read the pipe */
  hasNoInput: boolean
  /** Delete the chat of `-p` at the end */
  isKept: boolean
  /** With login: a model server of one's own */
  url?: string
  isAll: boolean
  isCheck: boolean
  /** With setup: no question */
  isYes: boolean
  /** With setup: the file for a cloud workspace */
  out?: string
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

/** The names of the modes as the app shows them, and the short ones of the engine. */
export const MODE_NAMES: Record<string, PermissionMode> = {
  plan: 'safe', manual: 'ask', edits: 'accept-edits', auto: 'guarded', bypass: 'allow-all',
  ...Object.fromEntries(PERMISSION_MODE_ORDER.map((mode) => [mode, mode])),
}

interface Flag {
  names: string[]
  /** What stands for the value; without it the flag is a yes */
  value?: string
  help: string
  set(args: Args, value: string): void
}

/** A number that a person wrote after an option, also with a comma as in many countries. */
export const amount = (name: string, value: string): number => {
  const number = Number(value.replace(',', '.'))
  if (!Number.isFinite(number) || number <= 0) throw new UsageError(`${name} needs a number above zero, not "${value}".`)
  return number
}

export const FLAGS: readonly Flag[] = [
  { names: ['-p', '--print'], help: 'Work without a screen: print the answer and end', set: (args) => { args.command = 'print' } },
  { names: ['--json'], help: 'One JSON object on each line instead of text', set: (args) => { args.isJson = true } },
  { names: ['-m', '--model'], value: 'name', help: 'The model', set: (args, value) => { args.model = value } },
  { names: ['--mode'], value: 'plan|manual|edits|auto|bypass', help: 'What the agent may do without asking', set: (args, value) => {
    const mode = MODE_NAMES[value.toLowerCase()]
    if (!mode) throw new UsageError(`There is no mode "${value}". There are: plan, manual, edits, auto, bypass.`)
    args.mode = mode
  } },
  { names: ['--effort'], value: 'level', help: `How long the model may think: ${THINKING_LEVEL_IDS.join(', ')}`, set: (args, value) => {
    const level = THINKING_LEVEL_IDS.find((one) => one === value.toLowerCase())
    if (!level) throw new UsageError(`There is no effort "${value}". There are: ${THINKING_LEVEL_IDS.join(', ')}.`)
    args.thinking = level
  } },
  { names: ['--max-steps'], value: 'number', help: 'With -p: ask the model at most so many times; each answer can use several tools', set: (args, value) => {
    const number = amount('--max-steps', value)
    if (!Number.isInteger(number)) throw new UsageError('--max-steps needs a whole number.')
    args.maxSteps = number
  } },
  { names: ['--max-cost'], value: 'US dollars', help: 'Stop when the chat has cost so much', set: (args, value) => { args.maxCostUsd = amount('--max-cost', value) } },
  { names: ['-C', '--folder'], value: 'path', help: 'Work in this folder', set: (args, value) => { args.folder = value } },
  { names: ['-c', '--continue'], help: 'Go on with the newest chat of this folder', set: (args) => { args.resume = true } },
  { names: ['--resume'], value: 'chat', help: 'Go on with this chat (its id or its name)', set: (args, value) => { args.resume = value } },
  { names: ['--source'], value: 'name', help: 'Use this source; can be written several times', set: (args, value) => { args.sources.push(value) } },
  { names: ['--trust'], help: 'Trust this folder: its hooks, sources, skills and instructions run', set: (args) => { args.isTrusted = true } },
  { names: ['--no-input'], help: 'With -p: do not read the pipe', set: (args) => { args.hasNoInput = true } },
  { names: ['--no-save'], help: 'With -p: delete the chat at the end', set: (args) => { args.isKept = false } },
  { names: ['--plain'], help: 'Lines that a screen reader reads well, instead of the full screen', set: (args) => { args.isPlain = true } },
  { names: ['--url'], value: 'address', help: 'With login: a model server of your own, with --model', set: (args, value) => { args.url = value } },
  { names: ['--all'], help: 'With sessions: those of every folder. With setup: each thing with its file', set: (args) => { args.isAll = true } },
  { names: ['-y', '--yes'], help: 'With setup: take over what is ticked, without a question', set: (args) => { args.isYes = true } },
  { names: ['--out'], value: 'file', help: 'With setup: write the setup of this computer into a file, without its keys', set: (args, value) => { args.out = value } },
  { names: ['--check'], help: 'With update: only look', set: (args) => { args.isCheck = true } },
  { names: ['-h', '--help'], help: 'This page', set: (args) => { args.command = 'help' } },
  { names: ['-v', '--version'], help: 'The version', set: (args) => { args.command = 'version' } },
]

/** How many letters must change to come from one word to the other; only small distances matter. */
export function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]!
}

export function near(word: string, words: string[]): string | null {
  const best = words.map((one) => ({ one, far: distance(word, one) })).toSorted((a, b) => a.far - b.far)[0]
  return best && best.far <= Math.max(1, Math.floor(best.one.length / 3)) ? best.one : null
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { command: 'chat', rest: [], isJson: false, isPlain: false, sources: [], isTrusted: false, hasNoInput: false, isKept: true, isAll: false, isCheck: false, isYes: false }
  const names = FLAGS.flatMap((flag) => flag.names)
  let isWords = false
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!
    if (isWords || !word.startsWith('-') || word === '-') {
      // What follows belongs to the commands for the cloud and for data, which have options of their own (`cloud/args.ts`, `data/args.ts`)
      if ((word === 'cloud' || word === 'data') && !isWords && !args.rest.length && args.command === 'chat') return { ...args, command: word, rest: [...argv.slice(0, i), ...argv.slice(i + 1)] }
      args.rest.push(word)
      continue
    }
    if (word === '--') { isWords = true; continue }
    // The command `mcp add name -- program --with flags` keeps its own
    const [name = '', joined] = word.startsWith('--') && word.includes('=') ? [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)] : [word]
    const flag = FLAGS.find((one) => one.names.includes(name))
    if (!flag) {
      const close = near(name, names)
      throw new UsageError(`There is no option ${name}.${close ? ` Did you mean ${close}?` : ''} nexgile --help shows them all.`)
    }
    if (!flag.value) {
      if (joined !== undefined) throw new UsageError(`${name} takes no value.`)
      flag.set(args, '')
      continue
    }
    const value = joined ?? argv[++i]
    if (value === undefined || value === '') throw new UsageError(`${name} needs a value: ${name} <${flag.value}>.`)
    flag.set(args, value)
  }
  if (args.command !== 'chat') return args
  const [first, ...others] = args.rest
  const command = COMMANDS.find((one) => one === first)
  if (command) return { ...args, command, rest: others }
  // One word that is almost a command is a typing mistake; a sentence is a message
  const close = first && !others.length && /^[a-z]+$/.test(first) ? near(first, [...COMMANDS]) : null
  if (close) throw new UsageError(`There is no command ${first}. Did you mean nexgile ${close}? A message of one word goes after --: nexgile -- ${first}`)
  return args
}

const pages: Record<string, string[]> = {
  nexgile: [
    'nexgile                        A chat in this folder, on the full screen',
    'nexgile "message"              The same, and this message goes out first',
    'nexgile -p "task"              Work without a screen: print the answer and end',
    '',
    'nexgile resume [chat]          Go on with a chat, also with one of the desktop app',
    'nexgile sessions               The chats of this folder (--all: of every folder)',
    'nexgile login                  Set the key of a model provider, or sign in to Nexgile Cloud',
    'nexgile login cloud [address]  Sign in to Nexgile Cloud with a code, in any browser',
    'nexgile logout [provider]      Sign out of Nexgile Cloud, or take the key of a provider away',
    'nexgile config                 Look at the settings, or change one',
    'nexgile mcp                    The sources: list, add, remove, test',
    'nexgile acp                    Speak the Agent Client Protocol to an editor (Zed, JetBrains, Xcode, Neovim …)',
    'nexgile setup                  Take over what you have in other tools',
    'nexgile doctor                 Look whether everything works on this computer',
    'nexgile cloud                  Threads in Nexgile Cloud: start, watch, answer, and bring their change here',
    'nexgile data "question"        A number out of the sources of your organisation: turnover of December by country',
    'nexgile update [version]       Get the newest version, or go back to an older one',
  ],
}

export function helpText(): string {
  const left = Math.max(...FLAGS.map((flag) => flagName(flag).length)) + 2
  return [
    'nexgile: an agent that works on the code of this computer, in the terminal.',
    '',
    ...pages.nexgile!,
    '',
    'Options',
    ...FLAGS.map((flag) => `  ${flagName(flag).padEnd(left)}${flag.help}`),
    '',
    'What -p ends with: 0 done · 1 failed · 2 wrong call · 3 a limit was reached · 4 done, but something was not allowed ·',
    '5 no model is set up · 130 stopped',
    '',
    'The chats, keys and settings are those of the desktop app. The guide: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/terminal/README.md',
  ].join('\n')
}

const flagName = (flag: Flag): string => {
  const value = flag.value ? ` <${flag.value.includes('|') ? 'mode' : flag.value}>` : ''
  return `${flag.names[0]!.length === 2 ? flag.names.join(', ') : `    ${flag.names[0]}`}${value}`
}
