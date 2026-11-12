/**
 * What each of the project chat's own `/` commands opens or changes (`ProjectWorkspace` runs it).
 * Every one reaches something the project or the app already has: a section of the project's
 * Settings, a panel at the chat's right, the coordinator's profile or effort under the box, the
 * project's goal, its name, Pause, the app's Plugins settings or Send feedback.
 */

import type { ProjectCommandName } from '@nexgile/shared/threads/project-commands'
import type { ProjectPanel, ProjectSettingsSection } from '@/atoms/project-page'

export type ProjectCommandAction =
  | { kind: 'settings'; section: ProjectSettingsSection }
  | { kind: 'panel'; panel: ProjectPanel }
  | { kind: 'picker'; picker: 'profile' | 'effort' }
  | { kind: 'goal' }
  | { kind: 'context' }
  | { kind: 'rename' }
  | { kind: 'pause' }
  | { kind: 'plugins' }
  | { kind: 'feedback' }

/**
 * The action a command runs; null for the two that never run here (`/btw` is asked in the side
 * pane, `/batch` is sent to the coordinator).
 */
export function projectCommandAction(name: ProjectCommandName): ProjectCommandAction | null {
  switch (name) {
    case 'btw':
    case 'batch':
      return null
    case 'goal': return { kind: 'goal' }
    case 'context': return { kind: 'context' }
    case 'model': return { kind: 'picker', picker: 'profile' }
    case 'effort': return { kind: 'picker', picker: 'effort' }
    // Instructions sit with Memory in the project's Settings
    case 'instructions': return { kind: 'settings', section: 'memory' }
    case 'memory': return { kind: 'settings', section: 'memory' }
    case 'usage': return { kind: 'settings', section: 'usage' }
    case 'config': return { kind: 'settings', section: 'general' }
    case 'environment': return { kind: 'settings', section: 'environment' }
    // The project's Tools list every MCP server (source) and skill with its switch
    case 'mcp': return { kind: 'settings', section: 'tools' }
    case 'skills': return { kind: 'settings', section: 'tools' }
    case 'approvals': return { kind: 'settings', section: 'approvals' }
    case 'notifications': return { kind: 'settings', section: 'notifications' }
    case 'threads': return { kind: 'panel', panel: 'threads' }
    case 'library': return { kind: 'panel', panel: 'library' }
    case 'schedule': return { kind: 'panel', panel: 'schedules' }
    case 'rename': return { kind: 'rename' }
    case 'pause': return { kind: 'pause' }
    case 'plugin': return { kind: 'plugins' }
    case 'feedback': return { kind: 'feedback' }
  }
}
