import React, { createContext, useContext, useCallback, useRef, useEffect, useMemo, useState } from 'react'
import { isEditorCommand, type KeybindingChange, type KeybindingEntry, type KeybindingsState } from '@nexgile/shared/keybindings'
import { actions, type ActionId } from './definitions'
import type { ActionDefinition, ActionHandler } from './types'
import { isMac } from '@/lib/platform'
import { getKeybindingContext, evaluateWhen, hotkeyAllowedInTerminal, belongsToScreen } from './keybinding-context'
import { isEditorChordKey } from '@/lib/editor-chords'
import { formatHotkeyDisplay, formatHotkeyKeys, hotkeysEqual, matchesHotkey, writesInTextFields } from './hotkeys'
import { defaultHotkeyOf, effectiveHotkey } from './effective-hotkey'

/** Effective overrides for known actions: hotkey, or null when the user removed the shortcut. */
export type ActionOverrides = Partial<Record<ActionId, string | null>>

interface ActionRegistryContextType {
  // Register a handler for an action
  register: (handler: ActionHandler) => () => void

  // Execute an action by ID (the first enabled handler); false when none could run it
  execute: (actionId: ActionId) => boolean

  /** Whether the action can run right now: a handler is registered and enabled */
  canExecute: (actionId: ActionId) => boolean

  // Get the current hotkey for an action (respects user overrides)
  getHotkey: (actionId: ActionId) => string | null

  // Get display string for UI (e.g., "⌘N" on Mac, "Ctrl+N" on Windows)
  getHotkeyDisplay: (actionId: ActionId) => string | null

  // Keycap labels for the current hotkey (e.g. ["⌘", "N"]); empty when unbound
  getHotkeyKeys: (actionId: ActionId) => string[]

  // Get action definition
  getAction: (actionId: ActionId) => typeof actions[ActionId]

  /** User hotkey overrides from keybindings.json (only known action ids). */
  userOverrides: ActionOverrides

  /** Whether the user changed this action's shortcut. */
  isOverridden: (actionId: ActionId) => boolean

  /** Other actions whose current shortcut is `hotkey` on this platform. */
  findConflicts: (actionId: ActionId, hotkey: string) => ActionId[]

  /** keybindings.json path, problems found in it, and whether this client can write it. */
  keybindings: Pick<KeybindingsState, 'path' | 'issues' | 'editable'>

  /** keybindings.json entries for code editor commands (#26), applied by the code editor. */
  editorKeybindings: KeybindingEntry[]

  /** Rebind (hotkey), remove (null) or reset (undefined) an action's shortcut; persisted to keybindings.json. */
  setKeybinding: (actionId: ActionId, hotkey: string | null | undefined) => Promise<void>

  /** Back to the default shortcut for every action. */
  resetAllKeybindings: () => Promise<void>

  /** Opens keybindings.json in the system editor (creating it if needed). */
  openKeybindingsFile: () => Promise<void>

  /**
   * Stops global shortcuts from firing (e.g. while the shortcut recorder listens for keys).
   * Returns the function that resumes them.
   */
  suspendHotkeys: () => () => void
}

const ActionRegistryContext = createContext<ActionRegistryContextType | null>(null)

const KNOWN_ACTIONS = new Set<string>(Object.keys(actions))

/**
 * Splits keybindings.json into app action overrides and code editor keybindings (#26). Commands that
 * are neither, and keys that aren't valid app shortcuts for app actions, are reported as issues.
 */
function toActionOverrides(state: KeybindingsState): { overrides: ActionOverrides; issues: string[]; editorEntries: KeybindingEntry[] } {
  const overrides: ActionOverrides = {}
  const issues = [...state.issues]
  for (const { command, message } of state.keyIssues ?? []) {
    // Code editor commands take chords and check their own keys
    if (!isEditorCommand(command)) issues.push(message)
  }
  const reported = new Set<string>()
  for (const [command, hotkey] of Object.entries(state.overrides)) {
    if (KNOWN_ACTIONS.has(command)) overrides[command as ActionId] = hotkey
    else if (!isEditorCommand(command) && !reported.has(command)) {
      reported.add(command)
      issues.push(`Unknown command "${command}"`)
    }
  }
  const editorEntries: KeybindingEntry[] = []
  for (const entry of state.entries ?? []) {
    const command = entry.command.startsWith('-') ? entry.command.slice(1).trim() : entry.command
    if (KNOWN_ACTIONS.has(command)) continue
    if (isEditorCommand(command)) editorEntries.push(entry)
    else if (!reported.has(command)) {
      reported.add(command)
      issues.push(`Unknown command "${command}"`)
    }
  }
  return { overrides, issues, editorEntries }
}

