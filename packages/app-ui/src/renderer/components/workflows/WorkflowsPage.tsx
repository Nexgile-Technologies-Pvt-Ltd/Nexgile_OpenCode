import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ArrowLeft, Check, ChevronRight, CirclePause, CirclePlay, GitBranch, Play, Repeat, Search, Square, UserCheck, Workflow, X } from 'lucide-react'
import { useAppShellContext } from '@/context/AppShellContext'
import { useNavigation } from '@/contexts/NavigationContext'
import { navigateFromHere, routes } from '@/lib/navigate'
import { oneAtATime } from '@/lib/one-at-a-time'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Markdown } from '@/components/markdown'
import { formatMessageTime } from '@nexgile/ui'
import { PanelHeaderRow } from '@/components/app-shell/PanelHeaderRow'
import { workflowsEnabledAtom } from '@/atoms/workflows'
import { resolveNodeStatePill } from '@/components/app-shell/kanban/node-state-pill'
import { useInOrder } from '@/hooks/useInOrder'
import type {
  WorkflowListDto,
  WorkflowRunDetailDto,
  WorkflowRunSummaryDto,
  WorkflowStepDto,
  WorkflowSummaryDto,
} from '../../../shared/types'
import { canPause, canResume, canStop, hasEnded, isJson, RUN_STATUS_LABEL_KEYS, formatParams, stepReason } from './workflow-run-state'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import { useRoleAllows, useRoleCheck } from '@/host'

/** The view polls while it is open: runs advance in the background. */
const POLL_MS = 1500

/**
 * Workflows view (full width): the workspace's workflows (task.yaml) with their runs, a run
 * search, the bundled recipes, and — for the selected run — its step tree with Pause / Resume /
 * Stop and Approve / Reject on approval steps.
 */
