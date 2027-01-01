/**
 * What Nexgile answers to a command in a comment (DOR-9). Pure.
 *
 * One comment for each command, that changes with its thread: a few words how it stands, and what came of it. What an agent wrote reaches the page as plain
 * text (review/texts.ts): no link, no picture, nobody is called, and nothing is a command of the host. On a public repository everybody reads the answer, and
 * an agent can know more than the repository, so nothing that it wrote stands there: only how the work stands, and its commit or pull request.
 */
import { requestNumber } from '@nexgile/shared/threads/pull-requests'
import type { HostWords } from '../../review/hosts/words.ts'
import { plainText } from '../../review/texts.ts'
import { commitPage } from '../../specs/repo-sync/host-pages.ts'
import type { ThreadRow } from '../threads/store.ts'
import type { HeldBack } from './rights.ts'
import type { CommandRepository, CommentPlace } from './store.ts'

const REPORT_MAX = 600
const QUESTION_MAX = 400

/** Stands hidden in our answer to a comment. */
export const commandMark = (place: CommentPlace, commentId: number): string => `nexgile-command:${place}:${commentId}`
/** In every comment that this platform wrote as itself. */
export const OUR_MARKS = /nexgile-(?:command|review):/

const inWords = (text: string, h: HostWords): string => (h.request === 'pull request' ? text : text.replaceAll('pull request', h.request))
const withEnd = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`)

/** The first words of a text of an agent, on one line: a heading is none of them. */
export function firstWords(text: string, max: number): string {
  const parts = text.replace(/\r\n?/g, '\n').split(/\n[^\S\n]*\n/).map((part) => part.trim())
  const part = parts.find((p) => p !== '' && !/^#{1,6}\s[^\n]*$/.test(p) && !/^(?:```|~~~)/.test(p)) ?? ''
  const line = part.replace(/^#{1,6}\s+/gm, '').replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  return end > max / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : max).toWellFormed()}…`
}

export type ThreadOfCommand = Pick<ThreadRow, 'state' | 'waitsFor' | 'question' | 'report' | 'errorCode' | 'errorMessage' | 'pullRequest' | 'landedCommit' | 'isSettled'>

export interface AnswerTo {
  place: CommentPlace
  commentId: number
  repository: Pick<CommandRepository, 'provider' | 'htmlUrl' | 'isPrivate'>
}

/** `link`: the page of the thread; null until it is there. */
export function threadAnswer(to: AnswerTo, thread: ThreadOfCommand, link: string | null, h: HostWords): string {
  const isOpen = !to.repository.isPrivate
  const words = (text: string | null, max: number): string => (isOpen || !text ? '' : plainText(withEnd(firstWords(text, max))))
  const then = (text: string): string => (text === '' ? '.' : `: ${text}`)
  const { state, landedCommit, pullRequest } = thread
  const said = ((): string => {
    switch (state) {
      case 'queued':
        return thread.waitsFor === 'active_runs' ? '**Nexgile waits for its turn.** The organisation has as many agents at work as it allows.' : '**Nexgile works on it.**'
      case 'starting':
      case 'working':
        return '**Nexgile works on it.**'
      case 'needs_you':
        // nobody answers that in the thread: it has not begun
        if (thread.question?.needs === 'trust') return `**Nexgile needs a person.** ${words(thread.question.text, QUESTION_MAX) || 'The owner of its workspace has to trust this repository once. Then it starts by itself.'}`
        return `**Nexgile needs a person.** ${words(thread.question?.text ?? null, QUESTION_MAX) || 'It has a question.'} Answer in the thread, and it goes on.`
      case 'finished': {
        const report = words(thread.report, REPORT_MAX)
        if (landedCommit) {
          const page = commitPage(to.repository, landedCommit)
          const name = `\`${landedCommit.slice(0, 7)}\``
          return `**Finished.** Commit ${page ? `[${name}](${page})` : name} on this branch${then(report)}`
        }
        const { url, number } = pullRequest ?? {}
        if (url && number && /^https?:\/\/[^\s()<>]+$/.test(url)) return `**Finished.** The work is in [${requestNumber(url, number)}](${url}), a pull request into this branch${then(report)} Look at it before you merge it.`
        // its report can say that the work is done all the same: whoever reads it here looks for it on the branch
        return thread.isSettled ? `**Finished,** without a change to the code${then(report)}` : `**Finished,** but no commit of it is on this branch yet${then(report)}`
      }
      case 'failed':
        return `**It did not work.** ${isOpen ? '' : plainText(withEnd(thread.errorMessage || 'The agent could not do it'))}`.trim()
      case 'stopped':
        return thread.errorCode === 'stopped_by_person' || isOpen ? '**Stopped.** Nexgile works on it no more.' : `**Stopped.** ${plainText(withEnd(thread.errorMessage || 'Nexgile works on it no more'))}`
    }
  })()
  return finished(to, `${inWords(said, h)}${link ? ` [Open the thread](${link})` : ''}`, h)
}

