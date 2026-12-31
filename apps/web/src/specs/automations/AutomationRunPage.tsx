/**
 * One run of an automation, `/o/:orgSlug/specs/:projectKey/automations/runs/<runId>` (SAG-04 step 8): what started
 * it, its status and why, when it was queued, started and finished, what it cost, what it was allowed (the run-as
 * person's rights then, narrowed by the restrictions), and what it did: the agent job and its document, the cloud
 * task's thread and work item, or the code the webhook's endpoint answered. Read again every 5 seconds while it is
 * going. Nothing here shows a prompt, a webhook body or a header.
 *
 * Its status (SHL-6), when it was and the way to its automation stand in the page's bar (`AutomationRunBar`).
 *
 * AUTO-1.3: an agent prompt run also shows its calls that waited for a person (Approve and Reject for the person it
 * runs as and the project's Admins and Owners) and its conversation, which the person it ran as reads here and
 * continues on the Agent page (`AgentRunParts`).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentJob, Automation, AutomationPendingCall, AutomationRun, AutomationsPause, CloudRun, SpecProjectDetail, SpecsRole, WorkspaceWorkRef } from '@nexgile/platform-client'
import { ProjectWorkInLine, waitingJob } from '../../cloud/line/JobInLine'
import { serverNow } from '../../server-clock'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { codeOf } from '../../shell/errors'
import { AnswerMarkdown } from '../agent/chat/AnswerMarkdown'
import { JobTrouble } from '../agent/JobTrouble'
import { STATUS_KEYS as JOB_STATUS_KEYS } from '../agent/model'
import { ROLE_KEYS, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL, SPECS_SECTION } from '../components/specs-styles'
import { allRepositories } from '../every-page'
import { useAnswerOrder } from '../hooks/answer-order'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { openThreadHref, RUN_STATUS_KEYS as CLOUD_RUN_STATUS_KEYS } from '../items/cloud-run-model'
import { WithProject } from '../pages/ProjectHomePage'
import { isDocumentKind, productPath, projectPath, specPath, workItemPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { dayOf } from '../versions/history-model'
import { searchOfActivity } from '../versions/timeline-model'
import { PendingCalls, RunConversation, type PendingCallsProps, type RunChat, type RunConversationProps } from './AgentRunParts'
import { AutomationRunBar } from './AutomationBar'
import { actionWords, agentChatOf, AUTOMATIONS_POLL_MS, cloudRunIdOf, firedRecordLink, firedTriggerNumber, firedWords, pendingCallProblem, permissionLines, runCostWords, runDuration, runIsGoing, runReasonWords, runTime, triggersOf, triggerWords, webhookWaits } from './model'
import { PauseBanner, RunReason, TestRunBadge } from './parts'

/** Where an agent job's document opens: its spec on that document, the product documents for steering, or null. */
export function jobDocumentHref(orgSlug: string, projectKey: string, job: Pick<AgentJob, 'target'>, specSlug: string | null): string | null {
  if (specSlug) return specPath(orgSlug, projectKey, specSlug, job.target && isDocumentKind(job.target) ? job.target : null)
  if (job.target?.startsWith('steering-')) return productPath(orgSlug, projectKey)
  return null
}

/** What the run's work became, once read: the agent job (and its spec's slug), or the cloud run. */
export interface RunWork {
  job: Pick<AgentJob, 'id' | 'status' | 'target'> | null
  specSlug: string | null
  cloudRun: (Pick<CloudRun, 'id' | 'status' | 'itemKey' | 'threadId' | 'workspaceId' | 'workspaceName' | 'mayOpen' | 'runnerProjectId'> & Partial<Pick<CloudRun, 'errorMessage'>>) | null
}

export interface RunDetailViewProps {
  orgSlug: string
  projectKey: string
  /** SGN-4.2: the project is a programme, whose agent has tools of its own. */
  programme?: boolean
  run: AutomationRun
  automation: Automation
  orgPause: AutomationsPause
  work: RunWork
  /** The names of the project's repositories, for the words of a push trigger. */
  repositories?: ReadonlyMap<string, string>
  /** AUTO-1.3: an agent prompt run's calls that waited for a person, and its conversation (null for another run). */
  calls?: PendingCallsProps | null
  conversation?: RunConversationProps | null
  /** Reads the run again, after its work was taken out of the line. */
  onRead?: () => void
}