export function WorkflowsPage({ selected }: { selected: { workflowSlug: string; runId: string } | null }) {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const { navigate } = useNavigation()
  const enabled = useAtomValue(workflowsEnabledAtom)
  const mayAddRecipes = useRoleAllows('tasks:installRecipe')
  const [query, setQuery] = React.useState('')
  const [list, setList] = React.useState<WorkflowListDto | null>(null)
  const [detail, setDetail] = React.useState<WorkflowRunDetailDto | null>(null)
  const [runFormFor, setRunFormFor] = React.useState<string | null>(null)

  const selectedSlug = selected?.workflowSlug
  const selectedRunId = selected?.runId
  const begin = useInOrder(JSON.stringify([activeWorkspaceId, query, selectedSlug, selectedRunId]))
  const refresh = React.useCallback(async () => {
    if (!activeWorkspaceId) return
    const isToShow = begin()
    try {
      const next = await window.electronAPI.listWorkflows(activeWorkspaceId, query)
      if (!isToShow()) return
      setList(next)
      if (selectedSlug && selectedRunId) {
        const run = await window.electronAPI.getWorkflowRun(activeWorkspaceId, selectedSlug, selectedRunId)
        if (isToShow()) setDetail(run)
      } else {
        setDetail(null)
      }
    } catch (err) {
      console.error('[Workflows] refresh failed:', err)
    }
  }, [activeWorkspaceId, query, selectedSlug, selectedRunId, begin])

  React.useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [refresh])

  // A double click asks once: a recipe is added, a run is started one time.
  const [once] = React.useState(oneAtATime)
  const act = React.useCallback(
    (action: () => Promise<unknown>) =>
      once(async () => {
        try {
          await action()
        } catch (err) {
          toast.error(t('workflows.actionFailed'), { description: err instanceof Error ? err.message : String(err) })
        }
        await refresh()
      }),
    [once, refresh, t],
  )

  const openRun = React.useCallback(
    (workflowSlug: string, runId: string) => navigate(routes.view.workflows({ workflowSlug, runId })),
    [navigate],
  )

  const installRecipe = React.useCallback(
    (recipeId: string, title: string) =>
      act(async () => {
        if (!activeWorkspaceId) return
        await window.electronAPI.installWorkflowRecipe(activeWorkspaceId, recipeId)
        toast.success(t('workflows.recipeAdded', { title }))
        setRunFormFor(recipeId)
      }),
    [act, activeWorkspaceId, t],
  )

  if (!enabled) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-gutter text-center">
        <Workflow className="size-6 text-tertiary" />
        <p className="max-w-md text-label text-secondary">{t('workflows.disabled')}</p>
        <Button type="button" variant="secondary" onClick={() => navigate(routes.view.settings('workspace'))}>
          {t('workflows.openSettings')}
        </Button>
      </div>
    )
  }

  const workflows = list?.workflows ?? []
  const recipes = list?.recipes ?? []
  const totalRuns = workflows.reduce((n, w) => n + w.runs.length, 0)

  return (
    <div className="flex h-full flex-col">
      {/* The panel's title row (PanelHeaderRow): at the window's right edge it keeps the corner free
          for the title-bar controls. Crowded, the title truncates and the search narrows. */}
      <PanelHeaderRow className="px-gutter" contentClassName="justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-label-lg font-semibold" title={t('workflows.title')}>{t('workflows.title')}</span>
          <span className="shrink-0 max-[16rem]:hidden text-label-sm tabular-nums text-tertiary">{t('workflows.runCount', { count: totalRuns })}</span>
        </div>
        <div className="relative w-64 min-w-0 max-w-[50%]">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" />
          <Input
            aria-label={t('workflows.searchRuns')}
            placeholder={t('workflows.searchRuns')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 pl-7"
          />
        </div>
      </PanelHeaderRow>

      <WorkflowPanes
        runOpen={selected !== null}
        onBack={() => navigate(routes.view.workflows())}
        list={<>
          {workflows.length === 0 && (
            <p className="text-center text-label text-tertiary only:pane-empty">{query.trim() ? t('workflows.noMatches') : mayAddRecipes ? t('workflows.noWorkflows') : t('workflows.noWorkflowsViewer')}</p>
          )}
          {workflows.map((wf) => (
            <WorkflowCard
              key={wf.slug}
              workflow={wf}
              selected={selected}
              formOpen={runFormFor === wf.slug}
              onToggleForm={() => setRunFormFor((cur) => (cur === wf.slug ? null : wf.slug))}
              onOpenRun={openRun}
              onStart={(params) =>
                act(async () => {
                  if (!activeWorkspaceId) return
                  const goFromHere = navigateFromHere()
                  const started = await window.electronAPI.startWorkflow(activeWorkspaceId, { slug: wf.slug, params })
                  setRunFormFor((cur) => (cur === wf.slug ? null : cur))
                  toast.success(t('workflows.started', { title: builtIn(wf.title) }))
                  goFromHere(routes.view.workflows({ workflowSlug: started.slug, runId: started.runId }))
                })
              }
            />
          ))}

          {recipes.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-label-sm font-semibold uppercase tracking-wide text-tertiary">{t('workflows.recipes')}</h2>
              {recipes.map((recipe) => (
                <div key={recipe.id} className="flex items-start justify-between gap-2 rounded-md border border-subtle p-2">
                  <div className="min-w-0">
                    <div className="break-words text-label font-medium">{builtIn(recipe.title)}</div>
                    <div className="line-clamp-2 text-label-sm text-tertiary">{builtIn(recipe.goal)}</div>
                  </div>
                  {mayAddRecipes && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={recipe.installed}
                      aria-label={`${t('workflows.useRecipe')}: ${builtIn(recipe.title)}`}
                      onClick={() => void installRecipe(recipe.id, builtIn(recipe.title))}
                    >
                      {recipe.installed ? t('workflows.recipeInstalled') : t('workflows.useRecipe')}
                    </Button>
                  )}
                </div>
              ))}
            </section>
          )}
        </>}
        run={detail ? (
          <RunDetail
            run={detail}
            onPause={() => act(() => window.electronAPI.pauseTask(activeWorkspaceId!, detail.slug, detail.runId))}
            onResume={() => act(() => window.electronAPI.resumeTask(activeWorkspaceId!, detail.slug, detail.runId))}
            onStop={() => act(() => window.electronAPI.stopTask(activeWorkspaceId!, detail.slug, detail.runId))}
            onDecide={(nodeId, decision) =>
              act(() => window.electronAPI.decideWorkflowApproval(activeWorkspaceId!, detail.slug, detail.runId, nodeId, decision))
            }
            onOpenSession={(sessionId) => navigate(routes.view.allSessions(sessionId))}
          />
        ) : (
          <div className="flex h-full items-center justify-center p-6 text-label text-tertiary">{t('workflows.selectRun')}</div>
        )}
      />
    </div>
  )
}

