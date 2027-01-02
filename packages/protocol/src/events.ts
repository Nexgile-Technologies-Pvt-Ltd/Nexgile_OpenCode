/**
 * Typed event map for server → client push channels.
 * Keys are channel string literals, values are argument tuples.
 */

import type { ThemeOverrides } from '@nexgile/shared/config'
import type { KeybindingsState } from '@nexgile/shared/keybindings/format'
import type { EditorSettingsState } from '@nexgile/shared/editor-settings/format'
import type { ExtensionContributions, ExtensionsState, ExtensionWindowRequest } from '@nexgile/shared/extensions/types'
import type { LoadedSource } from '@nexgile/shared/sources/types'
import type { ThreadsSettings } from '@nexgile/shared/threads/settings'
import type { ProjectThreadsChangedEvent } from '@nexgile/shared/threads/types'
import type { LoadedSkill } from '@nexgile/shared/skills/types'
import type { SkillScanProgressEvent } from '@nexgile/shared/skills/skill-scan'
import type { PhonesState } from './phone'
import type { ScreenState } from './screen'
import type { WorkspaceMachineState } from './containers'
import type { SideServicesState } from './side-services'
import type { SpecSyncFilesResult, SpecTaskStoppedEvent } from '@nexgile/spec-model/types'
import type { SpecAgentJobResult } from '@nexgile/spec-model/agent-jobs'
import type { SpecAgentChatEvent } from '@nexgile/shared/specs/agent-chat-runner'
import type { SpecTestExecutionResult } from '@nexgile/shared/specs/test-execution-runner'
import type { LoadedPlugin } from '@nexgile/shared/plugins/types'
import type { ClaudeCodeSyncStatus } from '@nexgile/shared/claude-code-sync/types'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import type { LoadedPage } from '@nexgile/shared/pages/types'
import type { ArtifactChangedEvent } from '@nexgile/core/types'
import type { PrWatchSessionState } from './pr-watch'
import type { OutputLogEntry } from '@nexgile/shared/output-logs/types'
import type { ManagedSettingsState } from '@nexgile/shared/managed-settings/types'
import type { BrowserSettingsState } from '@nexgile/shared/config/browser-settings'
import { RPC_CHANNELS } from './channels'
import type { DebugOutput, DebugSessionState } from './debug'
import type { LspFileDiagnostics, LspServerStatus } from './lsp'
import type {
  SessionEvent,
  UnreadSummary,
  UpdateInfo,
  BrowserInstanceInfo,
  BrowserPanelFrame,
  DeepLinkNavigation,
  TaskGenerateResult,
  TerminalSummary,
} from './dto'

export interface InputSettings {
  autoCapitalisation: boolean
  spellCheck: boolean
  sendMessageKey: 'enter' | 'cmd-enter'
  /** EVR-6: a line under the box when a first message leaves out something important */
  promptHints: boolean
}

export interface BroadcastEventMap {
  [RPC_CHANNELS.input.SETTINGS_CHANGED]: [settings: InputSettings]
  // Session events (workspace-scoped via broadcastToWorkspace)
  [RPC_CHANNELS.sessions.EVENT]: [event: SessionEvent]
  [RPC_CHANNELS.sessions.UNREAD_SUMMARY_CHANGED]: [summary: UnreadSummary]
  [RPC_CHANNELS.sessions.FILES_CHANGED]: [sessionId: string]
  // Workbench: open editor files changed on disk (to the watching client only)
  [RPC_CHANNELS.workbench.FILES_CHANGED]: [paths: string[]]
  [RPC_CHANNELS.workbench.FOLDERS_CHANGED]: [folders: string[]]

