/**
 * Working on an item on this computer (HND-03, #435, steps 8 to 10): **Start as a thread** in a local checkout of its
 * repository (the project to run in when there are several, a folder the person chooses when there is none, the trust
 * prompt for an untrusted one), **Start as a spec task** when a local `tasks.md` task says `_Item: <KEY>_`, and the run
 * that is going: Open thread, "Status is now set by people", what waits to be sent and a comment that is Not sent,
 * with Retry.
 *
 * With `wholeStory` the start does every task that is left of the item's story (`WorkItemPlace.tsx` asks).
 *
 * Only the person's press starts anything. A refusal because someone else works on the item names them and offers
 * **Take over** (not for another person's cloud run).
 */
import { useCallback, useEffect, useState } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { FolderOpen, ListChecks, MessageSquareWarning, Play, SquareArrowOutUpRight } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FolderTrustBanner } from '@/components/app-shell/input/FolderTrustBanner'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { projectsAtom } from '@/atoms/projects'
import { projectOpenThreadAtom, projectPageOpenTabsAtom } from '@/atoms/project-page'
import type { WorkItemGetResult, WorkItemStartOptions, WorkItemStartRefusal, WorkItemStartResult, WorkItemsProblem } from '@nexgile/shared/cloud/work-items'
import { ProblemNote } from './ProblemNote'
import { STATUS_LABEL_KEYS, startRefusalView } from './work-items-view'

type Loaded = Extract<WorkItemGetResult, { ok: true }>
type StartKind = 'thread' | 'spec_task'