/** A page of ours: the only address that we make a link of. */
export interface Link {
  text: string
  url: string
}

/** Whatever we say in one line. */
export const oneLine = (to: Pick<AnswerTo, 'place' | 'commentId'>, sentence: string, h: HostWords, link?: Link): string =>
  finished(to, `${inWords(plainText(withEnd(sentence)), h)}${link ? ` [${link.text}](${link.url})` : ''}`, h)

const finished = ({ place, commentId }: Pick<AnswerTo, 'place' | 'commentId'>, text: string, h: HostWords): string => h.safe([text, h.hidden(commandMark(place, commentId))].join('\n\n'))

/** What is possible on this pull request. `task`: why no task is, or null. */
export interface Possible {
  task: 'closed' | 'fork' | null
  review: boolean
  drift: boolean
}

/** At GitHub and GitLab others than its writer may change a comment, and the work would be done for the writer. */
export const CHANGED = 'The comment was changed before Nexgile read it, so nothing starts. Write it again as a new comment.'

const NO_TASK = {
  closed: 'The pull request is closed, and Nexgile changes nothing in it.',
  fork: 'The branch of this pull request is in a fork, and Nexgile changes nothing there.',
} as const

const commandsOf = (p: Possible): string[] => [...(p.task === null ? ['/nexgile <task>'] : []), ...(p.review && p.task !== 'closed' ? ['/nexgile review'] : []), ...(p.drift && p.task !== 'closed' ? ['/nexgile drift'] : [])]
const named = (all: readonly string[]): string => (all.length <= 1 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`)

/** Why no task starts here, and what works all the same. */
export function noTask(p: Possible & { task: NonNullable<Possible['task']> }): string {
  const others = commandsOf(p).map((c) => `\`${c}\``)
  return `${NO_TASK[p.task]}${others.length > 0 ? ` ${named(others)} ${others.length === 1 ? 'works' : 'work'} here.` : ''}`
}

export function helpAnswer(to: Pick<AnswerTo, 'place' | 'commentId'>, p: Possible, h: HostWords): string {
  const lines = [
    'Write a command on the first line of a comment. Nexgile takes it from people who may push to this repository.',
    '',
    ...(p.task === null ? ['- `/nexgile <task>` gives an agent work on this branch, such as `/nexgile add a test for an empty basket`. What stands beside the comment and in the pull request comes along.'] : []),
    ...(p.review && p.task !== 'closed' ? ['- `/nexgile review` reviews this pull request again.'] : []),
    ...(p.drift && p.task !== 'closed' ? ['- `/nexgile drift` compares it with the documents in Specs.'] : []),
    '- `/nexgile stop` stops what commands started on this pull request.',
    '- `/nexgile help` shows this.',
    ...(p.task === null ? [] : ['', NO_TASK[p.task]]),
  ]
  return finished(to, inWords(lines.join('\n'), h), h)
}

/** For the agent and the people: why its commits do not go onto the branch itself. */
export const HELD_BACK_WORDS: Readonly<Record<Exclude<HeldBack, 'gone'>, string>> = {
  main: 'the branch is the default branch of the repository',
  protected: 'the branch is protected',
  not_allowed: 'the connection may not push to the branch',
}