  // Domain change broadcasts (global via broadcastToAll)
  [RPC_CHANNELS.sources.CHANGED]: [workspaceId: string, sources: LoadedSource[]]
  [RPC_CHANNELS.labels.CHANGED]: [workspaceId: string]
  [RPC_CHANNELS.statuses.CHANGED]: [workspaceId: string]
  [RPC_CHANNELS.automations.CHANGED]: [workspaceId: string]
  [RPC_CHANNELS.automations.LIMITS_CHANGED]: [workspaceId: string, taskId: string]
  [RPC_CHANNELS.hooks.CHANGED]: [workspaceId: string]
  [RPC_CHANNELS.trust.CHANGED]: []
  [RPC_CHANNELS.workspace.SETTINGS_CHANGED]: [workspaceId: string]
  [RPC_CHANNELS.skills.CHANGED]: [workspaceId: string, skills: LoadedSkill[]]
  // The install scan's progress line (SKL-04), by the request that runs it
  [RPC_CHANNELS.skills.MARKETPLACE_SCAN_PROGRESS]: [event: SkillScanProgressEvent]
  /** Servers started by skills changed (MCP-11) */
  [RPC_CHANNELS.skills.MCP_CHANGED]: [workspaceId: string]
  [RPC_CHANNELS.plugins.CHANGED]: [workspaceId: string, plugins: LoadedPlugin[]]
  // A command file was added, changed or removed (MSH-10); the client lists the invocations again
  [RPC_CHANNELS.plugins.COMMAND_FILES_CHANGED]: [workspaceId: string]
  // A mode file or rules folder changed (MSH-06); the client lists the modes again
  [RPC_CHANNELS.modes.CHANGED]: [workspaceId: string]
  [RPC_CHANNELS.mcpConfig.PROJECT_CHANGED]: [workspaceId: string]
  // An MCP server started, stopped, failed or changed (MCP-04): the MCP Servers page lists them again
  [RPC_CHANNELS.mcpConfig.SERVERS_CHANGED]: [workspaceId: string]
  [RPC_CHANNELS.specs.CHANGED]: [workspaceId: string, projectRoot: string]
  [RPC_CHANNELS.specs.SYNCED]: [workspaceId: string, result: SpecSyncFilesResult]
  [RPC_CHANNELS.specs.TASK_STOPPED]: [workspaceId: string, event: SpecTaskStoppedEvent]
  // SAG-01: an agent job's turn ended (only to the specs-agent connection that started it)
  [RPC_CHANNELS.specs.AGENT_JOB_FINISHED]: [workspaceId: string, result: SpecAgentJobResult]
  // SAG-09: an Ask the agent turn's text and end (only to the specs-agent connection that started it)
  [RPC_CHANNELS.specs.AGENT_CHAT_EVENT]: [workspaceId: string, event: SpecAgentChatEvent]
  // TST-4: a test execution's turn ended (only to the specs-agent connection that started it)
  [RPC_CHANNELS.specs.TEST_EXECUTION_FINISHED]: [workspaceId: string, result: SpecTestExecutionResult]
  // Steering files changed (the client refetches with its own working directory)
  [RPC_CHANNELS.steering.CHANGED]: [workspaceId: string]
  // The organization's managed settings changed (issue #79)
  [RPC_CHANNELS.managedSettings.CHANGED]: [state: ManagedSettingsState]
  /** HND-03: a workspace's Nexgile Cloud status changed (null: the cloud account itself, so every workspace) */
  [RPC_CHANNELS.cloudSpecs.CHANGED]: [workspaceId: string | null]
  /** CLI-5: a chat of this computer that goes to the cloud came further, stopped or is there */
  [RPC_CHANNELS.chatToCloud.CHANGED]: [overview: import('@nexgile/shared/chat-moves/to-cloud').MoveOverview]
  /** CLI-7: what the cloud may use of this computer, does there, or asks its person */
  [RPC_CHANNELS.localFolders.CHANGED]: [state: import('@nexgile/shared/local-folders').LocalFoldersState]
  /** CLI-8: what the list of all work has, or how many wait in it, is other than before */
  [RPC_CHANNELS.allWork.CHANGED]: [change: import('@nexgile/shared/all-work/change').WorkChange]
  [RPC_CHANNELS.chatToComputer.CHANGED]: [overview: import('@nexgile/shared/chat-moves/to-computer').ToComputerOverview]
  /** CWK-1: what the chats know of Specs changed, for somebody or for all */
  [RPC_CHANNELS.coworkSpecs.CHANGED]: []
  /** HND-03: a work item changed (its key), or the workspace's list (null) */
  [RPC_CHANNELS.workItems.CHANGED]: [workspaceId: string, key: string | null]
  [RPC_CHANNELS.browserSettings.CHANGED]: [state: BrowserSettingsState]
  [RPC_CHANNELS.claudeCodeSync.CHANGED]: [workspaceId: string, status: ClaudeCodeSyncStatus]
  [RPC_CHANNELS.projects.CHANGED]: [workspaceId: string, projects: LoadedProject[]]
  /** WIS-7: `memory`: the id of the project, or `account`. */
  [RPC_CHANNELS.memory.TIDY_CHANGED]: [workspaceId: string, memory: string]
  /** WIS-6: null: what holds for the whole workspace. */
  [RPC_CHANNELS.lookBack.CHANGED]: [workspaceId: string, sessionId: string | null]
  // Threads in projects (THR-01)
  [RPC_CHANNELS.threads.SETTINGS_CHANGED]: [settings: ThreadsSettings]
  [RPC_CHANNELS.threads.CHANGED]: [event: ProjectThreadsChangedEvent]
  [RPC_CHANNELS.pages.CHANGED]: [workspaceId: string, pages: LoadedPage[]]
  // An artifact was created, updated, renamed, pinned or deleted (ART-08)
  [RPC_CHANNELS.artifacts.CHANGED]: [workspaceId: string, event: ArtifactChangedEvent]
  // A new gallery thumbnail was written for an artifact's version (ART-28)
  [RPC_CHANNELS.artifacts.THUMBNAIL_CHANGED]: [workspaceId: string, event: { id: string; version: number }]
  // PR watcher: to the subscribing client only
  [RPC_CHANNELS.prWatch.CHANGED]: [sessionId: string, state: PrWatchSessionState]
  [RPC_CHANNELS.tasks.GENERATED]: [workspaceId: string, result: TaskGenerateResult]
  [RPC_CHANNELS.llmConnections.CHANGED]: []
  [RPC_CHANNELS.permissions.DEFAULTS_CHANGED]: [value: null]
  [RPC_CHANNELS.permissions.WORKSPACE_CHANGED]: [workspaceId: string]