/** TIM-4: what of the run may wait in line for a free workspace: its job, its task in the cloud, or the answer of the agent. */
export function runWorkInLine(projectId: string, work: Pick<RunWork, 'job' | 'cloudRun'>, conversation: Pick<RunConversationProps, 'chatId' | 'chat'> | null | undefined): WorkspaceWorkRef | null {
  const jobId = waitingJob(work.job)
  if (jobId) return { type: 'job', projectId, jobId }
  if (work.cloudRun?.status === 'queued') return { type: 'cloud_run', projectId, runId: work.cloudRun.id }
  const answer = conversation?.chat.status === 'ready' ? conversation.chat.messages.findLast((m) => m.role === 'agent') : undefined
  return conversation && answer?.status === 'streaming' && answer.text === '' ? { type: 'chat', projectId, chatId: conversation.chatId, messageId: answer.id } : null
}

function Line({ label, children, field }: { label: string; children: ReactNode; field: string }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-1.5 sm:grid-cols-[12rem_1fr]" data-run-field={field}>
      <dt className="text-label-sm text-foreground/70">{label}</dt>
      <dd className="min-w-0 break-words text-label-sm">{children}</dd>
    </div>
  )
}

export function RunDetailView({ orgSlug, projectKey, programme = false, run, automation, orgPause, work, repositories, calls, conversation, onRead }: RunDetailViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const deleted = t('specs.automations.person.deleted')
  const fired = firedWords(run, locale, (k) => t(k), deleted)
  const testsLink = firedRecordLink(run, orgSlug, projectKey)
  // AUTO-3: which of several triggers started it, in words
  const triggers = triggersOf(automation)
  const firedNumber = firedTriggerNumber(run, triggers)
  const firedTrigger = firedNumber ? triggerWords(triggers[firedNumber - 1]!, locale, (k, v) => t(k, v), (id) => repositories?.get(id) ?? null) : null
  const action = actionWords(automation.action, (k) => t(k))
  const duration = runDuration(run)
  const cloudHref = work.cloudRun ? openThreadHref(orgSlug, work.cloudRun) : null
  const jobHref = work.job ? jobDocumentHref(orgSlug, projectKey, work.job, work.specSlug) : null
  // what it changed without a press is in the history of the project, where a person can take it back (#1865)
  const day = run.startedAt ? dayOf(run.startedAt) : null
  const historyHref = day && automation.action.type !== 'webhook' ? `${projectPath(orgSlug, projectKey)}/history${searchOfActivity({ by: 'automation', since: day, until: run.finishedAt ? dayOf(run.finishedAt) : day })}` : null
  const waitsToSend = webhookWaits(run, automation.action, serverNow())
  return (
    <section className="flex flex-col gap-4" data-automation-run-page={run.id}>
      <PauseBanner pause={orgPause} orgSlug={orgSlug} />
      {(run.test || runReasonWords(run) !== null) && (
        <div className="flex flex-wrap items-center gap-2 text-label-sm">
          {run.test && <TestRunBadge />}
          <RunReason run={run} />
        </div>
      )}
      {onRead && <ProjectWorkInLine projectId={automation.projectId} work={runWorkInLine(automation.projectId, work, conversation)} onChanged={onRead} />}
      {run.status === 'failed' && run.errorCode === 'turn_failed' && <JobTrouble projectId={automation.projectId} errorCode={run.errorCode} at={run.startedAt ?? run.createdAt} />}
      <dl className={`${SPECS_PANEL} divide-y divide-border px-4 py-1.5 sm:px-5`} aria-label={t('specs.automations.run.label')}>
        <Line label={t('specs.automations.run.fired')} field="fired">
          {t(fired.key, fired.values)}
          {testsLink && (
            <>
              {' '}
              <ShellLink href={testsLink.href} className="underline underline-offset-2" data-run-tests-link="">
                {t(testsLink.key, testsLink.values)}
              </ShellLink>
            </>
          )}
          {firedNumber && firedTrigger && (
            <span className="block text-foreground/70" data-run-fired-trigger={firedNumber}>
              {t('specs.automations.run.firedTrigger', { n: firedNumber, trigger: t(firedTrigger.key, firedTrigger.values) })}
            </span>
          )}
          {run.test && <span className="block text-foreground/70">{t('specs.automations.run.testNote')}</span>}
          {run.chainDepth > 0 && <span className="block text-foreground/70">{t('specs.automations.run.chain', { depth: run.chainDepth })}</span>}
        </Line>
        <Line label={t('specs.automations.run.action')} field="action">
          {t(action.key, action.values)}
        </Line>
        <Line label={t('specs.automations.run.queuedAt')} field="queued">
          {runTime(run.createdAt, locale)}
        </Line>
        <Line label={t('specs.automations.run.startedAt')} field="started">
          {runTime(run.startedAt, locale)}
        </Line>
        <Line label={t('specs.automations.run.finishedAt')} field="finished">
          {runTime(run.finishedAt, locale)}
          {duration && <span className="text-foreground/70"> · {t('specs.automations.run.took', { duration })}</span>}
        </Line>
        <Line label={t('specs.automations.run.cost')} field="cost">
          {runCostWords(run, t('specs.agent.price.notKnown')) ?? '—'}
        </Line>
        {historyHref && (
          <Line label={t('specs.automations.run.changed')} field="changed">
            <ShellLink href={historyHref} className="underline underline-offset-2" data-run-history-link="">
              {t('specs.automations.run.changedLink')}
            </ShellLink>
          </Line>
        )}
        {run.agentJobId && (
          <Line label={t('specs.automations.run.agentJob')} field="agent-job">
            <span className="flex flex-wrap items-center gap-2">
              {work.job ? <span data-run-job-status={work.job.status}>{t(JOB_STATUS_KEYS[work.job.status])}</span> : <span>{t('specs.automations.run.jobUnknown')}</span>}
              {jobHref && (
                <ShellLink href={jobHref} className="underline underline-offset-2" data-run-job-link="">
                  {t('specs.automations.run.openDocument')}
                </ShellLink>
              )}
            </span>
          </Line>
        )}
        {cloudRunIdOf(run) && (
          <Line label={t('specs.automations.run.cloudTask')} field="cloud-task">
            <span className="flex flex-wrap items-center gap-2">
              {work.cloudRun ? <span data-run-cloud-status={work.cloudRun.status}>{t(CLOUD_RUN_STATUS_KEYS[work.cloudRun.status])}</span> : <span>{t('specs.automations.run.cloudUnknown')}</span>}
              {cloudHref && (
                <ShellLink href={cloudHref} className="underline underline-offset-2" data-run-thread-link="">
                  {t('specs.automations.run.openThread')}
                </ShellLink>
              )}
              {work.cloudRun?.itemKey && (
                <ShellLink href={workItemPath(orgSlug, projectKey, work.cloudRun.itemKey)} className="underline underline-offset-2" data-run-item-link="">
                  {work.cloudRun.itemKey}
                </ShellLink>
              )}
            </span>
          </Line>
        )}
        {/* the thread's own words: why it failed, or the answer of one that opened no pull request */}
        {work.cloudRun?.errorMessage && (
          <Line label={t('specs.automations.run.cloudReport')} field="cloud-report">
            {/* the answer is Markdown, as in the chat; why it failed can be the output of a command, line by line */}
            {work.cloudRun.status === 'finished'
              ? <AnswerMarkdown text={work.cloudRun.errorMessage} citations={[]} place={null} />
              : <span className="whitespace-pre-line">{work.cloudRun.errorMessage}</span>}
          </Line>
        )}
        {automation.action.type === 'webhook' && (run.webhookStatus !== null || waitsToSend) && (
          <Line label={t('specs.automations.run.webhook')} field="webhook">
            {run.webhookStatus !== null && <span className="block">{t('specs.automations.run.webhookAnswered', { status: run.webhookStatus })}</span>}
            {waitsToSend && <span className="block" data-run-webhook-waits="">{t('specs.automations.run.webhookWaits')}</span>}
          </Line>
        )}
      </dl>
      {calls && <PendingCalls {...calls} />}
      {conversation && <RunConversation {...conversation} />}
      <section className={SPECS_SECTION} data-run-permissions="">
        <h2 className="text-label-lg font-semibold">{t('specs.automations.run.permissions')}</h2>
        {run.effectivePermissions ? (
          <>
            <p className="text-label-sm text-foreground/70">{t('specs.automations.run.permissionsIntro')}</p>
            <dl className="divide-y divide-border rounded-md border border-border px-3">
              {permissionLines(run.effectivePermissions, (k) => t(k), (role) => (Object.hasOwn(ROLE_KEYS, role) ? ROLE_KEYS[role as SpecsRole] : null), programme).map((line) => (
                <Line key={line.key} label={t(line.key)} field={line.key.slice(line.key.lastIndexOf('.') + 1)}>
                  {line.value}
                </Line>
              ))}
            </dl>
          </>
        ) : (
          <p className="text-label-sm text-foreground/70">{t('specs.automations.run.permissionsNone')}</p>
        )}
      </section>
    </section>
  )
}

