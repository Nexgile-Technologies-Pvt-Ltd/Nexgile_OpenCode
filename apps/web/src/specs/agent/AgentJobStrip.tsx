/**
 * The agent's work on the document (a draft, a change that was asked for) over the chats of the tab **Agent** (PGE-3). It is there
 * while somebody asks for it, while the agent works on it and while its text waits for an answer, and stays with its result until
 * the person closes it. What it shows is the panel of the screens of before.
 */
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { platform } from '../../shell/platform'
import type { SpecDocumentContext } from '../editor/registries'
import { isActive } from './model'
import { agentJobStoreFor, type AgentJobState } from './store'

/** What the agent has to do with the document now, as a key; null when nothing. */
export function workOf({ job, composing, problem }: Pick<AgentJobState, 'job' | 'composing' | 'problem'>): string | null {
  if (composing) return 'composing'
  if (job && (isActive(job) || job.textWaits)) return job.id
  return problem ? 'problem' : null
}

/** `asked` grows each time something on the page leads here. */
export function AgentJobStrip({ ctx, asked, children }: { ctx: SpecDocumentContext; asked: number; children: ReactNode }) {
  const { t } = useTranslation()
  const { orgId, projectId, documentId } = ctx
  const store = useMemo(() => agentJobStoreFor(platform, { orgId, projectId, documentId }), [orgId, projectId, documentId])
  const work = workOf(useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot))
  const [isShown, setShown] = useState(asked > 0)
  useEffect(() => {
    if (asked > 0 || work !== null) setShown(true)
  }, [asked, work])
  if (!isShown) return null
  return (
    <div className="frame-agent-job" data-side-section="agent">
      {children}
      {work !== 'composing' && (
        <button type="button" className="frame-button" aria-label={t('specs.frame.closeAgentJob')} title={t('specs.frame.closeAgentJob')} onClick={() => setShown(false)} data-agent-job-close="">
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