  // Theme broadcasts (global)
  [RPC_CHANNELS.theme.APP_CHANGED]: [theme: ThemeOverrides | null]
  [RPC_CHANNELS.theme.SYSTEM_CHANGED]: [isDark: boolean]
  [RPC_CHANNELS.theme.PREFERENCES_CHANGED]: [preferences: { mode: string; colorTheme: string; font: string; motion?: string }]
  [RPC_CHANNELS.theme.WORKSPACE_THEME_CHANGED]: [data: { workspaceId: string; themeId: string | null }]

  // keybindings.json changed (written from the app or edited by hand), global
  [RPC_CHANNELS.keybindings.CHANGED]: [state: KeybindingsState]

  // editor-settings.json changed (written from the app or edited by hand), global
  [RPC_CHANNELS.editorSettings.CHANGED]: [state: EditorSettingsState]

  // Extensions (#67): installed list / host state, editor contributions, and an extension asking a window for something
  [RPC_CHANNELS.extensions.CHANGED]: [state: ExtensionsState]
  [RPC_CHANNELS.extensions.CONTRIBUTIONS_CHANGED]: [contributions: ExtensionContributions]
  [RPC_CHANNELS.extensions.REQUEST]: [request: ExtensionWindowRequest]

  // Update broadcasts (global)
  [RPC_CHANNELS.update.AVAILABLE]: [info: UpdateInfo]
  [RPC_CHANNELS.update.DOWNLOAD_PROGRESS]: [progress: number]

  // Output panel: new log lines, batched (global)
  [RPC_CHANNELS.output.APPENDED]: [entries: OutputLogEntry[]]

  // Badge broadcasts (global)
  [RPC_CHANNELS.badge.DRAW]: [data: { count: number; iconDataUrl: string }]
  [RPC_CHANNELS.badge.DRAW_WINDOWS]: [data: { count: number }]

