/**
 * CLI-7: folders of the own computer in the chats of a workspace in the cloud (docs/desktop/share-a-folder.md).
 *
 * The tools `computer_*` go to the host (`SessionManager.setComputersHost`; the cloud runner), which asks the platform, and that passes them on to the desktop app of
 * the person. What a chat may do there is decided at the computer; here it is only made sure whose chat it is:
 *
 * - **Only the person's own chats.** The chat was begun by the person, and what it works on now they wrote themselves: not another member of the workspace, not a
 *   token of the organisation, and nothing that a schedule, an automation, a project or an address from outside started. A chat that such a chat made for a part
 *   of the work is the person's too.
 * - **What was read** is kept in the chat's data folder, so that the other tools can open it. Which content of a file the chat knows goes along with a change: with
 *   another one there, nothing is written.
 * - **A call is one call**, however often its line breaks: the host sends the same number again.
 * - The chat says when a call waits for a yes at the computer. A Stop of the person stops the call there too.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Message } from '@nexgile/core/types'
import type { ComputerDo, ComputerNoSaid, ComputerSaid } from '@nexgile/platform-client/computer-line'
import type { RunnerComputer } from '@nexgile/platform-client/internal'
import { COMPUTER_LIMITS } from '@nexgile/platform-client/schemas/computers'
import { cleanupSessionScopedTools, isSpecsAgentSession, isThreadSession } from '@nexgile/shared/agent'
import { type ComputerNotAsked, type ComputerTool, type ComputerWithFolders, computerNames, foldersText, listText, NO_COMPUTER, NOT_ASKED, noText, notTheirChat, readText, runText, searchText, writeText } from '@nexgile/shared/computers'
import { areComputersOffered, offerComputers } from '@nexgile/shared/computers/offered'
import { generateMessageId } from '@nexgile/shared/protocol'
import { getSessionDataPath, getSessionPath } from '@nexgile/shared/sessions'
import { ComputerRefusal, LocalFiles } from '../../local-folders/files'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'
import { translated } from './project-usage'
import { sessionLog } from './runtime'
import { gitPersonOf } from './turn-persons'
import { mustNotLeadOut } from '@nexgile/shared/agent/project-files'

export interface ComputerAsk {
  /** The same for a call that is sent once more. */
  id: string
  personId: string
  chatOwnerId: string
  computerId: string
  sessionId: string
  chat: string
  what: ComputerDo
  content?: Buffer
}
export type ComputerAnswer = { said: ComputerSaid; content: Buffer | null } | { no: ComputerNoSaid } | { notAsked: ComputerNotAsked }
export interface ComputersHost {
  /** The computers whose person lets the cloud use a folder now. `isQuick`: from memory when it was asked a moment ago. Never throws. */
  see(personId: string, o?: { isQuick?: boolean }): Promise<readonly RunnerComputer[] | 'off' | 'unreachable'>
  /** Waits as long as it takes, `waits` says that a person at the computer is asked, and that they answered, and `signal` stops it there. Never throws. */
  ask(call: ComputerAsk, o: { signal: AbortSignal; waits(isAsked: boolean): void }): Promise<ComputerAnswer>
}

type Of = (sessionId: string) => ManagedSession | undefined

/** Whose chat it is, when it is one that a person began and nothing else did; for a part of the work that a chat gave away, whose that one is. */
export function computerOwnerOf(managed: ManagedSession, of: Of): string | null {
  let one: ManagedSession = managed
  for (let depth = 0; depth < 20; depth++) {
    const { work } = one
    if (one.triggeredBy || one.taskRunId || one.taskSlug || isThreadSession(one.id) || isSpecsAgentSession(one.id)) return null
    if (work && (work.kind !== 'chat' || work.askedBy || work.from?.some(from => !from.startsWith('person:')))) return null
    const above = one.parentSessionId ? of(one.parentSessionId) : undefined
    if (one.parentSessionId && !above) return null
    if (!above) return one.startedBy ?? null
    one = above
  }
  return null
}

/** The person whose computers a call may use now; or whose chat it is, when it is somebody else who asks. */
function whose(managed: ManagedSession, of: Of): { person: string } | { owner: string | null } {
  const owner = computerOwnerOf(managed, of)
  const asks = gitPersonOf(managed)
  return owner && asks.kind === 'person' && asks.id === owner ? { person: owner } : { owner }
}

