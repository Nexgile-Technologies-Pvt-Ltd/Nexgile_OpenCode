/**
 * CWK-8: **Build the next one**. The item that the button names was read a while ago, so a press asks the server again and opens the
 * question of a cloud run for the item that is next now, with why; a run begins only when the person starts it there.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CloudRun, SpecProjectDetail, WorkItemDetail, WorkItemNextAnswer, WorkItemNextItem } from '@nexgile/platform-client'
import { browserTimeZone } from '../../../format'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { navigateShell } from '../../../shell/router'
import { SpecsProblemNotice } from '../../components/parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { cloudRunPath, workItemPath } from '../../paths'
import { specsProblem, type SpecsProblem } from '../../specs-errors'
import { ItemLink } from '../ItemLink'
import { runWords } from '../model'
import { RunInCloudDialog } from '../RunInCloudDialog'
import { heldWords, nextOfPhase, wayMore, whyWords } from './next-words'

/** Which day it is where the person is decides which phase work goes on in. */
const here = (): { tz?: string } => {
  const tz = browserTimeZone()
  return tz ? { tz } : {}
}

/** Which item is next, read again whenever `seen` is another one. Null: not asked, not answered yet, or it could not be read. */
export function useNextAnswer(client: SpecsClient, orgId: string, projectId: string | null, seen: unknown): WorkItemNextAnswer | null {
  const [read, setRead] = useState<{ of: string; answer: WorkItemNextAnswer } | null>(null)
  useEffect(() => {
    if (!projectId) return
    let isWanted = true
    client.call('specs.workItems.next', { params: { orgId, projectId }, query: here() }).then(
      (answer) => { if (isWanted) setRead({ of: projectId, answer }) },
      () => { if (isWanted) setRead(null) }, // the list says what it could not read; a press asks again and says why
    )
    return () => { isWanted = false }
  }, [client, orgId, projectId, seen])
  return projectId && read?.of === projectId ? read.answer : null
}

type Step =
  | { is: 'asking' }
  | { is: 'run'; next: WorkItemNextItem; item: WorkItemDetail }
  | { is: 'none'; answer: NonNullable<ReturnType<typeof nextOfPhase>> }
  | { is: 'failed'; problem: SpecsProblem; phaseId: string | null | undefined }

export interface NextRun {
  isAsking: boolean
  /** Of this phase (null: of what has none); undefined: of the project. */
  start(phaseId?: string | null): void
  /** The question, or why there is none. */
  dialog: ReactNode
}

export function useNextRun({ client, org, project, onStarted }: { client: SpecsClient; org: CurrentOrg; /** Null: "My work", which has no next one. */ project: SpecProjectDetail | null; onStarted(itemKey: string, run: CloudRun): void }): NextRun {
  const { t, i18n } = useTranslation()
  const [step, setStep] = useState<Step | null>(null)
  const turn = useRef(0)
  useEffect(() => () => { turn.current = -1 }, [])
  const projectId = project?.id
  const start = useCallback((phaseId?: string | null) => {
    if (turn.current < 0 || !projectId) return
    const mine = ++turn.current
    const say = (next: Step) => { if (turn.current === mine) setStep(next) }
    setStep({ is: 'asking' })
    void (async () => {
      try {
        const answer = nextOfPhase(await client.call('specs.workItems.next', { params: { orgId: org.orgId, projectId }, query: here() }), phaseId) ?? { item: null, way: null }
        if (!answer.item) return say({ is: 'none', answer })
        say({ is: 'run', next: answer.item, item: await client.call('specs.workItems.get', { params: { orgId: org.orgId, key: answer.item.key } }) })
      } catch (error) {
        say({ is: 'failed', problem: specsProblem(error), phaseId })
      }
    })()
  }, [client, org.orgId, projectId])
  const close = useCallback(() => {
    turn.current += 1
    setStep(null)
  }, [])

  let dialog: ReactNode = null
  if (project && step?.is === 'run') {
    const { item, next } = step
    dialog = (
      <RunInCloudDialog
        client={client}
        orgId={org.orgId}
        orgSlug={org.slug}
        projectId={project.id}
        projectKey={project.key}
        itemKey={item.key}
        model={item.model}
        about={runWords(item)}
        lead={<span data-next-why=""><strong className="font-semibold">{item.title}</strong>{'. '}{whyWords(next, t, i18n.language || 'en')}</span>}
        assumptions={item.assumptions}
        oddities={item.oddities}
        onClose={close}
        onStarted={(run) => {
          close()
          onStarted(item.key, run)
        }}
        onView={(runId) => navigateShell(runId ? cloudRunPath(org.slug, project.key, item.key, runId) : workItemPath(org.slug, project.key, item.key))}
      />
    )
  } else if (project && (step?.is === 'none' || step?.is === 'failed')) {
    const way = step.is === 'none' ? step.answer.way : null
    dialog = (
      <SettingsDialog
        name="no-next-item"
        title={t(step.is === 'failed' ? 'specs.next.build' : 'specs.next.none')}
        onClose={close}
        actions={<SecondaryButton onClick={close}>{t('specs.cloudRun.dialog.close')}</SecondaryButton>}
      >
        {step.is === 'failed'
          ? <SpecsProblemNotice problem={step.problem} onRetry={() => start(step.phaseId)} />
          : way
            ? (
              <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-next-way={way.heldBy}>
                <p><ItemLink orgSlug={org.slug} projectKey={project.key} itemKey={way.key} className="font-medium underline underline-offset-2">{heldWords(way, t, i18n.language || 'en')}</ItemLink></p>
                <p className="text-foreground/70 [overflow-wrap:anywhere]">{wayMore(way, t)}</p>
              </div>
            )
            : <Notice tone="info">{t('specs.next.nothingLeft')}</Notice>}
      </SettingsDialog>
    )
  }
  return { isAsking: step?.is === 'asking', start, dialog }
}
