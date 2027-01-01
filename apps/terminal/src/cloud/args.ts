/** What was written after `nexgile cloud`. These commands have options of their own: here `--mode` is a mode of a thread in the cloud. */
import { amount, near, UsageError } from '../args'

export const CLOUD_COMMANDS = ['run', 'list', 'watch', 'send', 'stop', 'open', 'diff', 'apply', 'logs', 'ssh', 'forward', 'ssh-config', 'help'] as const
/** Not for people: ssh itself starts it (`ssh.ts`). */
const OWN_COMMANDS = ['ssh-line'] as const
export type CloudCommand = (typeof CLOUD_COMMANDS)[number] | (typeof OWN_COMMANDS)[number]

/** What a thread may do without asking, as the app names it, and as the API does. Neither lets it do everything. */
const MODES = { plan: 'safe', manual: 'ask', auto: 'guarded' } as const
export const STATES = ['queued', 'starting', 'working', 'needs_you', 'finished', 'failed', 'stopped'] as const

export interface CloudArgs {
  command: CloudCommand
  rest: string[]
  /** How many words of `rest` stood behind `--` */
  behind: number
  isJson: boolean
  folder?: string
  org?: string
  // run
  isHere: boolean
  repo?: string
  branch?: string
  workspace?: string
  title?: string
  mode?: (typeof MODES)[keyof typeof MODES]
  budgetUsd?: number
  /** Without a word the platform decides: it opens one */
  isPullRequest?: boolean
  isWatched: boolean
  /** What becomes of work that is not at the host; without a word a person is asked */
  isPushed: boolean
  isSent: boolean
  isWithout: boolean
  key?: string
  context: string[]
  hasNoInput: boolean
  isWaiting: boolean
  // list
  state?: string[]
  limit?: number
  isEveryone: boolean
  // send, diff, apply
  isAnswer: boolean
  isStat: boolean
  isCheck: boolean
  // ssh, ssh-config
  identity?: string
  isRemove: boolean
}

interface Flag {
  names: string[]
  value?: string
  help: string
  /** The commands that take it; all of them when it is left out */
  of?: CloudCommand[]
  set(args: CloudArgs, value: string): void
}

const whole = (name: string, value: string): number => {
  const number = amount(name, value)
  if (!Number.isInteger(number)) throw new UsageError(`${name} needs a whole number.`)
  return number
}

