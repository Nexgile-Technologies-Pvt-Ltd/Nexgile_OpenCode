/**
 * WLK-1: what comes after the first documents of a new product. They were added, and the page said no more: the next step stood on the home of the
 * project, on a phone far below what it shows first. For whoever may plan with the agent, while the project is new: with code of its own the home says
 * which way fits it.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { agentDrawerSnapshot, questionContext } from '../agent/chat/drawer-state'
import { startGetStarted } from '../agent/chat/get-started'
import { goesOn, GoOnWithPlan, useWorkflowView } from '../agent/chat/GetStarted'
import { WritesIn } from '../agent/chat/WritesIn'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { seesLess } from '../permissions'

export function PlanFromFiles({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const { orgId } = org
  const isOn = useSetFlag('specs.full_depth', orgId)
  const { view, refresh } = useWorkflowView(client, orgId, project.id, isOn && !seesLess(project))
  const isOffered = view?.offer === true
  const [hasCode, setHasCode] = useState(true)
  useEffect(() => {
    if (!isOffered) return
    let isHere = true
    void client.call('specs.repositories.list', { params: { orgId, projectId: project.id }, query: { limit: 1 } }).then(
      (page) => isHere && setHasCode(page.items.length > 0),
      () => undefined,
    )
    return () => {
      isHere = false
    }
  }, [client, isOffered, orgId, project.id])
  if (!isOffered || hasCode) return null
  return (
    <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-knowledge-next="">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
        <p className="wrap-anywhere">{t('specs.knowledge.strip.plan')}</p>
        <WritesIn client={client} orgId={orgId} project={project} language={view.language} onChanged={refresh} />
      </div>
      <GoOnWithPlan isFirst={!goesOn(view)} onStart={(from) => startGetStarted({ orgId, projectId: project.id, words: t('specs.agent.getStarted.words'), context: () => questionContext(agentDrawerSnapshot()), asks: view.asks, from })} />
    </div>
  )
}
