/**
 * Centralized localStorage utility for the Electron renderer.
 * Provides type-safe access with consistent key prefixing.
 */

import { peekAppHost } from '../host'

const PREFIX = 'craft-'

/**
 * All localStorage keys used in the app.
 * Centralized here to avoid magic strings and key collisions.
 */
export const KEYS = {
  // Chat sidebar
  sidebarVisible: 'sidebar-visible',
  sidebarWidth: 'sidebar-width',
  sessionListWidth: 'session-list-width',
  sidebarMode: 'sidebar-mode',
  sidebarPosition: 'sidebar-position', // Which window edge the sidebar (and list) sit on: 'left' | 'right'
  listFilter: 'list-filter',
  labelFilter: 'label-filter',
  viewFilters: 'view-filters', // Per-view filter map: { [viewKey]: { statuses, labels } }
  expandedFolders: 'expanded-folders',
  collapsedSidebarItems: 'collapsed-sidebar-items',
  artifactsMakeNewCollapsed: 'artifacts-make-new-collapsed', // Artifacts gallery: "Make something new" row folded (ART-29)
  historyView: 'history-view', // Sidebar history: { groupBy, sortBy, show } (workspace-scoped via suffix)
  chatGroupingMode: 'chat-grouping-mode', // How to group chats: 'date' | 'status'
  collapsedSessionGroups: 'collapsed-session-groups', // Collapsed group keys in session list
  collapsedSessionFamilies: 'collapsed-session-families', // Sessions whose sub-sessions are hidden (workspace-scoped via suffix)

  // Focus mode
  focusModeEnabled: 'focus-mode-enabled',

  // Session files panel state
  sessionFilesExpandedFolders: 'session-files-expanded', // Expanded folders in session files tree (keyed by sessionId)

  // Voice input: microphone, spoken language and transcribing connection ({ deviceId, language, engine })
  voiceInput: 'voice-input',
  // Dictation in the person's language: { language, way, model, deviceId }
  dictation: 'dictation',
  // Suggestions while typing that this person turned off: { isOff, offFor: [language] }
  codeCompletion: 'code-completion',

  // Theme
  theme: 'theme',

  // Emoji reactions: the person's latest picks (most recent first) and skin tone (0 = none, 1-5)
  recentEmoji: 'recent-emoji',
  emojiSkinTone: 'emoji-skin-tone',

  // Panel layouts (dynamic key suffix)
  panelLayout: 'panel-layout', // Used as: panelLayout:${key}

  // Tabs (workspace-scoped)
  tabs: 'tabs', // Used as: tabs-${workspaceId}

  // Working directory
  recentWorkingDirs: 'recent-working-dirs',
  // Folder chosen in the Specs navigator (workspace-scoped via suffix); unset = follow the focused chat
  specsFolder: 'specs-folder',
  // The last focused chat's folder, which the Specs navigator shows without a focused chat (workspace-scoped)
  specsLastChatFolder: 'specs-last-chat-folder',

  // TurnCard expansion state (persisted across session switches)
  turnCardExpansion: 'turncard-expansion',

  // Last selected session (workspace-scoped via suffix)
  lastSelectedSessionId: 'last-selected-session-id',

  // Settings navigation
  lastSettingsSubpage: 'last-settings-subpage',

  // Appearance
  showConnectionIcons: 'show-connection-icons',
  projectColorTreatment: 'project-color-treatment', // 'stripe' | 'stripe-tint'

  // What's New
  whatsNewLastSeenVersion: 'whats-new-last-seen-version',

  // Workbench (code editor beside the chat): open tabs, split groups, pane width (workspace-scoped via suffix)
  workbenchLayout: 'workbench-layout',
  debugBreakpoints: 'debug-breakpoints', // The editor's breakpoints by file (workspace-scoped via suffix)
  // In-task update status: version whose "Updated to …" notice was dismissed
  updateNoticeDismissedVersion: 'update-notice-dismissed-version',
  // Which side of the chat panels the code editor sits on: 'left' | 'right' (global)
  editorPosition: 'editor-position',

  // Workspace navigation state (workspace-scoped via suffix = workspaceSlug)
  // Stores the full URL search string so switching back restores panels/focus/sidebar
  workspaceUrl: 'workspace-url',

  // Crafty: the model menu's last pick (connection, model, thinking level) for the next question
  craftyModelChoice: 'crafty-model-choice',

  // The setup of a cloud workspace without an AI connection was skipped (workspace-scoped via suffix)
  aiSetupSkipped: 'ai-setup-skipped',
} as const

export type StorageKey = typeof KEYS[keyof typeof KEYS]

/** A desktop workspace is already unique. A cloud workspace also has a member and a platform workspace. */
export function sessionSelectionKey(workspaceId: string, scope?: string): string {
  return scope ? `${scope}/${workspaceId}` : workspaceId
}

/**
 * The name under which something of this workspace is kept: a path, or an id of the engine's. On a computer it is enough, because each
 * file is there once. In the cloud every workspace has the same paths (`/workspace/…/README.md`), and a person may work for several
 * organisations: the host's scope comes before it, with the organisation's id, so that it goes with the organisation too.
 */
export function placed(name: string): string {
  const scope = peekAppHost()?.workspaceMenu?.sessionScope
  return scope && !name.startsWith(`${scope}/`) ? `${scope}/${name}` : name
}

/**
 * Build the full prefixed key. What has a suffix is of one workspace or chat; only the widths of panels are the same in all.
 * Supports dynamic suffixes like 'panel-layout:chat' or 'tabs-workspace123'
 */
function buildKey(key: string, suffix?: string): string {
  const base = `${PREFIX}${key}`
  return suffix ? `${base}:${key === KEYS.panelLayout ? suffix : placed(suffix)}` : base
}

/**
 * Get a value from localStorage with JSON parsing.
 * Returns fallback if key doesn't exist or parsing fails.
 */
export function get<T>(key: StorageKey, fallback: T, suffix?: string): T {
  try {
    const item = localStorage.getItem(buildKey(key, suffix))
    if (item === null) return fallback
    return JSON.parse(item) as T
  } catch {
    return fallback
  }
}

/**
 * Set a value in localStorage with JSON stringification.
 */
export function set<T>(key: StorageKey, value: T, suffix?: string): void {
  try {
    localStorage.setItem(buildKey(key, suffix), JSON.stringify(value))
  } catch (error) {
    console.warn(`[localStorage] Failed to set ${key}:`, error)
  }
}

/**
 * Remove a key from localStorage.
 */
export function remove(key: StorageKey, suffix?: string): void {
  localStorage.removeItem(buildKey(key, suffix))
}

/**
 * Get raw string value (for non-JSON data like atomWithStorage compatibility).
 */
export function getRaw(key: StorageKey, suffix?: string): string | null {
  return localStorage.getItem(buildKey(key, suffix))
}

/**
 * Set raw string value (for non-JSON data like atomWithStorage compatibility).
 */
export function setRaw(key: StorageKey, value: string, suffix?: string): void {
  localStorage.setItem(buildKey(key, suffix), value)
}

/**
 * Build a full key string for use with atomWithStorage or other APIs
 * that need the raw key string.
 */
export function getKeyString(key: StorageKey, suffix?: string): string {
  return buildKey(key, suffix)
}
