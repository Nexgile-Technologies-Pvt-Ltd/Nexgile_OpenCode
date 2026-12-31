/**
 * DOC-7: from the contents of the specification to the agent: a proposal for its folders, a large spec divided into smaller ones, a folder
 * looked through for what is missing. Each opens the chat on the right on a new chat with the request filled in; the person reads it, adds
 * what they know, and sends it.
 */
import { useFlag } from '../../shell/flags'
import { criteriaDocumentOf, criteriaReference, openChatWithSkill, requestTitle } from '../tests/draft-with-agent'
import type { PartItem } from './model'

type T = (key: string, values?: Record<string, unknown>) => string

export interface ContentsAgent {
  /** For **Set up folders**: a proposal for the whole. */
  propose(from: Element | null): void
  divide(item: PartItem, from: Element | null): void
  /** What is missing in a folder, or said twice; `path` are its names from the top. */
  review(path: readonly string[], from: Element | null): void
}

/** Whether the organisation's switches let the agent write a proposal. */
export function useContentsAgentOn(orgId: string): boolean {
  const chat = useFlag('specs.agent_chat', orgId)
  const writes = useFlag('specs.agent_writes', orgId)
  return chat && writes
}

/** The requests, as the chat's box gets them. */
export const requestOf = {
  /** `isOnePage`: a feature has one page here (DPH-7), so a new product is not asked for specs. */
  propose: (specs: number, t: T, isOnePage = false): string => t(specs > 0 ? 'specs.agent.starters.order.request' : isOnePage ? 'specs.onePage.starter.request' : 'specs.agent.starters.new.request'),
  divide: (title: string, t: T): string => t('specs.contents.agent.divideRequest', { title: requestTitle(title) }),
  review: (path: readonly string[], t: T): string => t('specs.contents.agent.reviewRequest', { folder: path.map(requestTitle).join(' / ') }),
}

export function contentsAgent(at: { orgId: string; projectId: string }, specs: number, t: T, isOnePage: boolean): ContentsAgent {
  const ask = (request: string, from: Element | null, item?: PartItem) => {
    const document = item?.spec ? criteriaDocumentOf(item.spec.documents) : null
    void openChatWithSkill({ ...at, request, source: null, from, reference: document && item?.spec ? criteriaReference(item.spec, document) : null })
  }
  return {
    propose: (from) => ask(requestOf.propose(specs, t, isOnePage), from),
    divide: (item, from) => ask(requestOf.divide(item.title, t), from, item),
    review: (path, from) => ask(requestOf.review(path, t), from),
  }
}
