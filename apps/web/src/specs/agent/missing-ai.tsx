/**
 * QAL-1: the refusals that say that the agent has no AI connection it can use. `OrConnectAi` stands around the sentence of a refusal: for an
 * owner or admin of the organisation, who can repair it, it shows `AgentMissesAi` in its place, and for everybody else and every other
 * refusal the sentence. Its code comes when it is needed first: the notices of every page stand on this file, and the form is a large one.
 */
import { Suspense, type ReactNode } from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { memberAllows, type MemberStanding } from '@nexgile/platform-client'
import { useOptionalCurrentOrg, type CurrentOrg } from '../../shell/OrgRoute'

export type MissingAi = 'none' | 'failing' | 'notShared'

const MISSING: Readonly<Record<string, MissingAi>> = {
  'specs.agent.errors.agentNotReady': 'none',
  'specs.agent.errors.agentNotShared': 'notShared',
  'specs.agent.errors.agentConnectionFailing': 'failing',
  'specs.recovery.errors.agentNotReady': 'none',
}

/** What is missing, by the key of the refusal's sentence; null for every other refusal. */
export const missingAiOf = (key: string): MissingAi | null => (Object.hasOwn(MISSING, key) ? MISSING[key]! : null)

/** Who the platform lets connect one (`canFix` of the readiness): whoever looks after the organisation's secrets, its Owners and Admins first of all. */
export const mayConnect = (org: Pick<CurrentOrg, 'guest'> & MemberStanding): boolean => !org.guest && memberAllows(org, 'secret.org.manage')

const AgentMissesAi = lazyPart(() => import('./AgentMissesAi'))

export function OrConnectAi({ problem, children }: { problem: { key: string }; children: ReactNode }) {
  const org = useOptionalCurrentOrg()
  const missing = missingAiOf(problem.key)
  if (!missing || !org || !mayConnect(org)) return children
  return <Suspense fallback={<div data-answer-waits="" />}><AgentMissesAi org={org} missing={missing} /></Suspense>
}
