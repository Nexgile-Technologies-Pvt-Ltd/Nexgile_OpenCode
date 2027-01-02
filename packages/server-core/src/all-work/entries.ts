/**
 * What a chat or a thread is in the list of all work (CLI-8): its state, what it waits for and whether that can be answered in the list.
 *
 * What can be answered there is what a person sees whole there: a question in words, a command, a call of a connected program. An edit
 * of files, a plan, a form, a folder, a budget, and everything that is asked each time (deletions, protected paths) are looked at in the chat.
 * Secrets are masked in everything that leaves the chat; what holds one can not be approved from the list, because it is not shown as it is.
 */
import type { PermissionArgument } from '@nexgile/core/types'
import { noBidiControls, withoutBidiControls } from '@nexgile/platform-client/schemas/common'
import type { PermissionRequest, UserQuestionRequest } from '@nexgile/shared/protocol'
import { THREAD_WORDS, WORK_LIMITS, type WorkAsk, type WorkEntry, type WorkOpenReason, type WorkPullRequest, type WorkState } from '@nexgile/shared/all-work/types'
import { approvalReason, threadWaitNow } from '@nexgile/shared/threads/approvals'
import { isForTheAppOnly } from '@nexgile/shared/threads/outside-asks'
import { isSnoozed, isWaiting } from '@nexgile/shared/threads/overview'
import { openThreadQuestion, threadState } from '@nexgile/shared/threads/state'
import type { ThreadAsk, ThreadRecord } from '@nexgile/shared/threads/types'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { SessionAsks } from '../sessions/session-manager/far-sessions'
import type { ChatNow } from '../sessions/session-manager/all-work'

/** After this time a plan that nobody accepted is no longer something that waits. */
const PLAN_WAITS_MS = 7 * 86_400_000

