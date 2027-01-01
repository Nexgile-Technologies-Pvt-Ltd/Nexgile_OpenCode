/** The tasks that somebody can start with a watched number: those of their own workspaces, as `tasks.triggers.add` lets them (USE-6). */
import type { Workspace } from '@nexgile/platform-client'
import { addRouteParts, type platform } from '../../shell/platform'
import { mayInWorkspace } from '../../cloud/agents/agents-model'
import type { Task } from './draft'

/** What only the form of a watched number asks for, outside the map's own routes: three small files, and not the schemas of all routes. */
addRouteParts({
  'workspaces.list': async () => (await import('@nexgile/platform-client/schemas/workspaces')).WORKSPACE_ROUTES,
  'tasks.list': async () => (await import('@nexgile/platform-client/schemas/task-starts')).TASK_START_ROUTES,
  'tasks.triggers.': async () => (await import('@nexgile/platform-client/schemas/task-triggers')).TASK_TRIGGER_ROUTES,
})

export type WatchClient = Pick<typeof platform, 'call'>
/** So many workspaces are looked through. A task of another one gets its start on its own page. */
const WORKSPACES = 60
const AT_ONCE = 4

export async function ownTasks(client: WatchClient, orgId: string, signal?: AbortSignal): Promise<{ tasks: Task[]; isMore: boolean }> {
  const workspaces: Array<Pick<Workspace, 'id' | 'name'>> = []
  let isMore = false
  for (let cursor: string | undefined; ; ) {
    const { items, nextCursor }: { items: Workspace[]; nextCursor: string | null } = await client.call('workspaces.list', { params: { orgId }, query: { kind: 'interactive', limit: 100, ...(cursor && { cursor }) } }, { signal })
    workspaces.push(...items.filter((one) => one.myAccess === 'owner' && mayInWorkspace(one, 'cowork.settings')))
    isMore = nextCursor !== null || workspaces.length > WORKSPACES
    if (nextCursor === null || workspaces.length >= WORKSPACES) break
    cursor = nextCursor
  }
  const tasks: Task[] = []
  const left = workspaces.slice(0, WORKSPACES)
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let one = left.shift(); one; one = left.shift()) {
      const { id: workspaceId, name: workspace } = one
      for (let cursor: string | undefined; ; ) {
        const page: { tasks: Array<{ id: string; name: string }>; nextCursor: string | null } = await client.call('tasks.list', { params: { orgId, workspaceId }, query: { limit: 100, ...(cursor && { cursor }) } }, { signal })
        tasks.push(...page.tasks.map(({ id: taskId, name }) => ({ workspaceId, workspace, taskId, name })))
        if (page.nextCursor === null) break
        cursor = page.nextCursor
      }
    }
  }))
  return { tasks: tasks.sort((a, b) => a.name.localeCompare(b.name) || a.workspace.localeCompare(b.workspace)), isMore }
}