/** Asks before the agent of a turn is made ready, so that its tools have `computer_*` from the first turn on. Never throws. */
export async function lookForComputers(host: ComputersHost | null, managed: ManagedSession, of: Of): Promise<void> {
  if (!host) return
  const by = whose(managed, of)
  // Somebody else writes in the chat: its tools stay as they are, and say whose computer it is
  if (!('person' in by) && by.owner) return
  const seen = 'person' in by ? await host.see(by.person, { isQuick: true }).catch(() => 'unreachable' as const) : []
  if (seen === 'unreachable') return
  if (offerComputers(managed.id, seen !== 'off' && seen.length > 0)) cleanupSessionScopedTools(managed.id)
}

const running = new Map<string, Set<AbortController>>()
/** What a chat asks of a computer at the moment is stopped, at the computer too. */
export function stopComputerCalls(sessionId: string): void {
  for (const call of running.get(sessionId) ?? []) call.abort()
}

/** Which content of the files of a computer each chat knows, by the computer and the path. After a restart it has to read again before it changes something. */
const known = new WeakMap<ManagedSession, Map<string, string>>()
const knownBy = (managed: ManagedSession): Map<string, string> => {
  const there = known.get(managed) ?? new Map<string, string>()
  known.set(managed, there)
  return there
}
const fileKey = (computerId: string, path: string): string => `${computerId} ${path}`

const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() !== '' && value.length <= max ? value : undefined)
const count = (value: unknown, max: number): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.min(Math.floor(value), max) : undefined)

/** The answer of a tool. What it cannot give it says in words. */
export async function answerComputers(host: ComputersHost | null, managed: ManagedSession, tool: string, args: Record<string, unknown>, { of, say, keep }: {
  of: Of
  say(words: string, notice: ComputerNotice): void
  /** The chat as it is now is on the disk. */
  keep(): Promise<void>
}): Promise<string> {
  if (!host) return NO_COMPUTER
  const by = whose(managed, of)
  if (!('person' in by)) return notTheirChat(by.owner && areComputersOffered(managed.id) ? nameOf(managed, by.owner) : null)
  const seen = await host.see(by.person)
  if (typeof seen === 'string') return NOT_ASKED[seen]
  if (seen.length === 0) return NO_COMPUTER

  const stop = new AbortController()
  const mine = running.get(managed.id) ?? new Set()
  running.set(managed.id, mine.add(stop))
  const ask = async (computer: RunnerComputer, what: ComputerDo, content?: Buffer): Promise<ComputerAnswer> => {
    // When the runner is killed while the computer does it, the chat still knows that it began, and the agent does not take the message for an unread one and ask again
    if (what.do === 'write' || what.do === 'run') await keep().catch((error: unknown) => sessionLog.warn(`Session ${managed.id}: could not be written before a computer was asked: ${error instanceof Error ? error.message : String(error)}`))
    let isAsking = false
    return host.ask({
      id: randomUUID(), personId: by.person, chatOwnerId: by.person, computerId: computer.id, sessionId: managed.id, chat: (managed.name ?? '').slice(0, 300), what, ...(content ? { content } : {}),
    }, {
      signal: stop.signal,
      waits: (isAsked) => {
        if (isAsked === isAsking) return
        isAsking = isAsked
        say(noticeOf(isAsked ? what.do : 'answered', computer.name), isAsked ? 'computer_waits' : 'computer_answered')
      },
    })
  }
  try {
    return await answer(managed, seen, tool as ComputerTool, args, ask)
  } finally {
    mine.delete(stop)
    if (mine.size === 0) running.delete(managed.id)
  }
}

type Ask = (computer: RunnerComputer, what: ComputerDo, content?: Buffer) => Promise<ComputerAnswer>

