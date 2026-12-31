/**
 * In the Approve dialog: the agent still works on the document. Whoever approves decides about the text without what the agent is
 * about to suggest, and would find it beside a text that everybody agreed to. It keeps nobody from approving.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentJob, AgentJobKindName, PlatformClient } from '@nexgile/platform-client'
import { isActive } from './model'
import { agentJobStoreFor } from './store'

/** The work whose result is suggestions in the document. */
const SUGGESTING_KINDS = ['draft', 'refine', 'analyze_requirements', 'requirement_form'] as const satisfies readonly AgentJobKindName[]

export function AgentAtWorkLine({ job, file }: { job: Pick<AgentJob, 'status' | 'requestedByName'> | null | undefined; file: string }) {
  const { t } = useTranslation()
  if (!job || !isActive(job)) return null
  return (
    <p className="text-label-sm" data-approve-agent-at-work="">
      {t('specs.approvals.approve.agentAtWork', { file, name: job.requestedByName ?? t('specs.approvals.someone') })}
    </p>
  )
}

export function AgentAtWorkNotice({ client, orgId, projectId, documentId, file }: { client: Pick<PlatformClient, 'call'>; orgId: string; projectId: string; documentId: string; file: string }) {
  const store = useMemo(() => agentJobStoreFor(client, { orgId, projectId, documentId }, SUGGESTING_KINDS), [client, orgId, projectId, documentId])
  // the store may be from an earlier look at the dialog
  useEffect(() => void store.load(true), [store])
  return <AgentAtWorkLine job={useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot).job} file={file} />
}
