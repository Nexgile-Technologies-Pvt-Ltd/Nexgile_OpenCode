/**
 * What the web host adds to the page of a scheduled task (AUT-1 and AUT-2, docs/cloud/start-a-task.md): all that starts it, its address, what looks at a message first (AUT-4) and what came in, behind
 * `cloud.task_starts`. Their code and their texts load with the first task that is opened; one that does not arrive leaves its place empty.
 */
import { lazy, Suspense, useMemo, type ComponentProps, type ComponentType } from 'react'
import type { TaskPartProps } from './AddressPart'
import type { HostTaskStarts } from '@/host/types'
import { i18n } from '@nexgile/shared/i18n'
import { withCoworkStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { taskPageStore, useTaskPage, type TasksClient } from './task-page'

const Nothing: ComponentType<object> = () => null
const AddressPart = lazy<ComponentType<TaskPartProps>>(() => withCoworkStrings(i18n, () => import('./AddressPart'))().then((module) => ({ default: module.AddressPart }), () => ({ default: Nothing })))
const CheckPart = lazy<ComponentType<TaskPartProps>>(() => withCoworkStrings(i18n, () => import('./check/CheckPart'))().then((module) => ({ default: module.CheckPart }), () => ({ default: Nothing })))
const CameInPart = lazy<ComponentType<TaskPartProps & Pick<ComponentProps<HostTaskStarts['CameIn']>, 'onOpenRun'>>>(() => withCoworkStrings(i18n, () => import('./CameInPart'))().then((module) => ({ default: module.CameInPart }), () => ({ default: Nothing })))

type OwnStarts = Omit<ComponentProps<HostTaskStarts['When']>, 'taskId'>
/** Without the code of the card, what the task has of its own is still said. */
const OnlyOwn: ComponentType<OwnStarts> = ({ own }) => (
  <ul className="flex flex-col gap-1 px-1 text-label text-foreground">{own.map(({ type, details }) => <li key={type}>{details.join(' · ')}</li>)}</ul>
)
const WhenPart = lazy<ComponentType<TaskPartProps & OwnStarts & { orgSlug: string }>>(() => withCoworkStrings(i18n, () => import('./triggers/WhenPart'))().then((module) => ({ default: module.WhenPart }), () => ({ default: OnlyOwn })))

export function hostTaskStarts({ orgId, orgSlug, workspaceId, client = platform }: { orgId: string; orgSlug: string; workspaceId: string; client?: TasksClient }): HostTaskStarts {
  const usePart = (taskId: string) => useMemo(() => {
    const place = { orgId, workspaceId, taskId }
    return { client, place, store: taskPageStore(client, place) }
  }, [taskId])
  return {
    useOn: () => useSetFlag('cloud.task_starts', orgId),
    useOutside(taskId) {
      const { overview } = useTaskPage(usePart(taskId).store)
      const [skipped, waiting, canStart] = [overview?.skipped, overview?.waiting?.count ?? 0, !!overview?.address || (overview?.triggers.length ?? 0) > 0]
      return useMemo(() => (skipped === undefined ? null : { skipped, waiting, canStart }), [skipped, waiting, canStart])
    },
    When({ taskId, ...own }) {
      const part = usePart(taskId)
      return <Suspense fallback={null}><WhenPart key={taskId} {...part} {...own} orgSlug={orgSlug} /></Suspense>
    },
    Address({ taskId }) {
      const part = usePart(taskId)
      return <Suspense fallback={null}><AddressPart key={taskId} {...part} /></Suspense>
    },
    Check({ taskId }) {
      const part = usePart(taskId)
      return <Suspense fallback={null}><CheckPart key={taskId} {...part} /></Suspense>
    },
    CameIn({ taskId, onOpenRun }) {
      const part = usePart(taskId)
      return <Suspense fallback={null}><CameInPart key={taskId} {...part} onOpenRun={onOpenRun} /></Suspense>
    },
  }
}