export function WorkItemRun({
  workspaceId,
  organisation,
  loaded,
  wholeStory,
  canStart,
  onChanged,
  announce,
  onSignIn,
}: {
  workspaceId: string
  organisation: string
  loaded: Loaded
  /** A start does every task that is left of the item's story. */
  wholeStory: boolean
  /** Start is offered (not while an agent in the cloud has the item, or the cloud is chosen). */
  canStart: boolean
  /** The item's page should be read again. */
  onChanged: () => void
  announce: (text: string) => void
  onSignIn: () => void
}) {
  const { t, i18n } = useTranslation()
  const { navigate } = useNavigation()
  const projects = useAtomValue(projectsAtom)
  const setOpenThread = useSetAtom(projectOpenThreadAtom)
  const setProjectTabs = useSetAtom(projectPageOpenTabsAtom)
  const { item, targets, run, specTask, queued } = loaded
  const [projectId, setProjectId] = useState<string>(() => targets.find(target => target.trusted)?.projectId ?? targets[0]?.projectId ?? '')
  const [busy, setBusy] = useState<StartKind | 'retry' | 'trust' | null>(null)
  const [problem, setProblem] = useState<{ problem: WorkItemsProblem; kind: StartKind; options: WorkItemStartOptions } | null>(null)
  const [refusal, setRefusal] = useState<{ refusal: WorkItemStartRefusal; kind: StartKind; options: WorkItemStartOptions } | null>(null)
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const list = new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' })
  const going = run && !run.ended && !run.gone ? run : null
  // What a start was refused for says nothing about another choice
  useEffect(() => {
    setProblem(null)
    setRefusal(null)
  }, [wholeStory, canStart])
  const chosen = targets.find(target => target.projectId === projectId) ?? targets[0]

  const openThread = useCallback((threadProjectId: string, threadId: string) => {
    const project = projects.find(p => p.config.id === threadProjectId)
    if (!project) {
      navigate(routes.view.projects())
      return
    }
    const slug = project.config.slug
    setOpenThread(prev => ({ ...prev, [slug]: { threadId } }))
    setProjectTabs(prev => ({ ...prev, [slug]: 'chat' }))
    navigate(routes.view.projects(slug))
  }, [projects, navigate, setOpenThread, setProjectTabs])

  const start = useCallback(async (kind: StartKind, options: WorkItemStartOptions) => {
    setBusy(kind)
    setProblem(null)
    setRefusal(null)
    try {
      const withOrganisation = { organisation, ...options }
      const result: WorkItemStartResult = kind === 'thread'
        ? await window.electronAPI.startWorkItemThread(workspaceId, item.key, withOrganisation)
        : await window.electronAPI.startWorkItemSpecTask(workspaceId, item.key, withOrganisation)
      if (result.ok) {
        announce(t(result.already ? 'specs.workItems.desktop.alreadyRunning' : kind === 'thread' ? 'specs.workItems.desktop.startedThread' : 'specs.workItems.desktop.startedSpecTask', { key: item.key }))
        onChanged()
      } else if ('problem' in result) {
        setProblem({ problem: result.problem, kind, options })
      } else {
        setRefusal({ refusal: result.refused, kind, options })
      }
    } catch (error) {
      setProblem({ problem: { code: 'unreachable', message: error instanceof Error ? error.message : String(error) }, kind, options })
    } finally {
      setBusy(null)
    }
  }, [workspaceId, organisation, item.key, announce, onChanged, t])

  const chooseFolder = useCallback(async () => {
    const folder = await window.electronAPI.openFolderDialog()
    if (folder) await start('thread', { folder, ...(wholeStory ? { wholeStory } : {}) })
  }, [start, wholeStory])

  const trustAndStart = useCallback(async (folder: string, kind: StartKind, options: WorkItemStartOptions) => {
    setBusy('trust')
    try {
      const result = await window.electronAPI.addTrustedFolder(folder)
      if (!result.success) throw new Error(result.error ?? '')
    } catch (error) {
      setBusy(null)
      setRefusal({ refusal: { code: 'other', message: error instanceof Error ? error.message : String(error) }, kind, options })
      return
    }
    await start(kind, options)
  }, [start])

  const retry = useCallback(async () => {
    setBusy('retry')
    try {
      const result = await window.electronAPI.retryWorkItem(workspaceId, item.key, organisation)
      if (!result.ok) setProblem({ problem: result.problem, kind: 'thread', options: {} })
      onChanged()
    } finally {
      setBusy(null)
    }
  }, [workspaceId, item.key, organisation, onChanged])

  const refusalView = refusal ? startRefusalView(refusal.refusal) : null
  const story = wholeStory ? { wholeStory } : {}
  const startedAt = going ? date.format(new Date(going.startedAt)) : ''

  return (
    <div className="flex flex-col gap-2" data-testid="work-item-run">
      {going && (
        <div className="flex flex-wrap items-center gap-2 text-label" data-testid="work-item-run-going">
          <span className="min-w-0">
            {going.kind === 'thread'
              ? t('specs.workItems.desktop.runThread', { date: startedAt })
              : t('specs.workItems.desktop.runSpecTask', { task: going.taskId ?? '', spec: going.specName ?? '', date: startedAt })}
            {going.story && <span className="block text-secondary" data-testid="work-item-run-story">{t('specs.workItems.desktop.runStory', { story: going.story.title, keys: list.format(going.story.keys) })}</span>}
          </span>
          {going.threadId && (
            <Button type="button" variant="ghost" size="sm" onClick={() => openThread(going.projectId, going.threadId!)} data-testid="work-item-open-thread">
              <SquareArrowOutUpRight /> {t('specs.workItems.desktop.openThread')}
            </Button>
          )}
        </div>
      )}
      {going && <p className="text-label-sm text-tertiary">{t('specs.workItems.desktop.everybodySees')}</p>}
      {run?.gone && <p className="text-label text-tertiary">{t('specs.workItems.desktop.notFound')}</p>}
      {run?.statusSetByPeople && !run.ended && (
        <p className="text-label" data-testid="work-item-status-by-people">
          <span className="font-medium">{t('specs.workItems.desktop.statusSetByPeople')}</span>
          <span className="text-secondary">{' · '}{t('specs.workItems.desktop.statusSetByPeopleHint')}</span>
        </p>
      )}
      {queued && (
        <p className="text-label text-secondary" data-testid="work-item-queued">
          {t('specs.workItems.desktop.queuedStatus', { status: t(STATUS_LABEL_KEYS[queued.status]) })}
        </p>
      )}
      {run?.pending?.prUrl && <p className="text-label text-secondary">{t('specs.workItems.desktop.queuedLink')}</p>}
      {(queued || run?.pending?.prUrl || run?.pending?.commentNotSent) && (
        <div className="flex flex-wrap items-center gap-2">
          {run?.pending?.commentNotSent && (
            <span className="flex items-center gap-1.5 text-label text-info" data-testid="work-item-comment-not-sent">
              <MessageSquareWarning className="size-3.5" /> {t('specs.workItems.desktop.commentNotSent')}
            </span>
          )}
          <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => void retry()} data-testid="work-item-retry">
            {busy === 'retry' && <Spinner className="size-3" />}
            {t('specs.workItems.page.retry')}
          </Button>
        </div>
      )}

      {!going && canStart && (
        <div className="flex flex-wrap items-center gap-2">
          {targets.length > 1 && (
            <Select value={chosen?.projectId ?? ''} onValueChange={setProjectId}>
              <SelectTrigger aria-label={t('specs.workItems.desktop.runIn')} className="h-8 w-56" data-testid="work-item-run-in">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="z-floating-menu">
                {targets.map(target => <SelectItem key={target.projectId} value={target.projectId}>{target.projectName}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {targets.length > 0 ? (
            <Button type="button" size="sm" disabled={busy !== null} onClick={() => void start('thread', { projectId: chosen!.projectId, ...story })} data-testid="work-item-start-thread">
              {busy === 'thread' ? <Spinner className="size-3" /> : <Play />}
              {t('specs.workItems.desktop.startThread')}
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={busy !== null} onClick={() => void chooseFolder()} data-testid="work-item-choose-folder">
              {busy === 'thread' ? <Spinner className="size-3" /> : <FolderOpen />}
              {t('specs.workItems.desktop.chooseFolder')}
            </Button>
          )}
          {specTask && !wholeStory && (
            <Button type="button" size="sm" variant="secondary" disabled={busy !== null} onClick={() => void start('spec_task', { projectId: specTask.projectId })} data-testid="work-item-start-spec-task">
              {busy === 'spec_task' ? <Spinner className="size-3" /> : <ListChecks />}
              {t('specs.workItems.desktop.startSpecTask')}
            </Button>
          )}
        </div>
      )}
      {!going && canStart && !wholeStory && specTask && (
        <p className="text-label-sm text-tertiary">{t('specs.workItems.desktop.specTaskLine', { task: specTask.taskId, spec: specTask.specName, title: specTask.title })}</p>
      )}

      {problem && (
        <ProblemNote
          problem={problem.problem}
          compact
          onRetry={() => void start(problem.kind, problem.options)}
          onTakeOver={() => void start(problem.kind, { ...problem.options, takeOver: true })}
          onSignIn={onSignIn}
        />
      )}
      {refusal && refusalView && (
        refusal.refusal.folder && (refusal.refusal.code === 'not_trusted' || refusal.refusal.code === 'folder_not_trusted') ? (
          <FolderTrustBanner
            folder={refusal.refusal.folder}
            message={t(refusalView.key, refusalView.values)}
            busy={busy !== null}
            onTrust={folder => void trustAndStart(folder, refusal.kind, refusal.options)}
            data-testid="work-item-trust-folder"
          />
        ) : (
          <p role="status" className="rounded-md bg-fill-hover px-3 py-2 text-label text-secondary" data-testid="work-item-start-refused" data-refusal={refusal.refusal.code}>
            {t(refusalView.key, refusalView.values)}
          </p>
        )
      )}
    </div>
  )
}
