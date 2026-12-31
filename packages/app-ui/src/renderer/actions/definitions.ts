import type { ActionDefinition } from './types'
import { isMac } from '../lib/platform'

export const actions = {
  // ═══════════════════════════════════════════
  // General
  // ═══════════════════════════════════════════
  'app.newChat': {
    id: 'app.newChat',
    label: 'New Chat',
    description: 'Create a new chat session',
    defaultHotkey: 'mod+n',
    category: 'General',
  },
  'app.newChatInPanel': {
    id: 'app.newChatInPanel',
    label: 'New Chat in Panel',
    description: 'Create a new chat session in a new panel',
    defaultHotkey: 'mod+t',
    category: 'General',
  },
  'app.settings': {
    id: 'app.settings',
    label: 'Settings',
    description: 'Open application settings',
    defaultHotkey: 'mod+,',
    category: 'General',
  },
  'app.toggleTheme': {
    id: 'app.toggleTheme',
    label: 'Toggle Theme',
    description: 'Switch between light and dark mode',
    defaultHotkey: 'mod+shift+a',
    category: 'General',
  },
  'app.search': {
    id: 'app.search',
    label: 'Search',
    description: 'Search sessions, projects, pages, artifacts and scheduled automations',
    defaultHotkey: 'mod+k',
    category: 'General',
  },
  'app.commandPalette': {
    id: 'app.commandPalette',
    label: 'Command Palette',
    description: 'Find and run any action',
    defaultHotkey: 'mod+shift+p',
    category: 'General',
  },
  'app.quickOpen': {
    id: 'app.quickOpen',
    label: 'Quick Open',
    description: "Find a file in the session's folder and open it in the editor",
    defaultHotkey: 'mod+p',
    category: 'General',
  },
  // mcp.json files (#69): command palette only
  'mcp.openUserConfig': {
    id: 'mcp.openUserConfig',
    label: 'Edit Global MCP',
    description: 'Open ~/.nexgile-opencode/mcp.json (MCP servers for every workspace) in the editor',
    defaultHotkey: null,
    category: 'General',
  },
  'mcp.openWorkspaceConfig': {
    id: 'mcp.openWorkspaceConfig',
    label: 'Open Workspace MCP Config',
    description: "Open this workspace's mcp.json in the editor",
    defaultHotkey: null,
    category: 'General',
  },
  // Folder MCP servers (MCP-03): the working folder's .nexgile/mcp.json
  'mcp.openProjectConfig': {
    id: 'mcp.openProjectConfig',
    label: 'Edit Folder MCP',
    description: "Open the working folder's .nexgile/mcp.json in the editor",
    defaultHotkey: null,
    category: 'General',
  },
  // MCP Servers page (MCP-04): status of every MCP server, Enable MCP Servers
  'mcp.openServers': {
    id: 'mcp.openServers',
    label: 'Open MCP Servers',
    description: 'See every MCP server, its status and tools, and turn MCP servers on or off',
    defaultHotkey: null,
    category: 'General',
  },
  // MCP marketplace (MCP-01): servers from the MCP Registry and Smithery
  'mcp.openMarketplace': {
    id: 'mcp.openMarketplace',
    label: 'Open MCP Marketplace',
    description: 'Browse the MCP Registry and Smithery and add servers without editing JSON',
    defaultHotkey: null,
    category: 'General',
  },
  // Skills Marketplace (SKL-01): Official and Community skill catalogs
  'skills.openMarketplace': {
    id: 'skills.openMarketplace',
    label: 'Browse Skills Marketplace',
    description: 'Browse skills from Anthropic, Vercel and the community',
    defaultHotkey: null,
    category: 'General',
  },
  // Every chat and thread, here and in the cloud (CLI-8)
  'work.open': {
    id: 'work.open',
    label: 'All Work',
    description: 'Open the list of every chat and thread, on this computer and in the cloud',
    defaultHotkey: null,
    category: 'General',
    feature: 'allWork',
  },
  'work.next': {
    id: 'work.next',
    label: 'Next That Waits for You',
    description: 'Go to the next chat or thread that waits for you',
    defaultHotkey: 'mod+j',
    category: 'General',
    feature: 'allWork',
  },
  // Threads in projects (THR-01): command palette only, hidden while Threads is turned off
  'threads.openChat': {
    id: 'threads.openChat',
    label: 'Open Project Chat',
    description: "Open the project's chat with its coordinator",
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  'threads.openThreads': {
    id: 'threads.openThreads',
    label: 'Open Project Threads',
    description: "Open the project's threads",
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  'threads.openOverview': {
    id: 'threads.openOverview',
    label: 'Open Project Overview',
    description: "Open the Overview of the project's threads",
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  // THR-11: the chat on screen becomes a thread of the project that holds its folder
  'threads.moveChatToThread': {
    id: 'threads.moveChatToThread',
    label: 'Move This Chat to a Thread',
    description: "Turn the chat on screen into a thread of its folder's project, with the folder's uncommitted changes",
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  // THR-24: the Coding Agent's Threads commands, hidden while Threads is turned off
  'threads.open': {
    id: 'threads.open',
    label: 'Open',
    description: 'Show the projects that run threads',
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  'threads.newProject': {
    id: 'threads.newProject',
    label: 'New Project',
    description: 'Open the new project form',
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  'threads.pause': {
    id: 'threads.pause',
    label: 'Pause',
    description: 'Pause the project on screen',
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  'threads.resume': {
    id: 'threads.resume',
    label: 'Resume',
    description: 'Resume the project on screen',
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  'threads.openWide': {
    id: 'threads.openWide',
    label: 'Open Wide',
    description: 'Open the project in the full window',
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  'threads.backToSidebar': {
    id: 'threads.backToSidebar',
    label: 'Back to Sidebar',
    description: 'Show the sidebar beside the project again',
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  'threads.continueChatAsProject': {
    id: 'threads.continueChatAsProject',
    label: 'Continue This Chat as a Project',
    description: 'Make the chat you are in a new project, or bring it into one',
    defaultHotkey: null,
    category: 'Threads',
    feature: 'threads',
  },
  'hooks.reviewWorkspaceHooks': {
    id: 'hooks.reviewWorkspaceHooks',
    label: 'Review Workspace Hooks',
    description: "Approve or turn off this folder's hooks",
    defaultHotkey: null,
    category: 'General',
  },
  'hooks.revokeApproval': {
    id: 'hooks.revokeApproval',
    label: 'Revoke Hook Approval',
    description: "Stop this folder's hooks until they are approved again",
    defaultHotkey: null,
    category: 'General',
  },
  'app.keyboardShortcuts': {
    id: 'app.keyboardShortcuts',
    label: 'Keyboard Shortcuts',
    description: 'Show keyboard shortcuts reference',
    defaultHotkey: 'mod+/',
    category: 'General',
    when: '!editorFocus',  // In the code editor these keys comment the line out, as in every editor
  },
  'app.output': {
    id: 'app.output',
    label: 'Output',
    description: 'Show MCP server and hook logs',
    defaultHotkey: 'mod+shift+u',
    category: 'General',
  },
  'app.newWindow': {
    id: 'app.newWindow',
    label: 'New Window',
    description: 'Open a new window',
    defaultHotkey: 'mod+shift+n',
    category: 'General',
  },
  'app.quit': {
    id: 'app.quit',
    label: 'Quit',
    description: 'Quit the application',
    defaultHotkey: 'mod+q',
    category: 'General',
  },

  // ═══════════════════════════════════════════
  // Navigation
  // ═══════════════════════════════════════════
  'nav.focusSidebar': {
    id: 'nav.focusSidebar',
    label: 'Focus Sidebar',
    defaultHotkey: 'mod+1',
    category: 'Navigation',
  },
  'nav.focusNavigator': {
    id: 'nav.focusNavigator',
    label: 'Focus Navigator',
    defaultHotkey: 'mod+2',
    category: 'Navigation',
  },
  'nav.focusChat': {
    id: 'nav.focusChat',
    label: 'Focus Chat',
    defaultHotkey: 'mod+3',
    category: 'Navigation',
  },
  'nav.nextZone': {
    id: 'nav.nextZone',
    label: 'Focus Next Zone',
    defaultHotkey: 'tab',
    category: 'Navigation',
    when: '!inputFocus',  // Tab should work normally in text inputs
  },
  // ART-30 #263: Ctrl+] on every platform (Control on macOS too), outside text fields and the
  // terminal: the artifact made or changed last, beside the current chat or in the viewer.
  'artifacts.openLatest': {
    id: 'artifacts.openLatest',
    label: 'Open Latest Artifact',
    description: 'Open the artifact made or changed last, beside the current chat',
    defaultHotkey: 'ctrl+]',
    category: 'Navigation',
    when: '!inputFocus',
  },
  'nav.goBack': {
    id: 'nav.goBack',
    label: 'Go Back',
    description: 'Navigate to previous session',
    defaultHotkey: 'mod+[',
    category: 'Navigation',
  },
  // Off macOS, mod+] is Ctrl+], the key of Open Latest Artifact (ART-30, as Claude Code): Go Forward
  // keeps Ctrl+→ there (nav.goForwardAlt) and can be given Ctrl+] back in Settings > Shortcuts.
  'nav.goForward': {
    id: 'nav.goForward',
    label: 'Go Forward',
    description: 'Navigate to next session',
    defaultHotkey: isMac ? 'mod+]' : null,
    category: 'Navigation',
  },
  'nav.goBackAlt': {
    id: 'nav.goBackAlt',
    label: 'Go Back',
    description: 'Navigate to previous session (arrow key)',
    defaultHotkey: 'mod+left',
    category: 'Navigation',
    when: '!inputFocus',  // CMD+Left = cursor to line start in text inputs
  },
  'nav.goForwardAlt': {
    id: 'nav.goForwardAlt',
    label: 'Go Forward',
    description: 'Navigate to next session (arrow key)',
    defaultHotkey: 'mod+right',
    category: 'Navigation',
    when: '!inputFocus',  // CMD+Right = cursor to line end in text inputs
  },

  // ═══════════════════════════════════════════
  // View
  // ═══════════════════════════════════════════
  'view.toggleSidebar': {
    id: 'view.toggleSidebar',
    label: 'Toggle Sidebar',
    defaultHotkey: 'mod+b',
    category: 'View',
  },
  'view.toggleWorkbench': {
    id: 'view.toggleWorkbench',
    label: 'Toggle Editor',
    description: 'Show or hide the code editor beside the chat',
    defaultHotkey: 'mod+e',
    category: 'View',
  },
  'view.showExplorer': {
    id: 'view.showExplorer',
    label: 'Show Explorer',
    description: 'Show the folder tree, with git status, beside the code editor',
    defaultHotkey: 'mod+shift+e',
    category: 'View',
  },
  'view.showSearch': {
    id: 'view.showSearch',
    label: 'Search in Files',
    description: 'Find and replace text in the files of the session\'s folder',
    defaultHotkey: 'mod+shift+f',
    category: 'View',
  },
  'view.toggleSidebarPosition': {
    id: 'view.toggleSidebarPosition',
    label: 'Toggle Sidebar Position',
    description: 'Move the sidebar and the list to the other side of the window',
    defaultHotkey: null,
    category: 'View',
  },
  'view.toggleEditorPosition': {
    id: 'view.toggleEditorPosition',
    label: 'Toggle Editor Position',
    description: 'Move the code editor to the other side of the chat panels',
    defaultHotkey: null,
    category: 'View',
  },
  'view.toggleFocusMode': {
    id: 'view.toggleFocusMode',
    label: 'Toggle Focus Mode',
    description: 'Hide both sidebars for distraction-free work',
    defaultHotkey: 'mod+.',
    category: 'View',
  },
  'view.showDebug': {
    id: 'view.showDebug',
    label: 'Show Run and Debug',
    description: "Open the editor's Run and Debug view",
    defaultHotkey: 'mod+shift+d',
    category: 'View',
  },
  'view.showProblems': {
    id: 'view.showProblems',
    label: 'Show Problems',
    description: 'List the errors and warnings in the files of the session\'s folder',
    defaultHotkey: 'mod+shift+m',
    category: 'View',
  },
  'view.toggleTerminal': {
    id: 'view.toggleTerminal',
    label: 'Toggle Terminal',
    description: "Show or hide the session's terminal",
    defaultHotkey: 'ctrl+`',
    category: 'View',
  },
  'view.toggleStatusBar': {
    id: 'view.toggleStatusBar',
    label: 'Toggle Status Bar',
    description: 'Show or hide the status bar along the bottom of the window',
    defaultHotkey: null,
    category: 'View',
  },

  // ═══════════════════════════════════════════
  // Editor (the workbench beside the chat)
  // ═══════════════════════════════════════════
  'editor.addSelectionToChat': {
    id: 'editor.addSelectionToChat',
    label: 'Add Selection to Chat',
    description: 'Attach the editor selection to the focused chat',
    defaultHotkey: 'mod+l',
    category: 'Editor',
  },
  'editor.newChatWithSelection': {
    id: 'editor.newChatWithSelection',
    label: 'New Chat with Selection',
    description: 'Start a new chat with the editor selection attached',
    defaultHotkey: 'mod+shift+l',
    category: 'Editor',
  },
  'editor.splitRight': {
    id: 'editor.splitRight',
    label: 'Split Editor Right',
    description: 'Open the active editor tab in a new group to the right',
    defaultHotkey: 'mod+\\',
    category: 'Editor',
  },
  // The same keys as Split Editor Right: that one wins while the editor has a tab to split, this
  // one beside a chat (ART-22)
  'view.toggleArtifactPanel': {
    id: 'view.toggleArtifactPanel',
    label: 'Toggle Artifact Panel',
    description: 'Show or hide the artifact beside the chat',
    defaultHotkey: 'mod+\\',
    category: 'View',
  },

  // ═══════════════════════════════════════════
  // Debug (Run and Debug in the editor)
  // ═══════════════════════════════════════════
  'debug.start': {
    id: 'debug.start',
    label: 'Start or Continue Debugging',
    description: 'Debug the current file, or continue when paused',
    defaultHotkey: 'f5',
    category: 'Debug',
  },
  'debug.stop': {
    id: 'debug.stop',
    label: 'Stop Debugging',
    defaultHotkey: 'shift+f5',
    category: 'Debug',
  },
  'debug.restart': {
    id: 'debug.restart',
    label: 'Restart Debugging',
    defaultHotkey: 'mod+shift+f5',
    category: 'Debug',
  },
  'debug.pause': {
    id: 'debug.pause',
    label: 'Pause',
    defaultHotkey: 'f6',
    category: 'Debug',
  },
  'debug.stepOver': {
    id: 'debug.stepOver',
    label: 'Step Over',
    defaultHotkey: 'f10',
    category: 'Debug',
  },
  'debug.stepInto': {
    id: 'debug.stepInto',
    label: 'Step Into',
    defaultHotkey: 'f11',
    category: 'Debug',
  },
  'debug.stepOut': {
    id: 'debug.stepOut',
    label: 'Step Out',
    defaultHotkey: 'shift+f11',
    category: 'Debug',
  },
  'debug.toggleBreakpoint': {
    id: 'debug.toggleBreakpoint',
    label: 'Toggle Breakpoint',
    description: 'Add or remove a breakpoint on the line of the cursor',
    defaultHotkey: 'f9',
    category: 'Debug',
  },

  // ═══════════════════════════════════════════
  // Navigator (scoped — active entity list in middle panel)
  // ═══════════════════════════════════════════
  'navigator.selectAll': {
    id: 'navigator.selectAll',
    label: 'Select All',
    defaultHotkey: 'mod+a',
    category: 'Navigator',
    scope: 'navigator',
    when: 'navigatorFocus',  // CMD+A = select all text when in input
  },
  'navigator.clearSelection': {
    id: 'navigator.clearSelection',
    label: 'Clear Selection',
    defaultHotkey: 'escape',
    category: 'Navigator',
    scope: 'navigator',
    when: 'navigatorFocus',
  },

  // ═══════════════════════════════════════════
  // Panels
  // ═══════════════════════════════════════════
  'panel.focusNext': {
    id: 'panel.focusNext',
    label: 'Focus Next Panel',
    description: 'Move focus to the next panel',
    defaultHotkey: 'mod+shift+]',
    category: 'Navigation',
  },
  'panel.focusPrev': {
    id: 'panel.focusPrev',
    label: 'Focus Previous Panel',
    description: 'Move focus to the previous panel',
    defaultHotkey: 'mod+shift+[',
    category: 'Navigation',
  },
  'panel.moveLeft': {
    id: 'panel.moveLeft',
    label: 'Move Panel Left',
    description: 'Move the focused panel one place to the left',
    defaultHotkey: 'mod+alt+shift+left',
    category: 'Navigation',
  },
  'panel.moveRight': {
    id: 'panel.moveRight',
    label: 'Move Panel Right',
    description: 'Move the focused panel one place to the right',
    defaultHotkey: 'mod+alt+shift+right',
    category: 'Navigation',
  },

  // ═══════════════════════════════════════════
  // Chat
  // ═══════════════════════════════════════════
  'chat.stopProcessing': {
    id: 'chat.stopProcessing',
    label: 'Stop Processing',
    description: 'Cancel the current agent task (double-press)',
    defaultHotkey: 'escape',
    category: 'Chat',
    scope: 'chat',
    // Let browser clear selection first; overlays handled by hasOpenOverlay() in enabled callback.
    // In the code editor Escape is the editor's: it closes the peek, the find box or the suggestions.
    when: '!hasSelection && !editorFocus',
  },
  'chat.cyclePermissionMode': {
    id: 'chat.cyclePermissionMode',
    label: 'Cycle Permissions',
    description: 'Switch between the permission levels: Manual, Edit automatically, Plan and Auto',
    defaultHotkey: 'shift+tab',
    category: 'Chat',
  },
  // The Coding Agent's ⌘. / ⌘⇧. mode cycling (MSH-04). ⌘. is Toggle Focus Mode here, so the
  // mode keys add Option/Alt.
  'chat.nextMode': {
    id: 'chat.nextMode',
    label: 'Next Mode',
    description: 'Switch the session to the next mode of the list under / in the composer',
    defaultHotkey: 'mod+alt+.',
    category: 'Chat',
  },
  'chat.previousMode': {
    id: 'chat.previousMode',
    label: 'Previous Mode',
    description: 'Switch the session to the previous mode of the list under / in the composer',
    defaultHotkey: 'mod+alt+shift+.',
    category: 'Chat',
  },
  'chat.nextSearchMatch': {
    id: 'chat.nextSearchMatch',
    label: 'Next Search Match',
    defaultHotkey: 'mod+g',
    category: 'Chat',
  },
  'chat.prevSearchMatch': {
    id: 'chat.prevSearchMatch',
    label: 'Previous Search Match',
    defaultHotkey: 'mod+shift+g',
    category: 'Chat',
  },

  // Multi-root sessions (E2-10)
  'chat.addFolderToSession': {
    id: 'chat.addFolderToSession',
    label: 'Add Folder to Session…',
    description: 'Let the session work in another folder too (agent, Explorer, Search, Source Control)',
    defaultHotkey: null,
    category: 'Chat',
  },
  'chat.sessionFolders': {
    id: 'chat.sessionFolders',
    label: 'Session Folders…',
    description: 'See and remove the folders the session works in',
    defaultHotkey: null,
    category: 'Chat',
  },

  // Shares ⌘⇧G / Ctrl+Shift+G with chat.prevSearchMatch (VS Code's Source Control key), so it must
  // stay after it: the search match wins while a chat search has matches, this action otherwise.
  'view.toggleSourceControl': {
    id: 'view.toggleSourceControl',
    label: 'Toggle Source Control',
    description: "Show or hide the session's Source Control pane",
    defaultHotkey: 'mod+shift+g',
    category: 'View',
  },

  // Ctrl+G as in VS Code. Off macOS that is the same key as ⌘G / chat.nextSearchMatch, so it must
  // stay after it: the search match wins while a chat search has matches, this action otherwise.
  'editor.goToLine': {
    id: 'editor.goToLine',
    label: 'Go to Line',
    description: 'Move the editor cursor to a line (and column)',
    defaultHotkey: 'ctrl+g',
    category: 'Editor',
  },

} as const satisfies Record<string, ActionDefinition>

// Type-safe action IDs
export type ActionId = keyof typeof actions

// Get all actions as array (for shortcuts page)
export const actionList = Object.values(actions)

// Get actions by category (for organized display)
export const actionsByCategory = actionList.reduce((acc, action) => {
  if (!acc[action.category]) acc[action.category] = []
  acc[action.category].push(action)
  return acc
}, {} as Record<string, ActionDefinition[]>)
