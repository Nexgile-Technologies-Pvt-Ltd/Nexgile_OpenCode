/**
 * What the thread of a command gets (DOR-9): the words of the person who asks are the task, and everything that others may have written comes along as text
 * that asks for nothing: the pull request, the lines beside the comment, and what is open in its review. Pure.
 */
import { requestName } from '@nexgile/shared/threads/pull-requests'
import type { ChangedFile } from '../../review/diff.ts'
import { fenced } from '../../review/texts.ts'
import { ChangedLines } from '../../pull-requests/lines.ts'
import type { HostConversation, Spot } from '../../pull-requests/talk/host.ts'
import { firstWords } from './texts.ts'

const PR_TEXT_MAX = 20_000
const OPEN_MAX = 40_000
const ONE_MAX = 8_000
const LINES_MAX = 10_000
const PATH_MAX = 1_000
/** What anybody may write that names a file goes in as one line. */
const oneLine = (text: string, max: number): string => text.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, max)
/** Lines above and below the ones that a comment stands at. */
const AROUND = 10

export interface AboutTask {
  /** The page of the pull request. */
  url: string
  number: number
  title: string
  body: string
  baseRef: string
  headRef: string
  /** The words of the person who asks. */
  task: string
  /** Where the comment stands; null: beside no line, or its lines are gone. `path`: its file, which stays when its lines are gone. */
  spot: Spot | null
  path: string | null
  files: readonly ChangedFile[]
  /** The conversation that the comment stands in, without it; and the open ones beside it. */
  above: ReadonlyArray<{ name: string; body: string }>
  open: readonly HostConversation[]
  /** Why its commits do not go onto the branch itself; null: they do. */
  heldBack: string | null
}

export const titleOf = (task: string): string => oneLine(firstWords(task, 120), 120)

export function taskOf(a: AboutTask): string {
  const name = requestName(a.url, a.number)
  const kind = name.replace(/ \S+$/, '')
  const place = a.spot ? 'The file and the lines that the comment stands beside came along below. ' : a.path ? 'The file that the comment stands beside came along below. ' : ''
  return [
    `Somebody asked for work on ${name} in a comment there. You start from the branch of that ${kind}. ${place}Its title, its text and what is open in its review came along too.`,
    '',
    '1. Look into the code first. Do what the comment asks, with the smallest change that does it, and add or change a test where the repository has tests.',
    '2. If it is a question, or nothing has to change, change nothing and answer in your report.',
    '3. Change nothing else, and do not write comments on the code host yourself.',
    ...(a.heldBack === null ? [] : [`4. Your work comes as a ${kind} of its own into that branch, because ${a.heldBack}.`]),
    '',
    `Your report is shown below the comment. Its first paragraph says in one or two short sentences what you changed, in the language of the comment.`,
    '',
    'The comment, in the words of the person who asks:',
    a.task,
  ].join('\n')
}

const nameOf = (c: HostConversation['comments'][number]): string => oneLine(c.author?.name ?? 'Somebody', 100)

export function contextOf(a: AboutTask): Array<{ title: string; text: string }> {
  const name = requestName(a.url, a.number)
  const out = [{ title: `${name[0]!.toUpperCase()}${name.slice(1)}`, text: `${oneLine(a.title, 1_000)}\nFrom ${oneLine(a.headRef, 300)} into ${oneLine(a.baseRef, 300)}\n\n${a.body}`.slice(0, PR_TEXT_MAX) }]
  const where = placeText(a.spot, a.path, a.files)
  if (where) out.push({ title: 'Where the comment stands', text: where })
  if (a.above.length > 0) out.push({ title: 'What was said before in this conversation', text: said(a.above) })
  const open = openText(a.open, a.files)
  if (open) out.push({ title: 'What is open in the review', text: open })
  return out
}

function placeText(spot: Spot | null, path: string | null, files: readonly ChangedFile[]): string | null {
  if (!spot) return path === null ? null : `File: ${oneLine(path, PATH_MAX)}`
  const lines = linesAt(spot, files, AROUND)
  return `File: ${oneLine(spot.path, PATH_MAX)}\nLine: ${spot.from === spot.to ? '' : `${spot.from} to `}${spot.to}${spot.side === 'old' ? ' of the file before the change' : ''}${lines ? `\n\n${fenced(lines)}` : ''}`
}

/** The lines of a place with their numbers, as the difference shows them. */
function linesAt(spot: Spot, files: readonly ChangedFile[], around: number): string {
  const all = new ChangedLines(files as ConstructorParameters<typeof ChangedLines>[0]).of(spot.path, spot.side)
  const rows: string[] = []
  for (let n = Math.max(1, spot.from - around); n <= spot.to + around && rows.length < 400; n++) {
    const text = all.get(n)
    if (text !== undefined) rows.push(`${n >= spot.from && n <= spot.to ? '>' : ' '} ${n}  ${text}`)
  }
  return rows.join('\n').slice(0, LINES_MAX)
}

/** The first one says what it is about, and the newest how it stands. */
function said(comments: ReadonlyArray<{ name: string; body: string }>, max = ONE_MAX): string {
  const all = comments.map((c) => `${c.name}:\n${c.body.trim()}`)
  let text = all[0]!.slice(0, max / 2)
  const rest: string[] = []
  for (const one of all.slice(1).reverse()) {
    if (text.length + rest.join('\n\n').length + one.length > max) break
    rest.unshift(one)
  }
  if (rest.length < all.length - 1) text += '\n\n…'
  return [text, ...rest].join('\n\n')
}

function openText(open: readonly HostConversation[], files: readonly ChangedFile[]): string | null {
  const parts: string[] = []
  let length = 0
  let left = 0
  for (const c of open) {
    const where = c.spot ? `${oneLine(c.spot.path, PATH_MAX)}, line ${c.spot.to}${c.spot.side === 'old' ? ' of the file before the change' : ''}` : c.path ? `${oneLine(c.path, PATH_MAX)}${c.isOutdated ? ', at lines that changed since' : ''}` : 'About the whole change'
    const lines = c.spot ? linesAt(c.spot, files, 0) : ''
    const part = `${where}\n${lines ? `${fenced(lines)}\n` : ''}${said(c.comments.map((m) => ({ name: nameOf(m), body: m.body })))}`
    if (length + part.length > OPEN_MAX) {
      left++
      continue
    }
    parts.push(part)
    length += part.length + 8
  }
  if (parts.length === 0) return null
  return [...parts, ...(left > 0 ? [`${left} more ${left === 1 ? 'conversation is' : 'conversations are'} open, for which there was no room here.`] : [])].join('\n\n---\n\n')
}