async function answer(managed: ManagedSession, all: readonly RunnerComputer[], tool: ComputerTool, args: Record<string, unknown>, ask: Ask): Promise<string> {
  const names = computerNames(all)
  if (tool === 'computer_folders') {
    const seen = await Promise.all(all.map(async (computer): Promise<ComputerWithFolders> => {
      const came = computer.isThere ? await ask(computer, { do: 'folders' }) : { notAsked: 'away' as const }
      return { computer, name: names.get(computer.id)!, folders: 'said' in came && came.said.did === 'folders' ? came.said : null, why: 'said' in came ? undefined : whyNot(came) }
    }))
    return foldersText(seen, Date.now())
  }
  const wanted = text(args.computer, 200)?.trim().toLowerCase()
  const fitting = wanted === undefined ? all : all.filter(({ id }) => names.get(id)!.toLowerCase() === wanted)
  const [computer] = fitting.length === 1 ? fitting : fitting.filter(({ isThere }) => isThere)
  if (!computer && fitting.length > 0) return NOT_ASKED.away
  if (!computer || (wanted === undefined && fitting.filter(({ isThere }) => isThere).length > 1)) {
    return `Say which computer in "computer": ${all.map(({ id }) => `"${names.get(id)!}"`).join(', ')}. computer_folders has the folders of each.`
  }
  const what = await whatOf(managed, computer, tool, args)
  if (typeof what === 'string') return what
  const came = await ask(computer, what.what, what.content)
  if (!('said' in came)) return whyNot(came)
  const { said } = came
  const files = knownBy(managed)
  switch (said.did) {
    case 'folders': return ''
    case 'list': return listText(said)
    case 'search': return searchText(said, what.what.do === 'search' ? what.what.words : '')
    case 'run': return runText(said)
    case 'write':
      for (const path of [said.path, ...(what.what.do === 'write' ? [what.what.path] : [])]) files.set(fileKey(computer.id, path), said.version)
      return writeText(said)
    case 'read': {
      const content = came.content ?? Buffer.alloc(0)
      if (said.version) for (const path of [said.path, ...(what.what.do === 'read' ? [what.what.path] : [])]) files.set(fileKey(computer.id, path), said.version)
      if (said.lines) return readText(said, content.toString('utf8'), null)
      return readText(said, said.isText ? content.toString('utf8') : null, await keepCopy(managed, computer.id, said.path, content))
    }
  }
}

const whyNot = (came: Exclude<ComputerAnswer, { said: ComputerSaid }>): string => ('no' in came ? noText(came.no) : NOT_ASKED[came.notAsked])