const FLAGS: readonly Flag[] = [
  { names: ['--here'], of: ['run'], help: 'The repository and the branch of this folder', set: (args) => { args.isHere = true } },
  { names: ['--repo'], value: 'owner/name', of: ['run'], help: 'A repository that is connected', set: (args, value) => { args.repo = value } },
  { names: ['--branch'], value: 'name', of: ['run'], help: 'The branch to begin with; without it the usual one', set: (args, value) => { args.branch = value } },
  { names: ['--send-changes'], of: ['run'], help: 'With --here: what is not pushed goes along', set: (args) => { args.isSent = true } },
  { names: ['--push'], of: ['run'], help: 'With --here: push the commits of the branch first', set: (args) => { args.isPushed = true } },
  { names: ['--without-changes'], of: ['run'], help: 'With --here: what is not pushed stays here', set: (args) => { args.isWithout = true } },
  { names: ['--workspace'], value: 'id', of: ['run'], help: 'In this workspace; its id stands in its address in the app', set: (args, value) => {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new UsageError(`"${value}" is no id of a workspace. It stands in the address of the workspace in the app.`)
    args.workspace = value.toLowerCase()
  } },
  { names: ['--mode'], value: 'plan|manual|auto', of: ['run'], help: 'What the thread may do without asking', set: (args, value) => {
    const mode = MODES[value.toLowerCase() as keyof typeof MODES]
    if (!mode) throw new UsageError(`A thread in the cloud takes the modes plan, manual and auto, not "${value}".`)
    args.mode = mode
  } },
  { names: ['--max-cost'], value: 'US dollars', of: ['run'], help: 'Stop when it has cost so much', set: (args, value) => { args.budgetUsd = amount('--max-cost', value) } },
  { names: ['--pull-request'], of: ['run'], help: 'Open a pull request when it is done, as it does without a word', set: (args) => { args.isPullRequest = true } },
  { names: ['--no-pull-request'], of: ['run'], help: 'Open none: the changes stay on its branch', set: (args) => { args.isPullRequest = false } },
  { names: ['--title'], value: 'name', of: ['run'], help: 'Its name; without one the beginning of the task', set: (args, value) => { args.title = value } },
  { names: ['--context'], value: 'file', of: ['run'], help: 'A text to read, such as the end of a log; can be written several times', set: (args, value) => { args.context.push(value) } },
  { names: ['--key'], value: 'text', of: ['run'], help: 'The same key starts one thread, however often this is run', set: (args, value) => { args.key = value } },
  { names: ['--watch'], of: ['run'], help: 'Stay until it has ended', set: (args) => { args.isWatched = true } },
  { names: ['--no-input'], of: ['run', 'send'], help: 'Do not read the pipe', set: (args) => { args.hasNoInput = true } },
  { names: ['--wait-for-answers'], of: ['run', 'watch'], help: 'Without a terminal: wait until somebody answers in the app', set: (args) => { args.isWaiting = true } },
  { names: ['--state'], value: 'names', of: ['list'], help: `Only these, with commas: ${STATES.join(', ')}`, set: (args, value) => {
    const states = value.toLowerCase().split(',').map((one) => one.trim().replaceAll('-', '_')).filter(Boolean)
    const unknown = states.find((one) => !(STATES as readonly string[]).includes(one))
    if (unknown !== undefined || !states.length) throw new UsageError(`There is no state "${unknown ?? value}". There are: ${STATES.join(', ')}.`)
    args.state = states
  } },
  { names: ['--limit'], value: 'number', of: ['list', 'logs'], help: 'At most so many, the newest', set: (args, value) => { args.limit = whole('--limit', value) } },
  { names: ['--everyone'], of: ['list'], help: 'Also the threads of others that you may see', set: (args) => { args.isEveryone = true } },
  { names: ['--answer'], of: ['send'], help: 'It is the answer to the question of the thread, and nothing else', set: (args) => { args.isAnswer = true } },
  { names: ['--stat'], of: ['diff'], help: 'Only the files, with their number of lines', set: (args) => { args.isStat = true } },
  { names: ['--check'], of: ['apply'], help: 'Only say what would happen', set: (args) => { args.isCheck = true } },
  { names: ['-i', '--identity'], value: 'file', of: ['ssh', 'ssh-config', 'ssh-line'], help: 'An SSH key of your own, when the organisation allows it', set: (args, value) => { args.identity = value } },
  { names: ['--remove'], of: ['ssh-config'], help: 'Take away what it wrote', set: (args) => { args.isRemove = true } },
  { names: ['--org'], value: 'name', help: 'The organisation, by its short name; NEXGILE_ORG does the same', set: (args, value) => { args.org = value } },
  { names: ['-C', '--folder'], value: 'path', help: 'In this folder', set: (args, value) => { args.folder = value } },
  { names: ['--json'], help: 'JSON instead of text', set: (args) => { args.isJson = true } },
  { names: ['-h', '--help'], help: 'This page', set: (args) => { args.command = 'help' } },
]

