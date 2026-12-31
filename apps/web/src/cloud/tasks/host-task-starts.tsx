/**
 * What the web host adds to the page of a scheduled task (AUT-1, docs/cloud/start-a-task.md): its address and what came in, behind
 * `cloud.task_starts`. Their code loads with the first task that is opened; one that does not arrive leaves its place empty.
 */
import { lazy, Suspense, useMemo, type ComponentProps, type ComponentType } from 'react'
import type { TaskPartProps } from './AddressPart'
import type { HostTaskStarts } from '@/host/types'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { taskPageStore, useTaskPage, type TasksClient } from './task-page'

const Nothing: ComponentType<object> = () => null
const AddressPart = lazy<ComponentType<TaskPartProps>>(() => import('./AddressPart').then((module) => ({ default: module.AddressPart }), () => ({ default: Nothing })))
const CameInPart = lazy<ComponentType<TaskPartProps & Pick<ComponentProps<HostTaskStarts['CameIn']>, 'onOpenRun'>>>(() => import('./CameInPart').then((module) => ({ default: module.CameInPart }), () => ({ default: Nothing })))

export function hostTaskStarts({ orgId, workspaceId, client = platform }: { orgId: string; workspaceId: string; client?: TasksClient }): HostTaskStarts {
  const usePart = (taskId: string) => useMemo(() => {
    const place = { orgId, workspaceId, taskId }
    return { client, place, store: taskPageStore(client, place) }
  }, [taskId])
  return {
    useOn: () => useSetFlag('cloud.task_starts', orgId),
    useOutside(taskId) {
      const { overview } = useTaskPage(usePart(taskId).store)
      const [skipped, waiting, hasAddress] = [overview?.skipped, overview?.waiting?.count ?? 0, !!overview?.address]
      return useMemo(() => (skipped === undefined ? null : { skipped, waiting, hasAddress }), [skipped, waiting, hasAddress])
    },
    Address({ taskId }) {
      const part = usePart(taskId)
      return <Suspense fallback={null}><AddressPart key={taskId} {...part} /></Suspense>
    },
    CameIn({ taskId, onOpenRun }) {
      const part = usePart(taskId)
      return <Suspense fallback={null}><CameInPart key={taskId} {...part} onOpenRun={onOpenRun} /></Suspense>
    },
  }
}
