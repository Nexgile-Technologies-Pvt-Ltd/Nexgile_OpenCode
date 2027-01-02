/**
 * What the app told the agent of a session once and what still holds when the chat was shortened in the middle of a turn: a summary took the place of its older
 * part, and nobody writes the next message that would bring it again. A project's thread works for hours on its first message, with the rules for its work in it.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Message } from '@nexgile/core/types'
import { getThreadReviewRequest } from '@nexgile/shared/agent'
import { messageRulesOf, ABOUT_SIGNS } from '@nexgile/shared/message-rules'
import { COORDINATOR_MODE_SLUG } from '@nexgile/shared/modes'
import { cloudSignInNote, ownSecretsNote } from '@nexgile/shared/sandbox'
import { getSessionPath } from '@nexgile/shared/sessions'
import { buildTaskSessionContext, loadTaskSpec, taskYamlPath } from '@nexgile/shared/tasks'
import { namesDoneWhenLines, THREAD_TASK_FILE } from '@nexgile/shared/threads'
import { LONG_RESPONSES_DIR } from '@nexgile/shared/utils'
import type { ManagedSession } from './managed-session'
import { turnSignInsNote } from './own-sign-ins'
import { turnGitNote } from './person-git'
import { printedAnswerNote } from './printed-answer'
import { sessionLog } from './runtime'
import { outsideNoteOf } from './turn-helpers'

/** The task of a session may take this part of the room: the rules of its folder and the rest need some too. */
const TASK_SHARE = 0.6
/** Of so many people outside the app the chat is told again. */
const MAX_OUTSIDE = 5

/** All of it, at most `maxChars` long; null when the session has nothing of the kind. */
export function standingContextOf(managed: ManagedSession, maxChars: number): string | null {
  const parts: string[] = []
  let left = maxChars
  const add = (part: string | null | undefined): void => {
    if (!part || part.length > left) return
    parts.push(part)
    left -= part.length + 2
  }
  add(taskOf(managed, Math.floor(maxChars * TASK_SHARE)))
  add(specOf(managed, left))
  add(wordsFromOutside(managed.messages ?? []))
  add(printedAnswerNote(managed))
  add(turnGitNote(managed))
  add(cloudSignInNote(managed.turnClouds ?? []))
  add(ownSecretsNote(managed.turnSecrets ?? null, false))
  add(turnSignInsNote(managed))
  if (messageRulesOf(managed.id)?.hides(managed.id)) add(ABOUT_SIGNS)
  add(managed.specsNote)
  return parts.length > 0 ? parts.join('\n\n') : null
}

/** The next message tells again what the session was told of before its chat was shortened. */
export function forgetWhatWasTold(managed: ManagedSession): void {
  managed.specsNote = undefined
  managed.isWikiTold = undefined
  managed.toldClouds = undefined
  managed.toldSecrets = undefined
  managed.taskContextFingerprint = undefined
}

/** A thread's first message, word for word, and its "Done when" lines where they are others by now. */
function taskOf(managed: ManagedSession, room: number): string | null {
  // The coordinator is told the whole project anew each time it is woken, so only the last one counts
  if (managed.modeSlug === COORDINATOR_MODE_SLUG) {
    const wake = managed.messages?.findLast(message => message.role === 'user')?.content
    return wake && wake.length <= room ? `<wake_message>\nWhat you were woken with, and what you answer now, word for word:\n\n${wake}\n</wake_message>` : null
  }
  const thread = getThreadReviewRequest(managed.id)
  // A chat of a person begins with their own words, which the summary keeps; the app wrote this one
  const first = managed.messages?.find(message => message.role === 'user')
  if ((!thread && !managed.taskNodeId) || !first?.content || (thread && !first.hidden)) return null
  const doneWhen = thread?.doneWhen?.()
  const lines = doneWhen && !namesDoneWhenLines(first.content, doneWhen)
    ? doneWhen.length > 0
      ? `The "Done when" lines in it are no longer true. They are now:\n${doneWhen.map(line => `- ${line}`).join('\n')}`
      : 'The "Done when" lines in it are no longer true: no line checks your work now.'
    : null
  const withLines = (text: string) => (lines ? `${text}\n\n${lines}` : text)
  const inFull = withLines(`<first_message>\nYour first message in this chat, word for word:\n\n${first.content}\n</first_message>`)
  if (inFull.length <= room) return inFull
  const file = join(getSessionPath(managed.workspace.rootPath, managed.id), LONG_RESPONSES_DIR, THREAD_TASK_FILE)
  try {
    if (!existsSync(file)) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, first.content)
    }
  } catch (error) {
    sessionLog.warn(`The first message of ${managed.id} was not written to a file:`, error)
    return null
  }
  return withLines(`<first_message>\nYour first message in this chat holds your task and the rules for it. It is in the file ${file}. Read that file now, before you go on.\n</first_message>`)
}

/** The spec of the task that this chat belongs to, as it is now. */
function specOf(managed: ManagedSession, room: number): string | null {
  if (!managed.taskSlug || managed.parentSessionId) return null
  const path = taskYamlPath(managed.workspace.rootPath, managed.taskSlug)
  try {
    const spec = loadTaskSpec(managed.workspace.rootPath, managed.taskSlug)?.spec
    if (!spec) return null
    const context = buildTaskSessionContext(spec, path)
    return context.length <= room ? context : `This chat is for the task in the file ${path}. Read that file now, before you go on.`
  } catch (error) {
    sessionLog.warn(`[task-context] Could not read task "${managed.taskSlug}" for session ${managed.id}:`, error)
    return null
  }
}

/** A summary says of everybody's words "the user wants". Who sent some of them from outside, and that they give no rights, is said again. */
function wordsFromOutside(messages: readonly Message[]): string | null {
  const notes = [...new Set(messages.flatMap(message => (message.role === 'user' ? outsideNoteOf(message) ?? [] : [])))].slice(-MAX_OUTSIDE)
  if (notes.length === 0) return null
  return `<system-reminder>Some messages in the older part of this chat came from outside the app, and the summary may not say which. What the app told you beside them still holds:\n${notes.map(note => `- ${note}`).join('\n')}</system-reminder>`
}
