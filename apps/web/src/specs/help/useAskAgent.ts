/** The ways of an empty page that begin with the agent (HLP-3); a requirement page has a page of its own for it (HLP-2). Each opens a new chat with the request filled in; the person reads it and sends it. */
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { seesLess } from '../permissions'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { REVERSE_ENGINEERING_SOURCE } from '../home/areas'

const REQUESTS = {
  design: { words: 'specs.help.ask.design', source: null },
  designFromCode: { words: 'specs.help.ask.designFromCode', source: REVERSE_ENGINEERING_SOURCE },
  workItems: { words: 'specs.help.ask.workItems', source: 'builtin/extract-work-items' },
} as const

export type AgentRequest = keyof typeof REQUESTS

/** The agent may suggest changes here, and the person sees the whole project. */
export function useAgentDrafts(orgId: string, project: Pick<SpecProjectDetail, 'areas' | 'guest'>): boolean {
  const chat = useFlag('specs.agent_chat', orgId)
  const writes = useFlag('specs.agent_writes', orgId)
  return chat && writes && !seesLess(project)
}

/** Null where the agent drafts nothing. */
export function useAskAgent(orgId: string, project: Pick<SpecProjectDetail, 'id' | 'areas' | 'guest'>): ((request: AgentRequest) => Promise<unknown>) | null {
  const { t } = useTranslation()
  if (!useAgentDrafts(orgId, project)) return null
  return request => openChatWithSkill({ orgId, projectId: project.id, request: t(REQUESTS[request].words), source: REQUESTS[request].source, from: document.activeElement })
}