type Loaded =
  | { status: 'loading' }
  | { status: 'ready'; run: AutomationRun; automation: Automation; orgPause: AutomationsPause; pendingCalls: AutomationPendingCall[]; canDecide: boolean }
  | { status: 'error'; error: unknown }

const NO_WORK: RunWork = { job: null, specSlug: null, cloudRun: null }

function RunScreen({ org, project, runId, client }: { org: CurrentOrg; project: SpecProjectDetail; runId: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id ?? null
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [work, setWork] = useState<RunWork>(NO_WORK)
  const [chat, setChat] = useState<RunChat>({ status: 'loading' })
  const [deciding, setDeciding] = useState<string | null>(null)
  const [callProblem, setCallProblem] = useState<{ callId: string; problem: SpecsProblem } | null>(null)
  // a decision is sent once, also on a double click (the buttons are disabled only once React renders)
  const decidingRef = useRef(false)

  const chatOrder = useAnswerOrder()
  const loadChat = useCallback(
    async (chatId: string) => {
      const counts = chatOrder.ask()
      try {
        const detail = await client.call('specs.agentChats.get', { params: { orgId: org.orgId, chatId } })
        if (counts()) setChat({ status: 'ready', messages: detail.messages })
      } catch (error) {
        if (!counts()) return
        // deleted by its owner (a chat that is not theirs answers 404 too)
        setChat(codeOf(error) === 'not_found' ? { status: 'gone' } : { status: 'error', problem: specsProblem(error) })
      }
    },
    [chatOrder, client, org.orgId],
  )

  const order = useAnswerOrder()
  const load = useCallback(async () => {
    const counts = order.ask()
    try {
      const answer = await client.call('specs.automations.run', { params: { orgId: org.orgId, runId } })
      if (!counts()) return
      if (answer.automation.projectId !== project.id) throw Object.assign(new Error('not found'), { status: 404, code: 'not_found' })
      setLoaded({ status: 'ready', ...answer })
      // AUTO-1.3: the conversation, for the person it ran as only (chats are personal)
      const conversation = agentChatOf(answer.run, answer.automation)
      if (conversation && me && conversation.ownerId === me) void loadChat(conversation.chatId)
      // what the work became; a part that cannot be read stays "not known"
      const next: RunWork = { ...NO_WORK }
      if (answer.run.agentJobId) {
        try {
          const { job } = await client.call('specs.agentJobs.get', { params: { orgId: org.orgId, jobId: answer.run.agentJobId } })
          next.job = job
          if (job.specId) next.specSlug = (await client.call('specs.specs.get', { params: { orgId: org.orgId, specId: job.specId } })).slug
        } catch {
          // the job or its spec was deleted, or the person may not read it
        }
      }
      const cloudRunId = cloudRunIdOf(answer.run)
      if (cloudRunId) {
        try {
          next.cloudRun = (await client.call('specs.cloudRuns.get', { params: { orgId: org.orgId, runId: cloudRunId } })).run
        } catch {
          // the run is gone or not readable
        }
      }
      if (counts()) setWork(next)
    } catch (error) {
      if (!counts()) return
      // what is on the screen stays when only a later read fails, and the next one asks again
      setLoaded((l) => (l.status === 'ready' && specsProblem(error).retryable ? l : { status: 'error', error }))
    }
  }, [client, order, org.orgId, project.id, runId, me, loadChat])

  useEffect(() => {
    void load()
  }, [load])

  const decide = async (callId: string, op: () => Promise<{ pendingCall: AutomationPendingCall; run: AutomationRun }>) => {
    if (decidingRef.current) return
    decidingRef.current = true
    setDeciding(callId)
    setCallProblem(null)
    try {
      const answer = await op()
      order.changed()
      setLoaded((l) => (l.status === 'ready' ? { ...l, run: answer.run, pendingCalls: l.pendingCalls.map((c) => (c.id === callId ? answer.pendingCall : c)) } : l))
    } catch (error) {
      setCallProblem({ callId, problem: pendingCallProblem(error) })
    } finally {
      decidingRef.current = false
      setDeciding(null)
      // what the others decided meanwhile, and the run as it goes on
      void load()
    }
  }

  const pushed = loaded.status === 'ready' && loaded.run.triggerSummary.type === 'code_push'
  const [repositories, setRepositories] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    if (!pushed) return
    let live = true
    allRepositories(client, { orgId: org.orgId, projectId: project.id }).then(
      (items) => live && setRepositories(new Map(items.map((r) => [r.gitRepositoryId, r.fullName]))),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, org.orgId, project.id, pushed])

  const going = loaded.status === 'ready' && runIsGoing(loaded.run)
  useEffect(() => {
    if (!going) return
    const timer = setInterval(() => void load(), AUTOMATIONS_POLL_MS)
    return () => clearInterval(timer)
  }, [going, load])

  const title = loaded.status === 'ready' ? t('specs.automations.run.title', { name: loaded.automation.name }) : undefined
  const conversation = loaded.status === 'ready' ? agentChatOf(loaded.run, loaded.automation) : null
  const ownerName = loaded.status === 'ready' && conversation ? (conversation.ownerId === loaded.automation.runAs?.userId ? (loaded.automation.runAs?.name ?? null) : null) : null
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="automations"
      title={title}
      bar={(
        <AutomationRunBar
          org={org}
          project={project}
          title={title ?? t('specs.automations.run.label')}
          run={loaded.status === 'ready' ? loaded.run : null}
          automation={loaded.status === 'ready' ? loaded.automation : null}
          now={serverNow()}
        />
      )}
    >
      {loaded.status === 'loading' && <SkeletonRows rows={4} label={t('specs.automations.loading')} />}
      {loaded.status === 'error' && <SpecsProblemNotice problem={specsProblem(loaded.error)} onRetry={() => void load()} />}
      {loaded.status === 'ready' && (
        <RunDetailView
          orgSlug={org.slug}
          projectKey={project.key}
          programme={project.kind === 'programme'}
          run={loaded.run}
          automation={loaded.automation}
          orgPause={loaded.orgPause}
          repositories={repositories}
          work={work}
          onRead={() => void load()}
          calls={
            loaded.automation.action.type === 'agent_prompt' || loaded.pendingCalls.length > 0
              ? {
                  orgSlug: org.slug,
                  projectKey: project.key,
                  calls: loaded.pendingCalls,
                  canDecide: loaded.canDecide,
                  deciding,
                  problem: callProblem,
                  onApprove: (callId) => void decide(callId, () => client.call('specs.automations.approveCall', { params: { orgId: org.orgId, runId, callId } })),
                  onReject: (callId, note) => void decide(callId, () => client.call('specs.automations.rejectCall', { params: { orgId: org.orgId, runId, callId }, body: note.trim() ? { note: note.trim() } : {} })),
                }
              : null
          }
          conversation={
            conversation
              ? { orgSlug: org.slug, projectKey: project.key, chatId: conversation.chatId, isOwner: me !== null && conversation.ownerId === me, ownerName, chat, onRetry: () => void loadChat(conversation.chatId) }
              : null
          }
        />
      )}
    </ProjectFrame>
  )
}

export default function AutomationRunPage({ projectKey, runId, client = platform }: { projectKey: string; runId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <RunScreen key={`${org.orgId}:${project.id}:${runId}`} org={org} project={project} runId={runId} client={client} />} />
}
