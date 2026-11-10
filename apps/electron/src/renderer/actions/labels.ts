/**
 * i18n keys for each action's label: Settings > Shortcuts and the command palette show these.
 * A Record over every ActionId, so a new action fails the typecheck until it has a label.
 */

import type { ActionId } from './definitions'

/** i18n keys for the actions' categories (ActionDefinition.category, lower-cased) */
export function actionCategoryKey(category: string): string {
  return `shortcuts.category.${category.toLowerCase()}`
}

export const ACTION_LABEL_KEYS: Record<ActionId, string> = {
  'app.newChat': 'shortcuts.action.newChat',
  'app.newChatInPanel': 'shortcuts.action.newChatInPanel',
  'app.settings': 'shortcuts.action.settings',
  'app.toggleTheme': 'shortcuts.action.toggleTheme',
  'app.search': 'shortcuts.action.search',
  'app.commandPalette': 'shortcuts.action.commandPalette',
  'app.quickOpen': 'shortcuts.action.quickOpen',
  'app.keyboardShortcuts': 'shortcuts.action.keyboardShortcuts',
  'app.output': 'shortcuts.action.output',
  'app.newWindow': 'shortcuts.action.newWindow',
  'app.quit': 'shortcuts.action.quit',
  'nav.focusSidebar': 'shortcuts.action.focusSidebar',
  'nav.focusNavigator': 'shortcuts.action.focusNavigator',
  'nav.focusChat': 'shortcuts.action.focusChat',
  'nav.nextZone': 'shortcuts.action.focusNextZone',
  'nav.goBack': 'shortcuts.action.goBack',
  'nav.goForward': 'shortcuts.action.goForward',
  'nav.goBackAlt': 'shortcuts.action.goBackAlt',
  'nav.goForwardAlt': 'shortcuts.action.goForwardAlt',
  'view.toggleSidebar': 'shortcuts.action.toggleSidebar',
  'view.toggleSidebarPosition': 'menu.toggleSidebarPosition',
  'view.toggleEditorPosition': 'menu.toggleEditorPosition',
  'view.toggleWorkbench': 'shortcuts.action.toggleWorkbench',
  'view.showExplorer': 'shortcuts.action.showExplorer',
  'view.showSearch': 'shortcuts.action.showSearch',
  'view.toggleFocusMode': 'shortcuts.action.toggleFocusMode',
  'editor.addSelectionToChat': 'shortcuts.action.addSelectionToChat',
  'editor.newChatWithSelection': 'shortcuts.action.newChatWithSelection',
  'editor.splitRight': 'shortcuts.action.splitRight',
  'editor.goToLine': 'shortcuts.action.goToLine',
  'mcp.openUserConfig': 'shortcuts.action.openUserMcpConfig',
  'mcp.openWorkspaceConfig': 'shortcuts.action.openWorkspaceMcpConfig',
  'mcp.openProjectConfig': 'shortcuts.action.openProjectMcpConfig',
  'mcp.openMarketplace': 'shortcuts.action.openMcpMarketplace',
  'view.toggleSourceControl': 'shortcuts.action.toggleSourceControl',
  'view.toggleTerminal': 'shortcuts.action.toggleTerminal',
  'view.toggleStatusBar': 'shortcuts.action.toggleStatusBar',
  'view.showDebug': 'shortcuts.action.showDebug',
  'view.showProblems': 'shortcuts.action.showProblems',
  'debug.start': 'shortcuts.action.debugStart',
  'debug.stop': 'shortcuts.action.debugStop',
  'debug.restart': 'shortcuts.action.debugRestart',
  'debug.pause': 'shortcuts.action.debugPause',
  'debug.stepOver': 'shortcuts.action.debugStepOver',
  'debug.stepInto': 'shortcuts.action.debugStepInto',
  'debug.stepOut': 'shortcuts.action.debugStepOut',
  'debug.toggleBreakpoint': 'shortcuts.action.debugToggleBreakpoint',
  'navigator.selectAll': 'shortcuts.action.selectAll',
  'navigator.clearSelection': 'shortcuts.action.clearSelection',
  'panel.focusNext': 'shortcuts.action.focusNextPanel',
  'panel.focusPrev': 'shortcuts.action.focusPrevPanel',
  'panel.moveLeft': 'shortcuts.action.movePanelLeft',
  'panel.moveRight': 'shortcuts.action.movePanelRight',
  'chat.stopProcessing': 'shortcuts.action.stopProcessing',
  'chat.cyclePermissionMode': 'shortcuts.action.cyclePermissionMode',
  'chat.nextSearchMatch': 'shortcuts.action.nextSearchMatch',
  'chat.prevSearchMatch': 'shortcuts.action.prevSearchMatch',
  'chat.addFolderToSession': 'shortcuts.action.addFolderToSession',
  'chat.sessionFolders': 'shortcuts.action.sessionFolders',
}
