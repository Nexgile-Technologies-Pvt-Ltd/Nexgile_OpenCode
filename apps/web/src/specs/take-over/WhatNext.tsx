/**
 * WLK-1: how it goes on once every page of the list is in the project. Who took over what a chat wrote was left with "Nothing waits here any more", though
 * the plan that these pages belong to was only begun: then it goes on from here. What a long run wrote has a report, which says what to decide first.
 * It reads what it needs when it shows, which is right after the last page was taken over.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { agentDrawerSnapshot, questionContext } from '../agent/chat/drawer-state'
import { startGetStarted } from '../agent/chat/get-started'
import { goesOn, GoOnWithPlan, useWorkflowView } from '../agent/chat/GetStarted'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { runReportPath } from '../paths'
import { seesLess } from '../permissions'
import { withReport } from '../recovery/run-report'
import type { PagesOf } from './model'

interface NextProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
}

function OfChat({ org, project, client }: NextProps) {
  const { t } = useTranslation()
  const { view } = useWorkflowView(client, org.orgId, project.id, !seesLess(project))
  if (!goesOn(view)) return null
  return <GoOnWithPlan onStart={(from) => startGetStarted({ orgId: org.orgId, projectId: project.id, words: t('specs.agent.getStarted.words'), context: () => questionContext(agentDrawerSnapshot()), asks: view?.asks, from })} />
}

function OfRun({ org, project, client, runId }: NextProps & { runId: string }) {
  const { t } = useTranslation()
  const [hasReport, setHasReport] = useState(false)
  useEffect(() => {
    let isHere = true
    // a run that still writes has none yet, and without an answer the way to the run itself stays
    void client.call('specs.recovery.get', { params: { orgId: org.orgId, projectId: project.id, runId } }).then(
      (run) => isHere && setHasReport(withReport([run]).length > 0),
      () => undefined,
    )
    return () => {
      isHere = false
    }
  }, [client, org.orgId, project.id, runId])
  return hasReport ? <ShellLink href={runReportPath(org.slug, project.key, runId)} className={PRIMARY_BUTTON_CLASS} data-take-over-report="">{t('specs.recovery.report.open')}</ShellLink> : null
}

/** Nothing for what others sent: it is their work that goes on. */
export function WhatNext({ of, ...props }: NextProps & { of: PagesOf }) {
  return 'sent' in of ? null : 'run' in of ? <OfRun {...props} runId={of.run} /> : <OfChat {...props} />
}
