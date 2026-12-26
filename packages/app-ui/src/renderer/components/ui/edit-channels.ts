/** What an edit popover can ask the agent to change, and whose it is to change. */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'

/** Available edit context keys - add new ones here */
export type EditContextKey =
  | 'workspace-permissions'
  | 'default-permissions'
  | 'skill-instructions'
  | 'skill-metadata'
  | 'source-guide'
  | 'source-config'
  | 'source-permissions'
  | 'source-tool-permissions'
  | 'preferences-notes'
  | 'add-source'
  | 'add-source-api'   // Filter-specific: user is viewing APIs
  | 'add-source-mcp'   // Filter-specific: user is viewing MCPs
  | 'add-source-local' // Filter-specific: user is viewing Local Folders
  | 'add-skill'
  | 'add-plugin'
  | 'edit-plugin'
  | 'edit-statuses'
  | 'edit-labels'
  | 'edit-auto-rules'
  | 'add-label'
  | 'edit-views'
  | 'edit-tool-icons'
  | 'add-automation'
  | 'automation-config'

/**
 * For each edit, the channel that makes a change of the same kind by hand. In a shared cloud workspace a person whose
 * role may not call it is not offered the agent for it either (a viewer starts no chat, a source is its owner's to change).
 */
export const EDIT_CHANNELS: Record<EditContextKey, string> = {
  'workspace-permissions': RPC_CHANNELS.permissions.SET_PRESET,
  'default-permissions': RPC_CHANNELS.permissions.SET_PRESET,
  'skill-instructions': RPC_CHANNELS.skills.CREATE,
  'skill-metadata': RPC_CHANNELS.skills.CREATE,
  'source-guide': RPC_CHANNELS.sources.CREATE,
  'source-config': RPC_CHANNELS.sources.CREATE,
  'source-permissions': RPC_CHANNELS.sources.SET_TOOL_PERMISSION,
  'source-tool-permissions': RPC_CHANNELS.sources.SET_TOOL_PERMISSION,
  'preferences-notes': RPC_CHANNELS.preferences.WRITE,
  'add-source': RPC_CHANNELS.sources.CREATE,
  'add-source-api': RPC_CHANNELS.sources.CREATE,
  'add-source-mcp': RPC_CHANNELS.sources.CREATE,
  'add-source-local': RPC_CHANNELS.sources.CREATE,
  'add-skill': RPC_CHANNELS.skills.CREATE,
  'add-plugin': RPC_CHANNELS.plugins.INSTALL_FROM_FOLDER,
  'edit-plugin': RPC_CHANNELS.plugins.INSTALL_FROM_FOLDER,
  'edit-statuses': RPC_CHANNELS.statuses.REORDER,
  'edit-labels': RPC_CHANNELS.labels.CREATE,
  'edit-auto-rules': RPC_CHANNELS.labels.CREATE,
  'add-label': RPC_CHANNELS.labels.CREATE,
  'edit-views': RPC_CHANNELS.views.SAVE,
  'edit-tool-icons': RPC_CHANNELS.appearance.SET_RICH_TOOL_DESCRIPTIONS,
  'add-automation': RPC_CHANNELS.automations.CREATE_SCHEDULE,
  'automation-config': RPC_CHANNELS.automations.CREATE_SCHEDULE,
}
