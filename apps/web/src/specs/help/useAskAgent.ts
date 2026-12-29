/**
 * The ways of an empty page that begin with the agent (HLP-3); a requirement page has a page of its own for it (HLP-2). The press is the
 * question: it goes to the agent at once (`askAtOnce` says when it waits in the box after all).
 */
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { FIRST_DRAFT_REQUESTS } from '../agent/first-draft'
import { specsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { seesLess } from '../permissions'
import { requestTitle } from '../tests/draft-with-agent'
import { REVERSE_ENGINEERING_SOURCE } from '../home/areas'
import { draftNext, type DraftKind } from './draft-next'

const REQUESTS = {
  design: { words: 'specs.help.ask.design', source: null, kind: 'design' },
  designFromCode: { words: 'specs.help.ask.designFromCode', source: REVERSE_ENGINEERING_SOURCE, kind: null },
  workItems: { words: 'specs.help.ask.workItems', source: 'builtin/extract-work-items', kind: 'tasks' },
} as const satisfies Record<string, { words: string; source: string | null; kind: DraftKind | null }>

export type AgentRequest = keyof typeof REQUESTS

/** The agent may suggest changes here, and the person sees the whole project. */
export function useAgentDrafts(orgId: string, project: Pick<SpecProjectDetail, 'areas' | 'guest'>): boolean {
  const chat = useFlag('specs.agent_chat', orgId)
  const writes = useFlag('specs.agent_writes', orgId)
  return chat && writes && !seesLess(project)
}

/** Null where the agent drafts nothing. */
export function useAskAgent(org: { orgId: string; slug: string }, project: Pick<SpecProjectDetail, 'id' | 'key' | 'areas' | 'guest'>, client: SpecsClient): ((request: AgentRequest) => Promise<unknown>) | null {
  const { t } = useTranslation()
  const drafts = useAgentDrafts(org.orgId, project)
  if (!drafts) return null
  const specs = async () => {
    const store = specsStore(org.orgId, project.id, client)
    await store.refresh()
    return store.getSnapshot().items
  }
  return (request) => {
    const { words, source, kind } = REQUESTS[request]
    return draftNext({
      kind, client, org, project, specs, request: t(words), source, from: document.activeElement,
      requestFor: (title) => (kind ? t(FIRST_DRAFT_REQUESTS[kind], { title: requestTitle(title) }) : t(words)),
    })
  }
}