export function parseCloudArgs(argv: string[]): CloudArgs {
  const args: CloudArgs = {
    command: 'help', rest: [], behind: 0, isJson: false, isHere: false, isWatched: false, isPushed: false, isSent: false, isWithout: false, context: [], hasNoInput: false,
    isWaiting: false, isEveryone: false, isAnswer: false, isStat: false, isCheck: false, isRemove: false,
  }
  const words: string[] = []
  const used: Flag[] = []
  let isWords = false
  let before = 0
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!
    if (isWords || !word.startsWith('-') || word === '-') { words.push(word); continue }
    if (word === '--') { isWords = true; before = words.length; continue }
    const [name = '', joined] = word.startsWith('--') && word.includes('=') ? [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)] : [word]
    const flag = FLAGS.find((one) => one.names.includes(name))
    if (!flag) {
      const close = near(name, FLAGS.flatMap((one) => one.names))
      throw new UsageError(`nexgile cloud has no option ${name}.${close ? ` Did you mean ${close}?` : ''} nexgile cloud --help shows them all.`)
    }
    used.push(flag)
    if (!flag.value) {
      if (joined !== undefined) throw new UsageError(`${name} takes no value.`)
      flag.set(args, '')
      continue
    }
    const value = joined ?? argv[++i]
    if (value === undefined || value === '') throw new UsageError(`${name} needs a value: ${name} <${flag.value}>.`)
    flag.set(args, value)
  }
  const [first, ...rest] = words
  if (used.some((flag) => flag.names.includes('--help')) || first === undefined) return { ...args, command: 'help' }
  const command = [...CLOUD_COMMANDS, ...OWN_COMMANDS].find((one) => one === first)
  if (!command) {
    const close = near(first, [...CLOUD_COMMANDS])
    throw new UsageError(`There is no command nexgile cloud ${first}.${close ? ` Did you mean nexgile cloud ${close}?` : ''} nexgile cloud --help shows them all.`)
  }
  const wrong = used.find((flag) => flag.of && !flag.of.includes(command))
  if (wrong) throw new UsageError(`${wrong.names.at(-1)!} goes with nexgile cloud ${wrong.of!.filter((one) => one !== 'ssh-line').join(' and ')}.`)
  return { ...args, command, rest, behind: before > 0 ? words.length - before : 0 }
}

const nameOf = (flag: Flag): string => `${flag.names.join(', ')}${flag.value ? ` <${flag.value}>` : ''}`

export function cloudHelp(): string {
  const left = Math.max(...FLAGS.map((flag) => nameOf(flag).length)) + 2
  const rows = (flags: readonly Flag[]) => flags.map((flag) => `  ${nameOf(flag).padEnd(left)}${flag.help}`)
  return [
    'nexgile cloud: threads in Nexgile Cloud, which go on when this computer is off, and its workspaces in the terminal and the editor of this computer.',
    '',
    'nexgile cloud run "task" --here           Start one with the repository of this folder',
    'nexgile cloud run "task" --repo owner/name [--branch name]',
    'nexgile cloud list                        Your threads',
    'nexgile cloud watch <thread>              Follow one, and answer what it asks',
    'nexgile cloud send <thread> "message"     Answer its question, or give it more work',
    'nexgile cloud stop <thread>               Stop it',
    'nexgile cloud open <thread>               Open it in the browser',
    'nexgile cloud diff <thread>               What it changed, as git apply takes it',
    'nexgile cloud apply <thread>              Bring its change into this folder',
    'nexgile cloud logs <thread>               Everything that was written and done in it',
    '',
    'nexgile cloud ssh [workspace]             A shell in a workspace; -- npm test behind it runs one command',
    'nexgile cloud forward [workspace] 5432    A port of a workspace as localhost:5432; 15432:5432 takes another one here',
    'nexgile cloud ssh-config                  ssh, scp, rsync and your editor know each workspace as <workspace>.nexgile',
    '',
    'A thread is named by the first characters of its id, four or more. A workspace is named as in the app, and without a name it is the one that has the repository',
    'of this folder, or your only one.',
    '',
    'For run',
    ...rows(FLAGS.filter((flag) => flag.of?.includes('run'))),
    '',
    'For the others',
    ...rows(FLAGS.filter((flag) => flag.of && !flag.of.includes('run'))),
    '',
    'For all of them',
    ...rows(FLAGS.filter((flag) => !flag.of)),
    '',
    'What it ends with: 0 done · 1 failed · 2 wrong call · 3 the budget of the thread is spent · 4 the thread waits for a person, and nobody is here · 130 stopped',
    '',
    'Sign in once with nexgile login cloud. A build server uses a token instead: NEXGILE_TOKEN with NEXGILE_API, the address of the app.',
    'The guides: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/terminal/cloud.md',
    '            https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/ssh.md',
  ].join('\n')
}
