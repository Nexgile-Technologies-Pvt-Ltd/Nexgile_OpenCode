export type ActionScope = 'global' | 'navigator' | 'chat' | 'sidebar'

export interface ActionDefinition {
  id: string
  label: string
  description?: string
  defaultHotkey: string | null  // null = no default hotkey
  category: string
  scope?: ActionScope           // Default: 'global'
  /** When-clause expression controlling when the action fires.
   *  Omit = fires everywhere (default). Examples:
   *  - '!inputFocus'              — only outside text inputs
   *  - 'chatFocus && !hasSelection' — chat zone, no text selected
   *  - 'navigatorFocus'           — only when navigator is focused
   *  @see evaluateWhen() in keybinding-context.ts */
  when?: string
  /** A feature switch the action belongs to: while it is off, the action is hidden
   *  (command palette, Settings > Shortcuts) and does not run. See `isActionHidden`. */
  feature?: ActionFeature
}

/** Feature switches actions can belong to. `threads`: the `threads.enabled` setting (THR-01). `allWork`: an organisation of the person has the list of all work (CLI-8). */
export type ActionFeature = 'threads' | 'allWork'

/** Which feature switches are on, as the renderer knows them. */
export type ActionFeatures = Readonly<Record<ActionFeature, boolean>>

/** Whether an action is hidden because its feature is turned off. */
export function isActionHidden(action: ActionDefinition, features: ActionFeatures): boolean {
  return action.feature !== undefined && !features[action.feature]
}

export type ActionId = keyof typeof import('./definitions').actions

export interface ActionHandler {
  actionId: ActionId
  handler: () => void
  enabled?: () => boolean
}
