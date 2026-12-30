/**
 * What a cloud run waits for, why it ended, and the way on, in sentences: the same in the panel of a run without steps, in the box of the
 * item and on the run's page (CWK-2). `RunWays` are the buttons that go with them.
 */
import { useTranslation } from 'react-i18next'
import { CLOUD_RUN_AI_WAITS, cloudRunAiWait, type CloudRun } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { ProjectWorkInLine } from '../../../cloud/line/JobInLine'
import { useOptionalCurrentOrg } from '../../../shell/OrgRoute'
import { AnswerMarkdown } from '../../agent/chat/AnswerMarkdown'
import { mayConnect } from '../../agent/missing-ai'
import { ShellLink } from '../../components/parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { someOf } from '../../some-of'
import { awaitsPullRequest, HELD_KEYS, openThreadHref, resumeHref, runEndKey, threadGoesOn, trustHref, waitsForOthers, waitsForRoom, waitsForWork } from '../cloud-run-model'
import { TryNow } from './TryNow'

export const RUN_LINK = 'inline-flex h-8 items-center rounded-md border border-border bg-background px-3 text-label-sm hover:bg-foreground/5'

export interface RunNotesProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  projectKey: string
  run: CloudRun
  now: number
}

/** Nothing moves until someone answers in the thread, and this person can open it. */
export const asksInThread = (orgSlug: string, run: CloudRun): boolean => (run.status === 'needs_you' || threadGoesOn(run) === 'asks') && openThreadHref(orgSlug, run) !== null

export function RunNotes({ client, orgId, orgSlug, projectKey, run, now }: RunNotesProps) {
  const { t } = useTranslation()
  const end = runEndKey(run)
  const trust = trustHref(orgSlug, projectKey, run)
  const resume = resumeHref(orgSlug, run)
  const held = waitsForRoom(run)
  const wait = cloudRunAiWait(run)
  const org = useOptionalCurrentOrg()
  const mayRepair = org !== null && mayConnect(org)
  return (
    <>
      {/* TIM-4: Stop stands beside these notes, and takes it out of the line */}
      {run.status === 'queued' && !held && run.waitsFor.length === 0 && <ProjectWorkInLine client={client} projectId={run.projectId} work={{ type: 'cloud_run', projectId: run.projectId, runId: run.id }} canStop={false} />}
      {run.statusSync === 'off' && <p className="text-label-sm" data-run-status-by-people="">{t('specs.cloudRun.panel.statusByPeople')}</p>}
      {end && (
        <div className="flex flex-col gap-1 text-label-sm" data-run-end={run.errorCode ?? 'other'}>
          <p className="font-medium">{t(end)}</p>
          {trust ? <p className="text-foreground/70">{t('specs.cloudRun.panel.trustHint')}</p> : run.errorMessage && run.errorMessage !== t(end) && <p className="whitespace-pre-line break-words text-foreground/70">{run.errorMessage}</p>}
          {resume && <p className="text-foreground/70">{t('specs.cloudRun.panel.resumeHint')}</p>}
        </div>
      )}
      {wait && (
        <div className="flex flex-col gap-1 text-label-sm" data-run-tries-again={wait}>
          {/* What stands in the way first ("add credit to go on"): that the model did not answer is only what follows from it */}
          {run.errorMessage && <p className="whitespace-pre-line break-words font-medium" data-run-wait-reason="">{t('specs.cloudRun.waits.why', { reason: run.errorMessage })}</p>}
          <p className={run.errorMessage ? 'text-foreground/70' : 'font-medium'}>{t(CLOUD_RUN_AI_WAITS[wait])}</p>
          {wait === 'ai_failed' && mayRepair && <ShellLink href={`/o/${encodeURIComponent(orgSlug)}/settings/ai`} className={`self-start ${RUN_LINK}`} data-run-ai-settings="">{t('specs.agent.setup.openSettings')}</ShellLink>}
          {run.mayTryNow && <TryNow key={run.id} client={client} orgId={orgId} run={run} />}
        </div>
      )}
      {run.status === 'finished' && run.mode === 'chat' && <p className="text-label-sm" data-run-answered="">{t('specs.cloudRun.panel.answered')}</p>}
      {run.status === 'finished' && run.mode !== 'chat' && !run.prUrl && !awaitsPullRequest(run, now) && run.errorMessage && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-run-no-pr="">
          <p>{t('specs.cloudRun.panel.noPullRequest')}</p>
          <AnswerMarkdown text={run.errorMessage} citations={[]} place={null} />
        </div>
      )}
      {waitsForWork(run) && <p className="text-label-sm" data-run-waits-for-work="">{t('specs.cloudRun.panel.waitsForWork', { keys: someOf(run.waitsFor, t), count: run.waitsFor.length })}</p>}
      {held && <p className="text-label-sm" data-run-held={held}>{t(HELD_KEYS[held])}</p>}
      {waitsForOthers(run, now) && <p className="text-label-sm" data-run-waits="">{t('specs.cloudRun.panel.waitsForTurn')}</p>}
      {threadGoesOn(run) === 'works' && <p className="text-label-sm" data-run-works-again="">{t('specs.cloudRun.panel.worksAgain')}</p>}
      {asksInThread(orgSlug, run) && <p className="text-label-sm" data-run-asks="">{t('specs.cloudRun.panel.needsYou')}</p>}
    </>
  )
}

/** Trust the repository, open the workspace, open the thread: each only for who can, and when it helps. */
export function RunWays({ orgSlug, projectKey, run }: Omit<RunNotesProps, 'client' | 'orgId' | 'now'>) {
  const { t } = useTranslation()
  const trust = trustHref(orgSlug, projectKey, run)
  const resume = resumeHref(orgSlug, run)
  const thread = openThreadHref(orgSlug, run)
  return (
    <>
      {trust && <ShellLink href={trust} className={RUN_LINK} data-run-trust="">{t('specs.cloudRun.panel.trust')}</ShellLink>}
      {resume && <ShellLink href={resume} className={RUN_LINK} data-run-resume="">{t('specs.cloudRun.panel.openWorkspace')}</ShellLink>}
      {thread && <ShellLink href={thread} className={asksInThread(orgSlug, run) ? `${PRIMARY_BUTTON_CLASS} h-8 px-3 text-label-sm` : RUN_LINK} data-run-open-thread="">{t('specs.cloudRun.panel.openThread')}</ShellLink>}
    </>
  )
}

/** The end of the list of earlier runs: the way to those that were not read yet. */
export function OlderRuns({ onOlder }: { onOlder?: (() => void) | undefined }) {
  const { t } = useTranslation()
  if (!onOlder) return null
  return (
    <SecondaryButton
      className="mt-2 h-8 !px-3 text-label-sm"
      onClick={(event) => {
        // the button goes away with the press: the heading of the list keeps the focus
        event.currentTarget.closest('details')?.querySelector('summary')?.focus()
        onOlder()
      }}
      data-run-history-older=""
    >
      {t('specs.cloudRun.panel.older')}
    </SecondaryButton>
  )
}
