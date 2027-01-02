/**
 * **One-page summary** in the menus and in **Share** (PGE-7): the page that is there opens, whoever made it; without one the agent is asked
 * for it at once, in a new chat of its drawer with the built-in skill.
 *
 * Which summaries there are is asked at the press, so no menu has to read them.
 */
import { useRef } from 'react'
import type { AgentChatMessageContext, PlatformClient } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import { flagsStore, useFlag } from '../../shell/flags'
import { wayFromHere } from '../../shell/router'
import { sessionStore } from '../../shell/session'
import { wordingOfSpace } from '../../shell/space-wording'
import { askAtOnce, type AskOutcome } from '../agent/ask-at-once'
import { SaidProblem } from '../editor/document-menu'
import { projectDocPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { makeRequest, summaryProblem, SUMMARIES_FLAG, SUMMARY_SOURCE, type SummaryOf, type T } from './model'

const FLAGS = ['specs.agent_chat', 'specs.agent_writes', SUMMARIES_FLAG] as const
/** The agent can make summaries in the organisation (off only when the platform said so). */
export const summaryAgentOn = (orgId: string): boolean => FLAGS.every((flag) => flagsStore.isOn(orgId, flag))
export function useSummaryAgent(orgId: string): boolean {
  const chat = useFlag(FLAGS[0], orgId)
  const writes = useFlag(FLAGS[1], orgId)
  const summaries = useFlag(FLAGS[2], orgId)
  return chat && writes && summaries
}

export interface SummaryPlace {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  /** The page on which the person asks; none in a list. */
  documentId?: string
}

/** Outside the page's `SpaceWording`: the words for the space of the document. */
const wordsOf = (orgId: string): T => (key, values) => i18n.t(key, { ...values, ...wordingOfSpace(sessionStore.snapshot().session?.memberships, orgId) })

const contextOf = (documentId: string | undefined): AgentChatMessageContext => (documentId ? { kind: 'document', documentId } : { kind: 'page', page: 'specs' })

/** Opens the summary that is there, or asks the agent for one. Throws a `SaidProblem`. */
export async function openOrMakeSummary(at: SummaryPlace, of: SummaryOf, from: Element | null): Promise<AskOutcome | 'opened'> {
  const leadOn = wayFromHere()
  const { orgId, projectId } = at
  const id = of.kind === 'product' ? null : of.id
  const { items, mayMake } = await at.client.call('specs.summaries.list', { params: { orgId, projectId } }).catch((error: unknown) => {
    throw new SaidProblem(summaryProblem(error))
  })
  const there = items.find(({ about }) => about.kind === of.kind && about.id === id)
  if (there) {
    leadOn(projectDocPath(at.orgSlug, at.projectKey, there.name))
    return 'opened'
  }
  if (!mayMake) throw new SaidProblem({ key: summaryAgentOn(orgId) ? 'specs.summary.errors.forbidden' : 'specs.summary.errors.off' })
  return askAtOnce({ orgId, projectId, request: makeRequest(of, wordsOf(orgId)), source: SUMMARY_SOURCE, context: contextOf(at.documentId), from })
}

/** **Bring it up to date**, on the summary's own page, which is what the chat is about. */
export const askForUpdate = ({ orgId, projectId, documentId }: { orgId: string; projectId: string; documentId: string }, from: Element | null): Promise<AskOutcome> =>
  askAtOnce({ orgId, projectId, request: wordsOf(orgId)('specs.summary.ask.update'), source: SUMMARY_SOURCE, context: contextOf(documentId), from })

/** **One-page summary** of a list or a tree with folders: null where the person cannot have one made. A refusal goes to `onProblem`. */
export function useMakeSummary(at: SummaryPlace, mayCreate: boolean, onProblem: (problem: SpecsProblem | null) => void): ((of: SummaryOf) => Promise<void>) | null {
  const isOn = useSummaryAgent(at.orgId)
  const isRunning = useRef(false)
  if (!isOn || !mayCreate) return null
  return async (of) => {
    if (isRunning.current) return
    isRunning.current = true
    onProblem(null)
    try {
      await openOrMakeSummary(at, of, document.activeElement)
    } catch (error) {
      const problem = error instanceof SaidProblem ? error.problem : summaryProblem(error)
      if (!problem.silent) onProblem(problem)
    } finally {
      isRunning.current = false
    }
  }
}
