/**
 * Folders of a person's own computer, as the agent of a chat in the cloud hears of them (CLI-7, docs/desktop/share-a-folder.md): the words of the tools
 * `computer_folders`, `computer_list`, `computer_read`, `computer_search`, `computer_write` and `computer_run`. The chat's side is in server-core
 * `sessions/session-manager/computers.ts`, the way to the platform in the cloud runner's `computers.ts`.
 */
import type { ComputerNo, ComputerNoSaid, ComputerSaid } from '@nexgile/platform-client/computer-line'
import type { ComputerCallNo, RunnerComputer } from '@nexgile/platform-client/internal'
import { formatBytes } from '../utils/binary-detection.ts'

export const COMPUTER_TOOLS = ['computer_folders', 'computer_list', 'computer_read', 'computer_search', 'computer_write', 'computer_run'] as const
export type ComputerTool = (typeof COMPUTER_TOOLS)[number]

type Said<D extends ComputerSaid['did']> = Extract<ComputerSaid, { did: D }>
/** Beside what the platform says: nobody was there to ask, or the person stopped the chat. */
export type ComputerNotAsked = ComputerCallNo | 'unreachable' | 'stopped'

/** Names and paths are of a computer, not of this app: on one line, and without signs that turn the direction of a text round. */
const line = (value: string): string => value.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()

/** What the agent sees of a file at once; the rest is in the copy. */
export const COMPUTER_TEXT_CHARS = 60_000
export const NO_COMPUTER = 'No computer of this person lets the cloud use a folder now. They can change that in the desktop app, under Settings, Nexgile Cloud. Do not try again until they say that they did.'
/** `owner`: whose computer the chat uses, when somebody else asks. Of the folders it says nothing. */
export const notTheirChat = (owner: string | null): string => `${owner ? `The computer that this chat can use is ${line(owner)}'s, and it is used` : 'A computer is only used'} for what its owner writes themselves, in a chat that they began. So nothing was asked. Do not try it another way${owner ? `; tell the person that they can ask ${line(owner)}` : ''}.`

/** Why the platform passed nothing on, or lost it. */
export const NOT_ASKED: Record<ComputerNotAsked, string> = {
  none: 'There is no such computer. computer_folders has those that there are.',
  not_yours: notTheirChat(null),
  off: 'Computers of people are switched off for this organisation or for this workspace. Tell the person; do not try it another way.',
  over: 'The person stopped it, or its time is over, so this computer is not used any more. Tell them, and go on without it.',
  away: 'The computer does not answer: it sleeps, it has no network, or the app is closed. Nothing was done there. Go on with what does not need it, and tell the person.',
  lost: 'The line to the computer broke while it was under way, and it did not come back. Look whether it was done before you ask for it once more.',
  too_many: 'There are too many calls to this computer just now. Wait for the others, then try once more.',
  failed: 'It did not work, because of a mistake at the platform. Do not try the same again and again.',
  unreachable: 'The platform does not answer just now, so nothing was asked. Try again in a minute, or tell the person.',
  stopped: 'It was stopped.',
}

/** Why the computer did not do it. What it says itself (which rule, how large) comes after it. */
const NOS: Record<ComputerNo, string> = {
  outside: 'Refused: this is not in a folder that the person picked. computer_folders has those. Do not look for a way around it.',
  linked: 'Refused: the file has a second name somewhere else on the computer.',
  not_there: 'There is nothing at this path. List the folder to see what is there.',
  not_a_file: 'This is not a file.',
  not_a_folder: 'This is not a folder.',
  not_text: 'This is no text, so it has no lines. Read the whole file.',
  too_large: 'It is too large.',
  read_only: 'Refused: chats may only read in this folder. The person can change that in the desktop app.',
  no_commands: 'Refused: the person did not allow commands on this computer.',
  rule: 'Refused by a permission rule on the computer. Do not look for a way around it.',
  refused: 'The person said no at the computer. Do not ask for the same again; ask them in the chat what they want instead.',
  no_answer: 'Nobody answered at the computer in time, so it was not done. Tell the person that it waits for a yes there, and go on with something else.',
  changed: 'The file on the computer changed since you read it, so nothing was written. Read it again, and bring your change into what is there now.',
  exists: 'There is a file at this path already, and you did not read it, so nothing was written. Read it first if you want to change it, or take another name.',
  locked: 'Another program has the file open, so it could not be written. Tell the person to close it there.',
  no_room: 'There is no room on the disk of the computer.',
  no_sandbox: 'Refused: this computer cannot keep the command to the folders.',
  too_many: 'The computer has too much to do for chats just now. Wait for the others, then try once more.',
  stopped: 'It was stopped at the computer.',
  unknown: 'It was begun, and then the app on the computer ended. Nobody knows whether it was done: look before you ask for it once more.',
  failed: 'It did not work on the computer.',
}
export const noText = ({ why, words }: ComputerNoSaid): string => (words ? `${NOS[why]} ${words}` : NOS[why])

const SYSTEMS: Record<RunnerComputer['system'], string> = { macos: 'macOS', windows: 'Windows', linux: 'Linux' }

