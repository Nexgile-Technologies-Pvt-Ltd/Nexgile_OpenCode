/**
 * SHW-4: a chat that is shared alone, as its runner needs it (`packages/server-core/src/shared-chats`): what it is now with its messages, and the
 * answer of somebody with whom it is shared to a question of its agent.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */
import type { SharedChatAsk } from '@nexgile/platform-client'
import type { UserQuestionRequest } from '@nexgile/shared/protocol'
import { getSessionPath } from '@nexgile/shared/sessions'
import { sharedChatAnswerNote } from '@nexgile/shared/threads/shared-chat'
import type { ChatToShare } from '../../shared-chats/entries.ts'
import type { SessionManager } from '../SessionManager'
import { doingOf } from './all-work'
import type { SessionAsks } from './far-sessions'
import { pendingSessionInputs } from './queries'
import { noteReaderAnswered, readerNow } from './turn-authors'

/** Somebody with whom a chat is shared alone. `mayChange`: their roles let them have files changed. */
export interface ChatReader {
  id: string
  name: string
  mayChange: boolean
}

const QUESTION_TOOL = /(^|__)(ask_followup_question|ask_questions|AskUserQuestion)$/
const MEMBER: SharedChatAsk = { kind: 'member' }

/** What a reader may be asked: a question about the work. An approval, a mode and a plan are for whoever works in the workspace. */
function questionFor(request: UserQuestionRequest): SharedChatAsk {
  if (request.kind === 'questions') {
    return {
      kind: 'question', id: request.requestId,
      questions: request.questions.map(({ question, header, options, multiple }) => ({
        header: header ?? '', text: question, isMultiple: !!multiple, choices: options.map(({ label, description }) => ({ label, description: description ?? '' })),
      })),
    }
  }
  if (request.approval || request.spec) return MEMBER
  const choices = request.suggestions.flatMap(({ answer, mode }) => (mode ? [] : [{ label: answer, description: '' }]))
  return { kind: 'question', id: request.requestId, questions: [{ header: '', text: request.question, isMultiple: false, choices }] }
}

function askOf({ pendingPermissions, pendingUserQuestions, pendingElicitations }: SessionAsks, isWaiting: boolean): SharedChatAsk | null {
  if (pendingPermissions?.length || pendingElicitations?.length) return MEMBER
  const [question] = pendingUserQuestions ?? []
  return question ? questionFor(question) : isWaiting ? MEMBER : null
}

/** What this process knows of the chat; what its thread knows comes in `of-process.ts`. Null: there is none, or it is no chat that anybody opens. */
export async function chatToShare(this: SessionManager, workspaceId: string, sessionId: string): Promise<(Omit<ChatToShare, 'repository' | 'branch'> & { isHidden: boolean }) | null> {
  await this.waitForSessionsLoaded()
  const managed = this.sessions.get(sessionId)
  if (!managed || managed.workspace.id !== workspaceId || managed.taskDraft) return null
  await this.ensureMessagesLoaded(managed)
  const isWorking = managed.isProcessing || !!managed.far?.isProcessing
  const asking = managed.messages.findLast(({ role, toolName, toolStatus }) => role === 'tool' && toolStatus !== 'completed' && toolStatus !== 'error' && QUESTION_TOOL.test(toolName ?? ''))
  const pr = managed.boundPrs?.at(-1)
  return {
    id: sessionId,
    workspaceRoot: managed.workspace.rootPath,
    title: managed.name || managed.preview || null,
    isHidden: !!managed.hidden,
    isWorking,
    doing: doingOf(managed),
    ask: askOf(pendingSessionInputs.call(this, sessionId), !isWorking && (!!managed.pendingAuthRequestId || managed.lastMessageRole === 'plan')),
    askedBy: asking?.id ?? null,
    pullRequest: pr ? { number: pr.number, url: `https://${pr.host}/${pr.owner}/${pr.repo}/pull/${pr.number}`, state: null } : null,
    messages: managed.messages,
    folder: managed.workingDirectory ?? null,
    ownFolder: getSessionPath(managed.workspace.rootPath, sessionId),
  }
}

/** Whether the chat's last turn answered a reader: what it asks then may be in their words, so that picking it is saying it. */
export function lastTurnOfReader(this: SessionManager, sessionId: string): { mayChange: boolean } | null {
  const managed = this.sessions.get(sessionId)
  return (managed && readerNow(managed)) ?? null
}

/**
 * A reader answers the question that the chat asks now, with its choices or in their own words. From words of their own on the turn does what they may
 * ask for and no more. False: it is not asked any more.
 */
export function answerOfReader(this: SessionManager, sessionId: string, requestId: string, answer: { text: string } | { choices: string[][] }, { name, mayChange }: ChatReader): boolean {
  const managed = this.sessions.get(sessionId)
  const pending = this.pendingUserQuestions.get(requestId)
  if (!managed || pending?.sessionId !== sessionId) return false
  const asked = questionFor(pending.request)
  if (asked.kind !== 'question') return false
  const isOwn = 'text' in answer
  if (!isOwn && !isOneOf(answer.choices, asked.questions)) return false
  const wire = isOwn ? { text: answer.text } : pending.request.kind === 'followup' ? { text: answer.choices[0]![0]! } : { answers: answer.choices }
  if (isOwn) noteReaderAnswered(managed, mayChange)
  return this.respondToUserQuestion(sessionId, requestId, { action: 'answer', ...wire }, sharedChatAnswerNote(name, { isOwn, mayChange }))
}

function isOneOf(choices: string[][], questions: Extract<SharedChatAsk, { kind: 'question' }>['questions']): boolean {
  return choices.length === questions.length && questions.every(({ choices: offered, isMultiple }, i) => {
    const picked = choices[i]!
    return picked.length > 0 && (isMultiple || picked.length === 1) && new Set(picked).size === picked.length && picked.every(label => offered.some(one => one.label === label))
  })
}