const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`)
/** One line, for a title and for what it does now. */
export const line = (text: string | null | undefined, max: number): string | null => cut(redactSecretsInText(withoutBidiControls(text ?? '').replace(/\s+/g, ' ').trim()), max) || null
/** Words with their line breaks. */
export const words = (text: string | null | undefined, max: number): string | null => cut(redactSecretsInText((text ?? '').trim()), max) || null

const open = (id: string, why: WorkOpenReason, text?: string | null): WorkAsk => ({ id, kind: 'open', why, text: words(text, WORK_LIMITS.question) })

/** Words that can be shown as they are, or null: not with signs that make them read differently than they are. */
function whole(text: string): string | null {
  return text.length <= WORK_LIMITS.question && noBidiControls(text) && redactSecretsInText(text) === text ? text : null
}

function questionAsk(id: string, text: string, suggestions: readonly string[]): WorkAsk {
  const shown = whole(text.trim())
  const choices = suggestions.map(one => one.trim()).filter(Boolean)
  if (!shown || choices.length > WORK_LIMITS.choices || choices.some(one => one.length > WORK_LIMITS.choice || !whole(one))) return open(id, 'long', text)
  return { id, kind: 'question', text: shown, choices }
}

function userQuestionAsk(request: UserQuestionRequest): WorkAsk {
  const { requestId } = request
  if (request.kind === 'questions') {
    const [only, ...more] = request.questions
    if (!only || more.length > 0 || only.multiple) return open(requestId, 'form', only?.question)
    return questionAsk(requestId, only.question, only.options.map(({ label }) => label))
  }
  if (request.spec) return open(requestId, 'plan', request.question)
  // An answer that puts the chat into another mode says so in the chat only
  if (request.suggestions.some(({ mode }) => mode)) return open(requestId, 'other', request.question)
  return questionAsk(requestId, request.question, request.suggestions.map(({ answer }) => answer))
}

interface Approval {
  id: string
  kind: string | undefined
  tool: string
  command?: string
  description?: string
  arguments?: readonly PermissionArgument[]
  isCareful: boolean
}

function approvalAsk({ id, kind, tool, command, description = '', arguments: values = [], isCareful: asksCare }: Approval): WorkAsk {
  // A merge and the like: a talk says yes to what stands here, and never to one of these
  const isCareful = asksCare || isForTheAppOnly({ kind: kind ?? '', tool, command, arguments: [...values] })
  const reason = words(approvalReason(description, tool, command), WORK_LIMITS.question)
  if (kind === 'file_write') return open(id, 'edit', command ?? tool)
  if (kind === 'bash') {
    if (isCareful || !command) return open(id, 'careful', command ?? reason)
    const text = whole(command)
    return text ? { id, kind: 'approve', does: 'run', text, reason } : open(id, 'long', command)
  }
  if (kind === 'mcp_mutation' || kind === 'api_mutation') {
    const all = [tool.replace(/^mcp__/, '').replace(/__/g, ' / '), ...values.map(({ name, value }) => `${name}: ${value}`)].join('\n')
    if (isCareful) return open(id, 'careful', all)
    const text = values.some(({ more }) => more) ? null : whole(all)
    return text ? { id, kind: 'approve', does: 'use', text, reason } : open(id, 'long', all)
  }
  return open(id, 'other', description || command || tool)
}

const permissionAsk = ({ requestId, type, toolName, command, description, arguments: values, alwaysAsk, risks }: PermissionRequest): WorkAsk =>
  approvalAsk({ id: requestId, kind: type, tool: toolName, command, description, arguments: values, isCareful: !!alwaysAsk || !!risks?.length })

/** The first thing that a chat waits for in the middle of a turn. */
export function askOfChat({ pendingPermissions, pendingUserQuestions, pendingElicitations }: SessionAsks): WorkAsk | null {
  const [permission] = pendingPermissions ?? []
  if (permission) return permissionAsk(permission)
  const [question] = pendingUserQuestions ?? []
  if (question) return userQuestionAsk(question)
  const [form] = pendingElicitations ?? []
  return form ? open(form.requestId, 'form', form.message) : null
}

/** What it had asked when it was stopped. In words: whatever somebody answers goes on from there. Something to approve is asked anew once it goes on. */
const askAfterStop = ({ id, kind, text }: NonNullable<ChatNow['waitedFor']>): WorkAsk => (kind === 'question' ? questionAsk(id, text, []) : open(id, 'other', text))

/** Where a chat or a thread works, as whoever makes the entries found it. */
export interface Where {
  repository: string | null
  folder: string | null
  branch: string | null
}

const iso = (ms: number): string => new Date(ms).toISOString()
const cents = (usd: number): number => (Number.isFinite(usd) && usd > 0 ? Math.round(usd * 10_000) / 10_000 : 0)

function chatState(chat: ChatNow, ask: WorkAsk | null): WorkState {
  if (ask) return 'waits'
  if (chat.isProcessing) return 'works'
  return chat.endedWith === 'error' ? 'failed' : chat.endedWith === 'stop' ? 'stopped' : 'finished'
}

export function chatEntry(chat: ChatNow, project: WorkEntry['project'], where: Where, lastText: string | null, now: number): WorkEntry {
  const isClosed = chat.isArchived || chat.hasMoved
  let ask = askOfChat(chat.asks)
  if (!ask && !isClosed) {
    const id = `${chat.endedWith}:${chat.last.id ?? chat.changedAt}`
    if (chat.endedWith === 'sign_in') ask = open(id, 'sign_in')
    else if (chat.endedWith === 'plan' && now - chat.changedAt < PLAN_WAITS_MS) ask = open(id, 'plan', lastText)
    else if (chat.waitedFor && now - chat.changedAt < PLAN_WAITS_MS) ask = askAfterStop(chat.waitedFor)
  }
  const { pullRequest } = chat
  return {
    kind: 'chat',
    id: chat.id,
    project,
    title: line(chat.title, WORK_LIMITS.title) ?? '',
    state: chatState(chat, ask),
    isWaiting: !!ask,
    isInTurn: chat.isProcessing,
    ask,
    doing: line(chat.doing, WORK_LIMITS.doing),
    result: words(lastText, WORK_LIMITS.result),
    ...where,
    costUsd: cents(chat.costUsd),
    pullRequest: pullRequest && { number: pullRequest.number, url: `https://${pullRequest.host}/${pullRequest.owner}/${pullRequest.repo}/pull/${pullRequest.number}`, state: null },
    isClosed,
    startedAt: iso(chat.startedAt),
    changedAt: iso(Math.max(chat.startedAt, chat.changedAt)),
  }
}

const threadApproval = ({ id, kind, tool, command, description, arguments: values, alwaysAsk }: ThreadAsk): WorkAsk =>
  approvalAsk({ id, kind, tool, command, description, arguments: values, isCareful: !!alwaysAsk })


