/**
 * **One-page summary** in the menus (PGE-7): the page that is there opens, whoever made it; without one the agent's drawer opens on a new
 * chat with the request filled in and the built-in skill chosen. The person reads the request, adds to it and sends it.
 *
 * Which summaries there are is asked at the press, so no menu has to read them.
 */
import { useRef } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import { flagsStore, useFlag } from '../../shell/flags'
import { navigateShell } from '../../shell/router'
import { sessionStore } from '../../shell/session'
import { wordingOfSpace } from '../../shell/space-wording'
import { criteriaDocumentOf, criteriaReference, openChatWithSkill, type DraftOutcome, type DraftSpec } from '../tests/draft-with-agent'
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
}

/** Outside the page's `SpaceWording`: the words for the space of the document. */
const wordsOf = (orgId: string): T => (key, values) => i18n.t(key, { ...values, ...wordingOfSpace(sessionStore.snapshot().session?.memberships, orgId) })

type DocumentOf = Parameters<typeof criteriaDocumentOf>[0]

/** `spec`: the spec that it is about, whose requirements go with the question. Throws a `SaidProblem`. */
export async function openOrMakeSummary(at: SummaryPlace, of: SummaryOf, from: Element | null, spec?: DraftSpec & { documents: DocumentOf }): Promise<DraftOutcome | 'opened'> {
  const { orgId, projectId } = at
  const id = of.kind === 'product' ? null : of.id
  const { items, mayMake } = await at.client.call('specs.summaries.list', { params: { orgId, projectId } }).catch((error: unknown) => {
    throw new SaidProblem(summaryProblem(error))
  })
  const there = items.find(({ about }) => about.kind === of.kind && about.id === id)
  if (there) {
    navigateShell(projectDocPath(at.orgSlug, at.projectKey, there.name))
    return 'opened'
  }
  if (!mayMake) throw new SaidProblem({ key: summaryAgentOn(orgId) ? 'specs.summary.errors.forbidden' : 'specs.summary.errors.off' })
  const document = spec ? criteriaDocumentOf(spec.documents) : null
  return openChatWithSkill({ orgId, projectId, request: makeRequest(of, wordsOf(orgId)), source: SUMMARY_SOURCE, from, reference: spec && document ? criteriaReference(spec, document) : null })
}

/** **Bring it up to date**, on the summary's own page: the drawer has the page as its subject. */
export const askForUpdate = ({ orgId, projectId }: { orgId: string; projectId: string }, from: Element | null): Promise<DraftOutcome> =>
  openChatWithSkill({ orgId, projectId, request: wordsOf(orgId)('specs.summary.ask.update'), source: SUMMARY_SOURCE, from })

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