/** What the agent calls each computer: its name, with a number where a person has two of the same. */
export function computerNames(all: readonly Pick<RunnerComputer, 'id' | 'name'>[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const { id, name } of [...all].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const own = line(name)
    const taken = new Set([...names.values()].map((one) => one.toLowerCase()))
    let free = own
    for (let number = 2; taken.has(free.toLowerCase()); number++) free = `${own} (${number})`
    names.set(id, free)
  }
  return names
}

export interface ComputerWithFolders { computer: RunnerComputer; name: string; /** Null: it did not say. */ folders: Said<'folders'> | null; why?: string }

/** `computer_folders`. */
export function foldersText(all: readonly ComputerWithFolders[], now: number): string {
  if (all.length === 0) return NO_COMPUTER
  return all.map(({ computer, name, folders, why }) => {
    const hours = Math.max(0, (Date.parse(computer.until) - now) / 3_600_000)
    const left = hours < 1 ? 'less than an hour' : hours < 48 ? `about ${Math.round(hours)} hours` : `${Math.floor(hours / 24)} days`
    const head = `"${name}" (${SYSTEMS[computer.system]}), for ${left} more`
    if (!folders) return `${head}: ${why ?? NOT_ASKED.away}`
    return [
      `${head}:`,
      ...folders.folders.map(({ path, write, isGone }) => `- ${line(path)} (${isGone ? 'not there now: moved, or its drive is not connected' : write ? 'read and write' : 'read only'})`),
      folders.mayRun ? 'Commands: the person is asked at the computer before each one.' : 'Commands: not allowed.',
    ].join('\n')
  }).join('\n\n')
}

const day = (at: string): string => at.slice(0, 16).replace('T', ' ')

/** `computer_list`. */
export function listText({ path, entries, isMore }: Said<'list'>): string {
  if (entries.length === 0) return `${line(path)} is empty.`
  const lines = entries.map(({ name, kind, bytes, changedAt }) => {
    const about = [kind === 'file' ? (bytes === undefined ? 'file' : formatBytes(bytes)) : kind === 'link' ? 'a link, which is not followed' : kind, ...(changedAt ? [day(changedAt)] : [])]
    return `- ${line(name)}${kind === 'folder' ? '/' : ''} (${about.join(', ')})`
  })
  return `${line(path)}:\n${lines.join('\n')}${isMore ? '\nThere are more. Search for a name to find the others.' : ''}`
}

/** `computer_search`. */
export function searchText({ matches, isMore, looked }: Said<'search'>, words: string): string {
  if (matches.length === 0) return `Nothing has "${line(words)}" in ${looked} files${isMore ? ', and there are more that were not looked at: name a folder to look there' : ''}.`
  const lines = matches.map(({ path, line: at, text }) => `- ${line(path)}${at === undefined ? '' : `:${at}`}${text === undefined ? '' : `  ${text.trim()}`}`)
  return `${lines.join('\n')}${isMore ? '\nThere are more. Take other words, or name a folder.' : ''}`
}

/** `computer_read`. `copy`: where the whole file is in the workspace. */
export function readText(said: Said<'read'>, content: string | null, copy: string | null): string {
  const head = `${line(said.path)} (${formatBytes(said.bytes)}, changed ${day(said.changedAt)})`
  if (content === null) return !copy ? `${head} is no text, and the copy of it could not be kept in the workspace. Look whether its disk is full.` : `${head} is no text. A copy is at ${copy}: open that one with your usual tools. Changing the copy changes nothing on the computer; computer_write with from_file does.`
  if (said.lines) {
    const { from, count, isMore } = said.lines
    if (count === 0) return `${head} ends before line ${from}.`
    return `${head}, lines ${from} to ${from + count - 1}${isMore ? ', and there are more' : ''}:\n${cut(content, null)}`
  }
  return `${head}${copy ? `, with a copy at ${copy}` : ''}:\n${content === '' ? '(empty)' : cut(content, copy)}`
}
const cut = (content: string, copy: string | null): string => (content.length <= COMPUTER_TEXT_CHARS ? content
  : `${content.slice(0, COMPUTER_TEXT_CHARS)}\n… This is the beginning. ${copy ? 'The whole text is in the copy.' : 'Ask for fewer lines.'}`)

/** `computer_write`. */
export const writeText = ({ path, bytes, isNew }: Said<'write'>): string => `${isNew ? 'Made' : 'Changed'} ${line(path)} on the computer (${formatBytes(bytes)}).`

/** `computer_run`. */
export function runText({ exitCode, output, isCut, ms, isSandboxed, isTimedOut }: Said<'run'>): string {
  const how = isTimedOut ? 'It took too long and was ended.' : exitCode === null ? 'It was ended by a signal.' : `It ended with ${exitCode}.`
  return [
    `${how} (${(ms / 1000).toFixed(1)} s${isSandboxed ? ', kept to the folders' : ''})`,
    ...(output.trim() === '' ? ['It wrote nothing.'] : [output.trimEnd()]),
    ...(isCut ? ['The middle was left out, because it was too long.'] : []),
  ].join('\n')
}