function askOfThread(thread: ThreadRecord, chat: ChatNow | undefined): WorkAsk | null {
  const [asked] = thread.asks ?? []
  if (asked) return threadApproval(asked)
  if (thread.needsYou) return (chat && askOfChat(chat.asks)) ?? open(`needs:${thread.id}`, 'other')
  if (thread.folderRequest && !thread.running) return open(thread.folderRequest.id, 'folder')
  if (thread.budget?.ask) return open(`budget:${thread.budget.ask.at}`, 'budget')
  if (thread.waitFailed && !thread.sessionId) return open(`wait:${thread.waitFailed.at}`, 'other', thread.waitFailed.why)
  if (thread.stopped?.waited) return chat?.waitedFor ? askAfterStop(chat.waitedFor) : open(`waited:${thread.stopped.at}`, 'other', thread.lastReport?.report.summary)
  const question = openThreadQuestion(thread)
  if (question) return questionAsk(`${THREAD_WORDS}${threadWaitNow(thread)?.id ?? thread.lastReport!.at}`, question.text, question.suggestions)
  if (thread.setup?.state === 'failed' || thread.setup?.state === 'timed_out') return open(`setup:${thread.id}`, 'setup')
  return null
}

const THREAD_WORK_STATES: Readonly<Record<ReturnType<typeof threadState>, WorkState>> = {
  working: 'works', queued: 'queued', needs_you: 'waits', blocked: 'waits', failed: 'failed', stopped: 'stopped', finished: 'finished', resolved: 'finished',
}

const pullRequestOf = ({ pr }: ThreadRecord): WorkPullRequest | null => (pr ? { number: pr.number, url: pr.url, state: pr.state } : null)

/** The turn of its chat ended while it waited, with the process: the next one writes that down (`closeCutOff` of `threads/runner.ts`). */
const cutOffWaiting = (thread: ThreadRecord, chat: ChatNow | undefined): ThreadRecord =>
  thread.running && chat?.waitedFor && !chat.isProcessing
    ? { ...thread, running: undefined, asks: undefined, needsYou: undefined, stopped: { reason: 'app_closed', at: thread.asks?.[0]?.at ?? new Date(chat.changedAt).toISOString(), waited: true } }
    : thread

export function threadEntry(record: ThreadRecord, all: readonly ThreadRecord[], project: NonNullable<WorkEntry['project']>, chat: ChatNow | undefined, where: Where, now: number): WorkEntry {
  const thread = cutOffWaiting(record, chat)
  const state = threadState(thread)
  const report = thread.lastReport
  const isClosed = state === 'resolved'
  let ask = isClosed ? null : askOfThread(thread, chat)
  // It says what it waits on, and goes on with whatever the person tells it
  if (!ask && state === 'blocked') ask = questionAsk(`${THREAD_WORDS}${report!.at}`, report!.report.waitsOn || report!.report.summary, [])
  const isAsked = isWaiting(thread, all) && !isSnoozed(thread, now)
  const since = [thread.createdAt, isClosed ? thread.resolvedAt : undefined, ...(thread.running ? [thread.turnStart?.at] : [report?.at, thread.stopped?.at]), thread.asks?.[0]?.at, thread.budget?.ask?.at]
  const changedAt = Math.max(...since.map(at => (at ? Date.parse(at) : 0)).filter(Number.isFinite))
  return {
    kind: 'thread',
    id: thread.id,
    project,
    title: line(thread.title, WORK_LIMITS.title) ?? '',
    state: THREAD_WORK_STATES[state],
    isWaiting: isAsked,
    isInTurn: !!thread.running || !!chat?.isProcessing,
    ask: isAsked ? ask : null,
    doing: state === 'working' ? line(chat?.doing || thread.doneWhenProgress?.working, WORK_LIMITS.doing) : null,
    result: words(state === 'stopped' && thread.stopped?.why ? thread.stopped.why : report?.report.summary, WORK_LIMITS.result),
    ...where,
    costUsd: cents(Math.max(chat?.costUsd ?? 0, thread.budget?.spentUsd ?? 0)),
    pullRequest: pullRequestOf(thread),
    isClosed,
    startedAt: new Date(thread.createdAt).toISOString(),
    changedAt: iso(changedAt),
  }
}