/**
 * The workflows and the selected run side by side. Where there is no room for both (a phone, or the page beside an open
 * editor) one of them has the whole width: the list, and an opened run with a way back to it.
 */
export function WorkflowPanes({ runOpen, onBack, list, run }: { runOpen: boolean; onBack: () => void; list: React.ReactNode; run: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="@container/workflows min-h-0 flex-1">
      <div className="flex h-full gap-4 px-gutter py-4">
        {/* Workflows, their runs, and recipes. The box scrolls, so it cuts what stands past its edge:
            the inner margin keeps the shadow of a button at the right edge whole. */}
        <div
          className={cn('-m-1 flex w-82 shrink-0 flex-col gap-4 overflow-y-auto p-1 @max-2xl/workflows:flex-1 @max-2xl/workflows:shrink', runOpen && '@max-2xl/workflows:hidden')}
          aria-label={t('workflows.title')}
          role="region"
        >
          {list}
        </div>
        {/* The selected run's step tree */}
        <div className={cn('flex min-w-0 flex-1 flex-col overflow-y-auto rounded-md border border-subtle', !runOpen && '@max-2xl/workflows:hidden')}>
          {runOpen && (
            <div className="px-2 pt-2 @2xl/workflows:hidden">
              <Button type="button" variant="ghost" size="sm" onClick={onBack}>
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                {t('workflows.title')}
              </Button>
            </div>
          )}
          {run}
        </div>
      </div>
    </div>
  )
}

function StatusPill({ status }: { status: string }) {
  const { t } = useTranslation()
  const key = RUN_STATUS_LABEL_KEYS[status]
  return (
    <span
      className={cn(
        'shrink-0 rounded px-1.5 py-0.5 text-label-sm font-medium',
        status === 'completed' && 'bg-success-tint text-success',
        status === 'failed' && 'bg-destructive-tint text-destructive',
        (status === 'running' || status === 'verifying') && 'bg-accent-tint text-accent',
        (status === 'paused' || status === 'interrupted') && 'bg-info-tint text-info',
        status === 'stopped' && 'bg-fill-hover text-secondary',
      )}
    >
      {key ? t(key) : status}
    </span>
  )
}

