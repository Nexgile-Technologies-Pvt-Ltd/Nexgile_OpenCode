/** `nexgile cloud run`: starts a thread, with the repository of this folder when it is asked to, and with what of it is at no host yet. */
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { StartedCoworkThread } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { gitLine } from '@nexgile/server-core/chat-moves/git-call'
import { UsageError } from '../args'
import { FailedError } from '../exit-codes'
import { clean } from '../screen/text'
import type { CloudArgs } from './args'
import { surely, type CloudClient, type Input } from './client'
import { notPushed, packChanges, push, remotesOf, standOf, type NotPushed, type SentChanges, type Stand } from './folder'
import { targetOf, type Choose, type Target } from './where'

/** As the API takes them (docs/cloud/api-threads.md). */
const MOST_TASK = 50_000
const MOST_CONTEXT = 100_000

/** What a person at the terminal is asked on the way; null: nobody sits here. */
export interface RunAsking {
  choose: Choose
  /** Yes, unless they say no; null: they went away. `fact` is what the question is about. */
  confirm: (fact: string, question: string) => Promise<boolean | null>
}

export interface RunOptions {
  cloud: CloudClient
  args: CloudArgs
  folder: string
  org: string | undefined
  /** What came through the pipe */
  input: string
  asking: RunAsking | null
  /** Words on the way, which are no answer */
  say: (line: string) => void
}

const many = (count: number, one: string, more = `${one}s`): string => `${count} ${count === 1 ? one : more}`

function listed(files: string[], most = 8): string {
  return [...files.slice(0, most).map((file) => `  ${clean(file)}`), ...(files.length > most ? [`  … and ${files.length - most} more`] : [])].join('\n')
}

/** What becomes of the work that the host does not have. */
async function decide({ args, asking, say }: RunOptions, { commits, files }: NotPushed, { branch }: Stand): Promise<{ isPushed: boolean; isSent: boolean }> {
  const isOpen = (commits > 0 && !args.isPushed && !args.isSent) || (files.length > 0 && !args.isSent)
  if (!isOpen || args.isWithout) return { isPushed: args.isPushed && commits > 0, isSent: args.isSent }
  const what = [commits ? `${many(commits, 'commit')}${branch === null ? '' : ` of ${clean(branch)}`}` : '', files.length ? many(files.length, 'changed file') : ''].filter(Boolean).join(' and ')
  const are = commits + files.length === 1 ? 'is' : 'are'
  if (!asking) throw new UsageError(`${what} ${are} not pushed. Say what becomes of ${commits + files.length === 1 ? 'it' : 'them'}: --send-changes, ${commits && !args.isPushed ? '--push, ' : ''}or --without-changes.`)
  if (files.length) say(listed(files))
  if (!commits || args.isPushed) {
    const isWanted = await asking.confirm(`${what} ${are} not pushed.`, `Send ${commits + files.length === 1 ? 'it' : 'them'} along?`)
    if (isWanted === null) throw new FailedError('Nothing was started.')
    return { isPushed: args.isPushed && commits > 0, isSent: isWanted }
  }
  const options = ['Send along what is not pushed', ...(branch === null ? [] : [`Push the commits${files.length ? ', and send the changed files along' : ''}`]), 'Start without it']
  const at = await asking.choose(`${what} ${are} not pushed.`, options)
  if (at === null) throw new FailedError('Nothing was started.')
  const isPushed = branch !== null && at === 1
  return { isPushed, isSent: at === 0 || (isPushed && files.length > 0) }
}

async function fromFolder(options: RunOptions, stand: Stand, target: Target): Promise<{ baseBranch?: string; changes?: SentChanges }> {
  const { args, say } = options
  const { remote, usual } = target
  if (!remote) throw new FailedError('This folder knows no Git host. Add the one of its repository with git remote add origin <address>, and push.')
  let now = await notPushed(stand, remote.name, usual)
  const { isPushed, isSent } = await decide(options, now, stand)
  if (isPushed) {
    await push(stand, remote.name, say)
    now = await notPushed(stand, remote.name, usual)
  }
  if (isSent && now.left.length) say(`These stay here:\n${now.left.slice(0, 20).map(({ path, why }) => `  ${clean(path)}: ${why}`).join('\n')}${now.left.length > 20 ? `\n  … and ${now.left.length - 20} more` : ''}`)
  const changes = isSent && (now.files.length || now.commits) ? await packChanges(stand, now) : null
  const branch = now.branch ?? usual ?? undefined
  if (!changes && branch !== undefined) {
    if (now.isBehind || (now.base === null)) say(`The thread begins with ${clean(branch)} as it is at the host, which is not what this folder holds.`)
    else if (now.commits || now.files.length) say(`The thread begins with ${clean(branch)} as it is at the host. What is not pushed stays here.`)
  }
  return { ...(branch === undefined ? {} : { baseBranch: branch }), ...(changes ? { changes } : {}) }
}

