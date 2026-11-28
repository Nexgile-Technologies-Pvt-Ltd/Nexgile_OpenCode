import type { ComponentEntry } from './types'
import { RemoveWorkspaceDialog } from '@/components/workspace/RemoveWorkspaceDialog'
import { WorkspaceSwitcher } from '@/components/app-shell/WorkspaceSwitcher'
import type { Workspace } from '../../../shared/types'

const localWorkspace: Workspace = {
  id: 'ws-research',
  name: 'Research',
  slug: 'research',
  rootPath: '/Users/you/.nexgile/workspaces/research',
  createdAt: 0,
}

const otherWorkspace: Workspace = {
  ...localWorkspace,
  id: 'ws-team',
  name: 'Team notes',
  slug: 'team',
  rootPath: '/Users/you/.nexgile/workspaces/team',
}

const noop = () => console.log('[Playground] RemoveWorkspaceDialog closed')

export const workspaceComponents: ComponentEntry[] = [
  {
    id: 'remove-workspace-dialog',
    name: 'RemoveWorkspaceDialog',
    category: 'Settings',
    description: 'Confirmation before the workspace switcher removes a workspace (folder and sessions stay)',
    component: RemoveWorkspaceDialog,
    props: [],
    mockData: () => ({ workspace: localWorkspace, onClose: noop }),
    variants: [
      { name: 'Local folder', props: { workspace: localWorkspace } },
      {
        name: 'Long path',
        props: {
          workspace: {
            ...localWorkspace,
            name: 'Quarterly planning and research notes for the platform team',
            rootPath: '/Users/you/Library/Mobile Documents/com~apple~CloudDocs/Work/Craft Agents/workspaces/quarterly-planning-research',
          },
        },
      },
    ],
  },
  {
    id: 'workspace-switcher-remove',
    name: 'WorkspaceSwitcher · remove',
    category: 'Settings',
    description: 'Hover a workspace that is not active and click the trash icon: the menu closes and RemoveWorkspaceDialog asks',
    component: WorkspaceSwitcher,
    props: [],
    mockData: () => ({
      variant: 'topbar',
      workspaces: [{ ...localWorkspace, id: 'ws-active', name: 'My Workspace', slug: 'my-workspace' }, localWorkspace, otherWorkspace],
      activeWorkspaceId: 'ws-active',
      onSelect: (id: string) => console.log('[Playground] select workspace', id),
      onWorkspaceRemoved: () => console.log('[Playground] workspace removed'),
    }),
  },
]