/** What a tool asks of the computer; or what is wrong with its arguments. */
async function whatOf(managed: ManagedSession, computer: RunnerComputer, tool: ComputerTool, args: Record<string, unknown>): Promise<{ what: ComputerDo; content?: Buffer } | string> {
  const path = text(args.path, COMPUTER_LIMITS.pathChars)
  const PATH = 'Give the path on the computer, as computer_folders and computer_list have it.'
  switch (tool) {
    case 'computer_list': return path ? { what: { do: 'list', path } } : PATH
    case 'computer_read': {
      if (!path) return PATH
      const [from, lines] = [count(args.from_line, Number.MAX_SAFE_INTEGER), count(args.lines, 10_000)]
      return { what: { do: 'read', path, ...(from === undefined ? {} : { from }), ...(lines === undefined ? {} : { lines }) } }
    }
    case 'computer_search': {
      const words = text(args.words, 500)
      return words ? { what: { do: 'search', words, ...(path ? { path } : {}), where: args.names_only === true ? 'names' : 'both' } } : 'Give the words to look for, at most 500 characters.'
    }
    case 'computer_run': {
      const [command, folder] = [text(args.command, COMPUTER_LIMITS.commandChars), text(args.folder, COMPUTER_LIMITS.pathChars)]
      return command ? { what: { do: 'run', command, ...(folder ? { folder } : {}), seconds: count(args.seconds, COMPUTER_LIMITS.runSeconds) ?? 120 } } : `Give the command, at most ${COMPUTER_LIMITS.commandChars} characters.`
    }
    case 'computer_write': {
      if (!path) return PATH
      const from = text(args.from_file, COMPUTER_LIMITS.pathChars)
      if ((typeof args.content === 'string') === (from !== undefined)) return 'Give either the whole new content in "content", or a file of the workspace in "from_file".'
      let content: Buffer
      if (from === undefined) content = Buffer.from(args.content as string, 'utf8')
      else {
        const read = await ofWorkspace(managed, from)
        if (typeof read === 'string') return read
        content = read
      }
      if (content.length > COMPUTER_LIMITS.writeBytes) return `This is too large: at most ${COMPUTER_LIMITS.writeBytes / 1024 / 1024} MB go to a computer at once.`
      return { what: { do: 'write', path, expects: knownBy(managed).get(fileKey(computer.id, path)) ?? null, bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') }, content }
    }
    default: return `There is no tool ${String(tool)}.`
  }
}

/** A file of the chat's work: in its working folder or in its own folder, and by no other way. */
async function ofWorkspace(managed: ManagedSession, path: string): Promise<Buffer | string> {
  const own = getSessionPath(managed.workspace.rootPath, managed.id)
  const roots = [...new Set([managed.workingDirectory, own].filter(one => one !== undefined))]
  const folders = (await Promise.all(roots.map(async root => ({ path: root, real: await realpath(root).catch(() => null), write: false })))).filter((one): one is { path: string; real: string; write: boolean } => one.real !== null)
  try {
    return (await new LocalFiles({ folders, home: homedir(), places: [] }).read({ do: 'read', path: resolve(managed.workingDirectory ?? own, path) }, new AbortController().signal)).content
  } catch (error) {
    if (!(error instanceof ComputerRefusal)) throw error
    return error.why === 'outside' ? `${path} is not in the folder that you work in, so it is not sent.` : error.why === 'not_there' ? `There is no file ${path} in the workspace.` : `${path} cannot be sent: ${error.message}`
  }
}

/** The whole file for the other tools of the chat. Each file of a computer has its place, so the next reading takes the place of this one. */
async function keepCopy(managed: ManagedSession, computerId: string, path: string, content: Buffer): Promise<string | null> {
  const folder = join(getSessionDataPath(managed.workspace.rootPath, managed.id), 'computer', createHash('sha256').update(fileKey(computerId, path)).digest('hex').slice(0, 8))
  const name = nameOfCopy(path.split(/[\\/]/).at(-1) ?? '')
  try {
    mustNotLeadOut(join(folder, name))
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, name), content)
    return join(folder, name)
  } catch (error) {
    sessionLog.warn(`Session ${managed.id}: the copy of a file of a computer could not be kept: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

/** A name that every file system takes, with its ending: 200 emoji are 800 bytes. */
function nameOfCopy(name: string): string {
  // eslint-disable-next-line no-control-regex
  const plain = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
  if (/^[.\s]*$/.test(plain)) return 'file'
  const [, begin = plain, ending = ''] = /^(.*?)(\.[^.]{1,12})?$/su.exec(plain) ?? []
  let short = ''
  for (const letter of begin) {
    if (Buffer.byteLength(short + letter + ending) > 200) break
    short += letter
  }
  return short + ending
}

/** What the person is called in this chat. */
const nameOf = (managed: ManagedSession, id: string): string | null => managed.messages.findLast(({ author }) => author?.id === id)?.author?.name ?? null

/** What the chat says while a call waits for its person at the computer: a row of the step, which goes away with the answer (`turn-utils` of `@nexgile/ui`). */
export type ComputerNotice = 'computer_waits' | 'computer_answered'

function noticeOf(what: ComputerDo['do'] | 'answered', computer: string): string {
  if (what === 'answered') return translated('chat.computers.answered', `Answered at the computer “${computer}”`, { computer })
  return what === 'run' ? translated('chat.computers.waitsRun', `A command waits for a yes at the computer “${computer}”`, { computer })
    : translated('chat.computers.waitsWrite', `The change of a file waits for a yes at the computer “${computer}”`, { computer })
}

/** A line of the app in the chat, for the person. */
export function sayInChat(this: SessionManager, managed: ManagedSession, words: string, statusType: ComputerNotice): void {
  const notice: Message = { id: generateMessageId(), role: 'info', content: words, timestamp: this.monotonic(), infoLevel: 'info', statusType }
  managed.messages.push(notice)
  this.persistSession(managed)
  this.sendEvent({ type: 'info', sessionId: managed.id, message: words, level: 'info', statusType, timestamp: notice.timestamp }, managed.workspace.id)
}
