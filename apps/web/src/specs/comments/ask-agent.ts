/**
 * RVW-6: asking the agent whether a comment is right (docs/specs/comments.md#ask-the-agent), without React: the presses of a document that
 * are under way, what went wrong at one, what became of "Look at all comments", and "@agent" in the words of a comment.
 */
import { COMMENT_CHECK_PROBLEMS, type CommentCheck, type CommentCheckProblem, type PlatformClient, type SpecCommentThread } from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { agentProblem, jobProblem, type AgentProblem } from '../agent/model'
import type { CommentStore } from './store'

/** The last "Look at all comments": which comments the agent got, and how many wait for the next press. */
export interface AskedAll {
  threadIds: readonly string[]
  left: number
}

export interface AskDesk {
  subscribe(listener: () => void): () => void
  version(): number
  /** The press on this comment, or on all of them, is on its way to the server. */
  isAsking(threadId: string): boolean
  isAskingAll(): boolean
  /** Why the last press on this comment was refused. */
  problemOf(threadId: string): AgentProblem | null
  problemOfAll(): AgentProblem | null
  askedAll(): AskedAll | null
  ask(threadId: string): Promise<void>
  askAll(): Promise<void>
}

/** The sentence of a refused press. */
export function askProblem(error: unknown): AgentProblem {
  const code = codeOf(error)
  if (code === 'conflict' && reasonOf(error) === 'comment_resolved') return { key: 'specs.comments.askAgent.problem.resolved' }
  if (code === 'limit_reached') return { key: 'specs.comments.askAgent.problem.full' }
  if (code === 'not_found') return { key: 'specs.comments.askAgent.problem.gone' }
  return agentProblem(error)
}

const NO_ANSWER_WORDS: Readonly<Record<CommentCheckProblem, string>> = {
  no_answer: 'specs.comments.askAgent.problem.noAnswer',
  not_for_all: 'specs.comments.askAgent.problem.notForAll',
  secret: 'specs.comments.askAgent.problem.secret',
  personal_data: 'specs.comments.askAgent.problem.personalData',
  full: 'specs.comments.askAgent.problem.full',
}

/** Why the agent left no answer in the thread. */
export function noAnswerProblem({ code, reason }: { code: string; reason: string | null }): AgentProblem {
  const known = COMMENT_CHECK_PROBLEMS.find((one) => one === code)
  if (known) return { key: NO_ANSWER_WORDS[known] }
  return code === 'no_verdict' ? { key: NO_ANSWER_WORDS.no_answer } : jobProblem({ code, reason })
}

/** The agent looks at the comment now. */
export const isLookedAt = (thread: Pick<SpecCommentThread, 'asked'>): boolean => thread.asked?.state === 'asking'

/** The agent's newest answer about the comment of the thread. */
export const lastCheck = (thread: Pick<SpecCommentThread, 'comments'>): CommentCheck | null => thread.comments.findLast((comment) => comment.check && !comment.deletedAt)?.check ?? null

/** `@agent` in a comment asks the agent. An address (`me@agent.test`) does not, nor does a longer word. */
export const asksAgent = (body: string): boolean => /(?<![\w.@/])@agent(?![\p{L}\p{N}_-]|\.\w)/iu.test(body)

export function createAskDesk({ client, store }: { client: Pick<PlatformClient, 'call'>; store: CommentStore }): AskDesk {
  const asking = new Set<string>()
  const problems = new Map<string, AgentProblem>()
  let isAll = false
  let allProblem: AgentProblem | null = null
  let all: AskedAll | null = null
  let v = 0
  const listeners = new Set<() => void>()
  const emit = () => {
    v++
    for (const listener of [...listeners]) listener()
  }
  const call = (threadIds?: string[]) => client.call('specs.commentChecks.ask', { params: { orgId: store.orgId, documentId: store.documentId }, body: threadIds ? { threadIds } : {} })
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    version: () => v,
    isAsking: (threadId) => asking.has(threadId),
    isAskingAll: () => isAll,
    problemOf: (threadId) => problems.get(threadId) ?? null,
    problemOfAll: () => allProblem,
    askedAll: () => all,
    async ask(threadId) {
      if (asking.has(threadId)) return
      asking.add(threadId)
      problems.delete(threadId)
      emit()
      try {
        const { items } = await call([threadId])
        store.change(items)
      } catch (error) {
        problems.set(threadId, askProblem(error))
        // somebody resolved or deleted it meanwhile
        if (['conflict', 'not_found'].includes(codeOf(error) ?? '')) void store.refresh()
      } finally {
        asking.delete(threadId)
        emit()
      }
    },
    async askAll() {
      if (isAll) return
      isAll = true
      allProblem = null
      all = null
      emit()
      try {
        const { items, left } = await call()
        for (const { id } of items) problems.delete(id)
        all = { threadIds: items.map(({ id }) => id), left }
        store.change(items)
      } catch (error) {
        allProblem = askProblem(error)
      } finally {
        isAll = false
        emit()
      }
    },
  }
}