async function contextOf(files: string[]): Promise<Array<{ title: string; text: string }>> {
  return Promise.all(files.map(async (file) => {
    const bytes = await readFile(file).catch(() => { throw new UsageError(`The file ${clean(file)} cannot be read.`) })
    const text = new TextDecoder().decode(bytes)
    if (bytes.subarray(0, 8_000).includes(0)) throw new UsageError(`${clean(file)} is no text.`)
    if (!text.trim()) throw new UsageError(`${clean(file)} is empty.`)
    // The end of a log says what went wrong
    return { title: clean(basename(file)).slice(0, 200), text: text.length > MOST_CONTEXT ? text.slice(-MOST_CONTEXT) : text }
  }))
}

export async function run(options: RunOptions): Promise<{ target: Target; thread: StartedCoworkThread }> {
  const { cloud, args, folder, org, input, asking } = options
  const words = args.rest.join(' ').trim()
  const piped = input.trim()
  const task = words || piped
  if (!task) throw new UsageError('What is the thread to do? nexgile cloud run "task" --here')
  if (task.length > MOST_TASK) throw new UsageError(`The task has ${task.length.toLocaleString('en')} signs, and at most ${MOST_TASK.toLocaleString('en')} are taken. Put what it is about into a file, and give that with --context.`)
  if (!args.isHere && args.repo === undefined && args.workspace === undefined) throw new UsageError('Where? --here takes the repository of this folder, and --repo owner/name another one.')
  if (args.isHere && args.branch !== undefined) throw new UsageError('--here takes the branch of this folder. Leave out one of --here and --branch.')
  if (!args.isHere && (args.isPushed || args.isSent || args.isWithout)) throw new UsageError('--push, --send-changes and --without-changes go with --here.')
  if (args.isWithout && (args.isSent || args.isPushed)) throw new UsageError('--without-changes goes with neither --push nor --send-changes.')

  const context = await contextOf(args.context)
  // With words on the command line the pipe is what they are about
  if (words && piped) context.push({ title: 'What came through the pipe', text: input.length > MOST_CONTEXT ? input.slice(-MOST_CONTEXT) : input })
  const stand = args.isHere ? await standOf(folder) : null
  const remotes = stand ? await remotesOf(stand.place.root, stand.branch) : []
  if (stand && !remotes.length && args.repo === undefined) {
    throw new FailedError((await gitLine(stand.place.root, ['remote'])) ? 'The address of this repository cannot be read.' : 'This repository is at no Git host yet. Push it to one that your organisation has connected, or name one with --repo owner/name.')
  }
  const target = await targetOf(cloud, { ...(org === undefined ? {} : { org }), ...(args.repo === undefined ? {} : { repo: args.repo }), remotes, ...(args.workspace === undefined ? {} : { workspaceId: args.workspace }), choose: asking?.choose ?? null })
  const fromHere = stand ? await fromFolder(options, stand, target) : {}
  const body: Input<'threads.start'>['body'] = {
    task,
    ...(target.repository === null ? {} : { repository: target.repository }),
    ...(args.workspace === undefined ? {} : { workspaceId: args.workspace }),
    ...(args.branch === undefined ? {} : { baseBranch: args.branch }),
    ...fromHere,
    ...(args.title === undefined ? {} : { title: args.title }),
    ...(args.mode === undefined ? {} : { permissionMode: args.mode }),
    ...(args.budgetUsd === undefined ? {} : { budgetUsd: args.budgetUsd }),
    ...(args.isPullRequest === undefined ? {} : { openPullRequest: args.isPullRequest }),
    ...(context.length ? { context } : {}),
  }
  // A cut line must not start a second thread: the key stays the same for every try
  const key = args.key ?? crypto.randomUUID()
  const thread = await surely(() => cloud.call('threads.start', { params: { orgId: target.organisation.id }, body }, key))
  return { target, thread }
}