  // Window events (per-window)
  [RPC_CHANNELS.window.FOCUS_STATE]: [isFocused: boolean]
  [RPC_CHANNELS.window.CLOSE_REQUESTED]: []

  // Browser pane events (global)
  [RPC_CHANNELS.browserPane.STATE_CHANGED]: [info: BrowserInstanceInfo]
  [RPC_CHANNELS.browserPane.REMOVED]: [id: string, end?: 'lost']
  [RPC_CHANNELS.browserPane.INTERACTED]: [id: string]
  // The cloud browser's live view (RUN-14), to one watching client
  [RPC_CHANNELS.browserPane.FRAME]: [instanceId: string, frame: BrowserPanelFrame]

  // The cloud workspace's screen (MCH-7): its state to everybody, its picture to one watching client, and the same of the screens of threads' machines
  [RPC_CHANNELS.screen.STATE_CHANGED]: [state: ScreenState]
  [RPC_CHANNELS.screen.THREAD_STATE_CHANGED]: [state: ScreenState, sessionIds: string[]]
  [RPC_CHANNELS.screen.FRAME]: [frame: BrowserPanelFrame, threadId?: string]
  // The cloud workspace's phones (MCH-8): their state to everybody, the picture of one to one watching client
  [RPC_CHANNELS.phone.STATE_CHANGED]: [state: PhonesState]
  [RPC_CHANNELS.phone.FRAME]: [phoneId: string, frame: BrowserPanelFrame]
  // Docker and the system packages of the cloud workspace (MCH-5)
  [RPC_CHANNELS.containers.STATE_CHANGED]: [state: WorkspaceMachineState]
  [RPC_CHANNELS.sideServices.STATE_CHANGED]: [state: SideServicesState]

  // Integrated terminal output (global; renderers filter by terminal id: the session id for its shell)
  [RPC_CHANNELS.terminal.DATA]: [terminalId: string, data: string]
  [RPC_CHANNELS.terminal.EXIT]: [terminalId: string, exitCode: number]
  [RPC_CHANNELS.terminal.LIST_CHANGED]: [sessionId: string, terminals: TerminalSummary[]]

  // Run and Debug (global; renderers filter by key)
  [RPC_CHANNELS.debug.STATE]: [state: DebugSessionState]
  [RPC_CHANNELS.debug.OUTPUT]: [key: string, output: DebugOutput]

  // Language servers (global; renderers filter by root)
  [RPC_CHANNELS.lsp.DIAGNOSTICS]: [diagnostics: LspFileDiagnostics]
  [RPC_CHANNELS.lsp.STATUS]: [status: LspServerStatus]

  // Navigation events (per-window)
  [RPC_CHANNELS.notification.NAVIGATE]: [data: { workspaceId: string; sessionId: string }]
  [RPC_CHANNELS.deeplink.NAVIGATE]: [navigation: DeepLinkNavigation]
  [RPC_CHANNELS.docs.OPEN]: [target: { filePath: string; anchor?: string }]

  // Copilot device code event
  [RPC_CHANNELS.copilot.DEVICE_CODE]: [data: { userCode: string; verificationUri: string }]

  // Menu events (per-window, no payload)
  [RPC_CHANNELS.menu.NEW_CHAT]: []
  [RPC_CHANNELS.menu.OPEN_SHARED_ARTIFACT]: []
  [RPC_CHANNELS.menu.OPEN_SETTINGS]: []
  [RPC_CHANNELS.menu.KEYBOARD_SHORTCUTS]: []
  [RPC_CHANNELS.menu.OPEN_OUTPUT]: []
  [RPC_CHANNELS.menu.TOGGLE_FOCUS_MODE]: []
  [RPC_CHANNELS.menu.TOGGLE_SIDEBAR]: []
  [RPC_CHANNELS.menu.TOGGLE_SIDEBAR_POSITION]: []
  [RPC_CHANNELS.menu.TOGGLE_EDITOR_POSITION]: []

}