const INITIAL_KEYBINDINGS: Pick<KeybindingsState, 'path' | 'issues' | 'editable'> = { path: '', issues: [], editable: false }
const NO_EDITOR_KEYBINDINGS: KeybindingEntry[] = []

export function ActionRegistryProvider({ children }: { children: React.ReactNode }) {
  const handlersRef = useRef<Map<ActionId, ActionHandler[]>>(new Map())
  const [userOverrides, setUserOverrides] = useState<ActionOverrides>({})
  const [keybindings, setKeybindings] = useState(INITIAL_KEYBINDINGS)
  const [editorKeybindings, setEditorKeybindings] = useState<KeybindingEntry[]>(NO_EDITOR_KEYBINDINGS)
  // The keydown listener is installed once and reads the latest overrides from here,
  // so a rebind applies to the very next key press without re-registering anything
  const overridesRef = useRef<ActionOverrides>(userOverrides)
  overridesRef.current = userOverrides
  const suspendCountRef = useRef(0)

  const applyKeybindingsState = useCallback((state: KeybindingsState) => {
    const { overrides, issues, editorEntries } = toActionOverrides(state)
    overridesRef.current = overrides
    setUserOverrides(overrides)
    setKeybindings({ path: state.path, issues, editable: state.editable })
    setEditorKeybindings(previous => JSON.stringify(previous) === JSON.stringify(editorEntries) ? previous : editorEntries)
  }, [])

  // Load keybindings.json at startup and follow changes (from this window, another window, or the file)
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    if (!api?.getKeybindings) return
    let cancelled = false
    api.getKeybindings()
      .then((state) => { if (!cancelled && state) applyKeybindingsState(state) })
      .catch((error) => console.warn('[actions] Could not load keybindings:', error))
    const unsubscribe = api.onKeybindingsChanged?.((state) => {
      if (!cancelled && state) applyKeybindingsState(state)
    })
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [applyKeybindingsState])

  // Register a handler
  const register = useCallback((handler: ActionHandler) => {
    const handlers = handlersRef.current.get(handler.actionId) || []
    handlers.push(handler)
    handlersRef.current.set(handler.actionId, handlers)

    // Return cleanup function
    return () => {
      const handlers = handlersRef.current.get(handler.actionId) || []
      const index = handlers.indexOf(handler)
      if (index > -1) handlers.splice(index, 1)
    }
  }, [])

  // Execute an action
  const execute = useCallback((actionId: ActionId) => {
    const handlers = handlersRef.current.get(actionId) || []
    for (const handler of handlers) {
      if (!handler.enabled || handler.enabled()) {
        handler.handler()
        return true // Only execute first enabled handler
      }
    }
    return false
  }, [])

  const canExecute = useCallback((actionId: ActionId) => {
    const handlers = handlersRef.current.get(actionId) || []
    return handlers.some(handler => !handler.enabled || handler.enabled())
  }, [])

  // Get hotkey for action: the person's override, the host's default, the action's (WEB-12). Depends on the
  // overrides so consumers re-render when they change.
  const getHotkey = useCallback((actionId: ActionId): string | null => effectiveHotkey(actionId, userOverrides), [userOverrides])

  // Get display string
  const getHotkeyDisplay = useCallback((actionId: ActionId): string | null => {
    const hotkey = getHotkey(actionId)
    if (!hotkey) return null
    return formatHotkeyDisplay(hotkey)
  }, [getHotkey])

  const getHotkeyKeys = useCallback((actionId: ActionId): string[] => {
    const hotkey = getHotkey(actionId)
    return hotkey ? formatHotkeyKeys(hotkey) : []
  }, [getHotkey])

  // Get action definition
  const getAction = useCallback((actionId: ActionId) => {
    return actions[actionId]
  }, [])

  const isOverridden = useCallback((actionId: ActionId) => {
    if (!(actionId in userOverrides)) return false
    const override = userOverrides[actionId] ?? null
    const fallback = defaultHotkeyOf(actionId)
    return override === null ? fallback !== null : fallback === null || !hotkeysEqual(override, fallback)
  }, [userOverrides])

  const findConflicts = useCallback((actionId: ActionId, hotkey: string): ActionId[] => {
    return (Object.keys(actions) as ActionId[]).filter((other) => {
      if (other === actionId) return false
      const otherHotkey = getHotkey(other)
      return otherHotkey !== null && hotkeysEqual(otherHotkey, hotkey)
    })
  }, [getHotkey])

  const setKeybinding = useCallback(async (actionId: ActionId, hotkey: string | null | undefined) => {
    const defaultKey = defaultHotkeyOf(actionId)
    let change: KeybindingChange
    if (hotkey === undefined || (hotkey !== null && defaultKey !== null && hotkeysEqual(hotkey, defaultKey))) {
      // Picking the default again is a reset, so the file only lists real changes
      change = { kind: 'reset' }
    } else if (hotkey === null) {
      change = { kind: 'unbind', defaultKey }
    } else {
      change = { kind: 'set', key: hotkey }
    }
    applyKeybindingsState(await window.electronAPI.updateKeybinding(actionId, change))
  }, [applyKeybindingsState])

  const resetAllKeybindings = useCallback(async () => {
    applyKeybindingsState(await window.electronAPI.resetAllKeybindings())
  }, [applyKeybindingsState])

  const openKeybindingsFile = useCallback(async () => {
    await window.electronAPI.openKeybindingsFile()
  }, [])

  const suspendHotkeys = useCallback(() => {
    suspendCountRef.current += 1
    let resumed = false
    return () => {
      if (resumed) return
      resumed = true
      suspendCountRef.current -= 1
    }
  }, [])

  // Set up global hotkey listener (installed once; reads overrides through a ref)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (suspendCountRef.current > 0) return
      // The page's own words cover the app (a stopped cloud workspace): its keys are the page's, Tab included
      if (document.querySelector('[data-app-covered]')) return
      // Keys that start or finish a code editor chord (Cmd/Ctrl+K Cmd/Ctrl+C, ...) belong to the editor
      if (isEditorChordKey(e) || belongsToScreen(e)) return

      // Build context snapshot from DOM state at event time
      const context = getKeybindingContext(e)
      const overrides = overridesRef.current

      // Check all actions for matching hotkey
      for (const [actionId, action] of Object.entries(actions)) {
        const hotkey = effectiveHotkey(actionId as ActionId, overrides)
        if (!hotkey || !matchesHotkey(e, hotkey)) continue

        // A person's own shortcut of one letter: in a text field the letter is written
        if (context.inputFocus && overrides[actionId as ActionId] && writesInTextFields(hotkey)) continue

        // Keys typed into the terminal belong to the shell
        if (context.terminalFocus && !hotkeyAllowedInTerminal(actionId, hotkey, isMac)) continue

        // Evaluate when-clause against current context
        if (!evaluateWhen((action as ActionDefinition).when, context)) continue

        const handlers = handlersRef.current.get(actionId as ActionId) || []
        for (const handler of handlers) {
          if (!handler.enabled || handler.enabled()) {
            e.preventDefault()
            e.stopPropagation()
            handler.handler()
            return
          }
        }
      }
    }

    // Capture phase for reliable interception
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [])

  const value = useMemo<ActionRegistryContextType>(() => ({
    register,
    execute,
    canExecute,
    getHotkey,
    getHotkeyDisplay,
    getHotkeyKeys,
    getAction,
    userOverrides,
    isOverridden,
    findConflicts,
    keybindings,
    editorKeybindings,
    setKeybinding,
    resetAllKeybindings,
    openKeybindingsFile,
    suspendHotkeys,
  }), [register, execute, canExecute, getHotkey, getHotkeyDisplay, getHotkeyKeys, getAction, userOverrides, isOverridden,
    findConflicts, keybindings, editorKeybindings, setKeybinding, resetAllKeybindings, openKeybindingsFile, suspendHotkeys])

  return (
    <ActionRegistryContext.Provider value={value}>
      {children}
    </ActionRegistryContext.Provider>
  )
}

export function useActionRegistry() {
  const context = useContext(ActionRegistryContext)
  if (!context) {
    throw new Error('useActionRegistry must be used within ActionRegistryProvider')
  }
  return context
}

/** The registry, or null outside ActionRegistryProvider (e.g. components rendered in the playground). */
export function useOptionalActionRegistry() {
  return useContext(ActionRegistryContext)
}