function WorkflowCard({
  workflow,
  selected,
  formOpen,
  onToggleForm,
  onOpenRun,
  onStart,
}: {
  workflow: WorkflowSummaryDto
  selected: { workflowSlug: string; runId: string } | null
  formOpen: boolean
  onToggleForm: () => void
  onOpenRun: (slug: string, runId: string) => void
  onStart: (params: Record<string, string>) => void
}) {
  const { t } = useTranslation()
  const mayStart = useRoleAllows('tasks:startWorkflow')
  const [values, setValues] = React.useState<Record<string, string>>({})
  return (
    <section className="flex flex-col gap-1.5" aria-label={builtIn(workflow.title)}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="break-words text-label font-semibold">{builtIn(workflow.title)}</div>
          <div className="truncate font-mono text-label-sm text-tertiary">{workflow.slug}</div>
        </div>
        {mayStart && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!workflow.valid}
            aria-label={`${t('workflows.run')}: ${builtIn(workflow.title)}`}
            onClick={onToggleForm}
          >
            <Play /> {t('workflows.run')}
          </Button>
        )}
      </div>
      {!workflow.valid && <div className="text-label-sm text-destructive">{workflow.errors.join('; ') || t('workflows.invalid')}</div>}
      {formOpen && (
        <form
          className="flex flex-col gap-2 rounded-md bg-fill-hover p-2"
          onSubmit={(e) => {
            e.preventDefault()
            onStart(Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')))
          }}
        >
          {workflow.params.map((p) => (
            <label key={p.name} className="flex flex-col gap-0.5 text-label-sm">
              <span>
                <span className="font-mono">{p.name}</span>
                {p.description && <span className="text-secondary"> · {p.description}</span>}
              </span>
              <Input
                aria-label={p.name}
                // What has no default must be filled in; the browser says so at the field.
                required={p.default === undefined}
                value={values[p.name] ?? ''}
                placeholder={p.default !== undefined ? t('workflows.paramDefault', { value: String(typeof p.default === 'string' ? p.default : JSON.stringify(p.default)) }) : p.enum?.join(' | ') ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
                className="h-8"
              />
            </label>
          ))}
          <Button type="submit" size="sm">
            {t('workflows.startRun')}
          </Button>
        </form>
      )}
      {workflow.runs.length === 0 ? (
        <div className="text-label-sm text-tertiary">{t('workflows.noRuns')}</div>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {workflow.runs.map((run) => (
            <RunRow
              key={run.runId}
              run={run}
              active={selected?.workflowSlug === run.slug && selected.runId === run.runId}
              onOpen={() => onOpenRun(run.slug, run.runId)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function RunRow({ run, active, onOpen }: { run: WorkflowRunSummaryDto; active: boolean; onOpen: () => void }) {
  const { t } = useTranslation()
  const params = formatParams(run.params)
  // The id is the start in milliseconds, which says nothing to a person; it stands in the run's own pane.
  const started = (run.startedAt && formatMessageTime(run.startedAt)) || run.runId
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? 'true' : undefined}
        className={cn('flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-fill-hover', active && 'bg-fill-hover')}
      >
        <span className="sr-only">{run.workflowTitle}</span>
        <StatusPill status={run.status} />
        <span className="min-w-0 flex-1 truncate text-label-sm">
          <span className="tabular-nums">{started}</span>
          {params && <span className="text-tertiary"> · {params}</span>}
        </span>
        {run.waitingApproval && <span className="size-1.5 shrink-0 rounded-full bg-info" title={t('workflows.waitingApproval')} />}
        <ChevronRight className="size-3.5 shrink-0 text-tertiary" />
      </button>
    </li>
  )
}

function RunDetail({
  run,
  onPause,
  onResume,
  onStop,
  onDecide,
  onOpenSession,
}: {
  run: WorkflowRunDetailDto
  onPause: () => void
  onResume: () => void
  onStop: () => void
  onDecide: (nodeId: string, decision: 'approved' | 'rejected') => void
  onOpenSession: (sessionId: string) => void
}) {
  const { t } = useTranslation()
  const may = useRoleCheck()
  const params = formatParams(run.params)
  const started = run.startedAt && formatMessageTime(run.startedAt)
  return (
    <div className="flex flex-col gap-3 p-4" aria-label={t('workflows.runDetail')} role="region">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-label-lg font-semibold">{run.workflowTitle}</h2>
            <StatusPill status={run.status} />
          </div>
          <div className="truncate font-mono text-label-sm text-tertiary">
            {run.slug} · {run.runId}{started && <> · <span className="font-sans">{t('workflows.startedAt', { time: started })}</span></>}
          </div>
          {params && (
            <div className="mt-1 text-label-sm text-secondary">
              {t('workflows.params')}: <span className="font-mono wrap-anywhere">{params}</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {may('tasks:pause') && (
            <Button type="button" variant="secondary" size="sm" aria-label={t('workflows.pause')} disabled={!canPause(run)} onClick={onPause}>
              <CirclePause /> {t('workflows.pause')}
            </Button>
          )}
          {may('tasks:resume') && (
            <Button type="button" variant="secondary" size="sm" aria-label={t('workflows.resume')} disabled={!canResume(run)} onClick={onResume}>
              <CirclePlay /> {t('workflows.resume')}
            </Button>
          )}
          {may('tasks:stop') && (
            <Button type="button" variant="secondary" size="sm" aria-label={t('workflows.stop')} disabled={!canStop(run)} onClick={onStop}>
              <Square /> {t('workflows.stop')}
            </Button>
          )}
        </div>
      </div>

      <h3 className="text-label-sm font-semibold uppercase tracking-wide text-tertiary">{t('workflows.steps')}</h3>
      <ol className="flex flex-col gap-1.5" aria-label={t('workflows.steps')}>
        {run.steps.map((step) => (
          <StepRow
            key={step.id}
            step={step}
            neverRun={step.state === 'pending' && hasEnded(run)}
            canDecide={step.state === 'waiting' && run.status !== 'stopped' && may('tasks:decideApproval')}
            onDecide={onDecide}
            onOpenSession={onOpenSession}
          />
        ))}
      </ol>
    </div>
  )
}

function StatePill({ state, neverRun }: { state: string; neverRun?: boolean }) {
  const { t } = useTranslation()
  const pill = resolveNodeStatePill(state)
  return (
    <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-label-sm font-medium', pill.className)}>
      {neverRun ? t('workflows.neverRun') : pill.labelKey ? t(pill.labelKey) : state}
    </span>
  )
}

function KindIcon({ kind }: { kind: string }) {
  const className = 'size-3.5 shrink-0 text-tertiary'
  if (kind === 'route') return <GitBranch className={className} />
  if (kind === 'loop') return <Repeat className={className} />
  // Not a check mark: that reads as "done" on a step that still waits for a person.
  if (kind === 'approval') return <UserCheck className={className} />
  if (kind === 'map') return <Workflow className={className} />
  return <span className="size-3.5 shrink-0" />
}

/**
 * What a step answered: an agent's text is Markdown, and a person approves a plan by reading it. Data
 * (a step with a schema, a list of kept items) stays as it is.
 */
function StepOutput({ text }: { text: string }) {
  if (isJson(text)) return <pre className="whitespace-pre-wrap text-label-sm">{text}</pre>
  return <Markdown>{text}</Markdown>
}

function StepRow({
  step,
  neverRun,
  canDecide,
  onDecide,
  onOpenSession,
}: {
  step: WorkflowStepDto
  neverRun: boolean
  canDecide: boolean
  onDecide: (nodeId: string, decision: 'approved' | 'rejected') => void
  onOpenSession: (sessionId: string) => void
}) {
  const { t } = useTranslation()
  const reason = stepReason(step)
  return (
    <li className="rounded-md border border-subtle p-2" aria-label={t('workflows.stepLabel', { title: builtIn(step.title), state: step.state })}>
      <div className="flex items-center gap-2">
        <KindIcon kind={step.iterations ? 'loop' : step.kind} />
        <span className="min-w-0 flex-1 truncate text-label font-medium">{builtIn(step.title)}</span>
        <span className="font-mono text-label-sm text-tertiary">{step.kind}</span>
        <StatePill state={step.state} neverRun={neverRun} />
        {step.sessionId && !step.items && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpenSession(step.sessionId!)}>
            {t('workflows.openSession')}
          </Button>
        )}
      </div>
      {reason && <div className="mt-1 text-label-sm text-tertiary">{reason}</div>}
      {step.chosen && <div className="mt-1 text-label-sm text-secondary">{t('workflows.routeChose', { targets: step.chosen.join(', ') || '—' })}</div>}
      {canDecide && (
        <div className="mt-2 flex items-center gap-2">
          <span className="text-label-sm text-info">{t('workflows.waitingApproval')}</span>
          <Button type="button" size="sm" aria-label={t('workflows.approve')} onClick={() => onDecide(step.id, 'approved')}>
            <Check /> {t('workflows.approve')}
          </Button>
          <Button type="button" variant="secondary" size="sm" aria-label={t('workflows.reject')} onClick={() => onDecide(step.id, 'rejected')}>
            <X /> {t('workflows.reject')}
          </Button>
        </div>
      )}
      {step.approval && step.approval !== 'waiting' && (
        <div className="mt-1 text-label-sm text-secondary">{step.approval === 'approved' ? t('workflows.approved') : t('workflows.rejected')}</div>
      )}
      {step.items && step.items.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1 border-l border-subtle pl-3">
          {step.items.map((item) => (
            <li key={item.index} className="flex items-center gap-2 text-label-sm">
              <span className="text-tertiary">{t('workflows.item', { n: item.index + 1 })}</span>
              <span className="min-w-0 flex-1 truncate font-mono" title={item.item}>{item.item}</span>
              <StatePill state={item.state} />
              {item.sessionId && (
                <Button type="button" variant="ghost" size="sm" onClick={() => onOpenSession(item.sessionId!)}>
                  {t('workflows.openSession')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {step.iterations && step.iterations.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1 border-l border-subtle pl-3">
          {step.iterations.map((it) => (
            <li key={it.iteration} className="flex items-center gap-2 text-label-sm">
              <span className="min-w-0 flex-1 text-tertiary">{t('workflows.iteration', { n: it.iteration })}</span>
              <span className="text-secondary">{t(`workflows.iterationResult.${it.result}`)}</span>
            </li>
          ))}
        </ul>
      )}
      {step.output && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-label-sm text-secondary">{t('workflows.output')}</summary>
          <div className="mt-1 max-h-96 select-text overflow-auto rounded bg-fill-hover p-3 text-label wrap-anywhere">
            <StepOutput text={step.output} />
            {step.outputCut && <p className="mt-2 text-label-sm text-secondary">{t('workflows.outputCut')}</p>}
          </div>
        </details>
      )}
    </li>
  )
}
