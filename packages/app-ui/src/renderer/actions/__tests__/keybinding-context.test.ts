import { afterEach, describe, expect, it } from 'bun:test'
import { setDismissibleLayerBridge } from '../../lib/dismissible-layer-bridge'
import { actions, type ActionId } from '../definitions'
import type { ActionDefinition } from '../types'
import { belongsToScreen, evaluateWhen, getKeybindingContext, hotkeyAllowedInTerminal } from '../keybinding-context'

const originalDocument = globalThis.document

afterEach(() => {
  setDismissibleLayerBridge(null)
  ;(globalThis as unknown as { document: Document | undefined }).document = originalDocument
})

describe('getKeybindingContext', () => {
  it('sets menuOpen=true when dismissible stack has open layers', () => {
    setDismissibleLayerBridge({
      registerLayer: () => () => {},
      hasOpenLayers: () => true,
      getTopLayer: () => ({ id: 'island-1', type: 'island', priority: 200 }),
      closeTop: () => true,
      handleEscape: () => true,
    })

    ;(globalThis as unknown as { document: { querySelector: (_selector: string) => null } }).document = {
      querySelector: () => null,
    }

    const event = {
      target: { tagName: 'DIV', isContentEditable: false },
    } as unknown as KeyboardEvent

    const context = getKeybindingContext(event)
    expect(context.menuOpen).toBe(true)
  })

  it('sets menuOpen=true when island dialog overlay is open', () => {
    ;(globalThis as unknown as { document: { querySelector: (selector: string) => object | null } }).document = {
      querySelector: (selector: string) => {
        if (selector.includes('[data-ca-island-dialog="true"][data-state="open"]')) {
          return {}
        }

        return null
      },
    }

    const event = {
      target: { tagName: 'DIV', isContentEditable: false },
    } as unknown as KeyboardEvent

    const context = getKeybindingContext(event)
    expect(context.menuOpen).toBe(true)
  })

  it('sets menuOpen=false when no overlay is open', () => {
    ;(globalThis as unknown as { document: { querySelector: (_selector: string) => null } }).document = {
      querySelector: () => null,
    }

    const event = {
      target: { tagName: 'DIV', isContentEditable: false },
    } as unknown as KeyboardEvent

    const context = getKeybindingContext(event)
    expect(context.menuOpen).toBe(false)
  })
})

describe('terminal focus', () => {
  it('sets terminalFocus when the key is typed inside the integrated terminal', () => {
    ;(globalThis as unknown as { document: { querySelector: (_selector: string) => null } }).document = {
      querySelector: () => null,
    }
    const inside = {
      target: { tagName: 'TEXTAREA', isContentEditable: false, closest: (s: string) => (s === '[data-terminal]' ? {} : null) },
    } as unknown as KeyboardEvent
    const outside = {
      target: { tagName: 'TEXTAREA', isContentEditable: false, closest: () => null },
    } as unknown as KeyboardEvent
    expect(getKeybindingContext(inside).terminalFocus).toBe(true)
    expect(getKeybindingContext(outside).terminalFocus).toBe(false)
  })

  it('gives every key to a program on the workspace\'s screen while the person drives it', () => {
    const typed = (inside: string | null) => ({ target: { closest: (selector: string) => (selector === inside ? {} : null) } }) as unknown as KeyboardEvent
    expect(belongsToScreen(typed('[data-takes-keys]'))).toBe(true)
    expect(belongsToScreen(typed('[data-terminal]'))).toBe(false)
    expect(belongsToScreen({ target: null } as unknown as KeyboardEvent)).toBe(false)
  })

  it('keeps shell keys for the shell and lets the terminal toggle and macOS ⌘ shortcuts through', () => {
    expect(hotkeyAllowedInTerminal('view.toggleTerminal', 'ctrl+`', false)).toBe(true)
    expect(hotkeyAllowedInTerminal('view.toggleTerminal', 'ctrl+`', true)).toBe(true)
    // Ctrl+K / Ctrl+B / Escape / Shift+Tab go to the shell on Windows and Linux
    expect(hotkeyAllowedInTerminal('app.search', 'mod+k', false)).toBe(false)
    expect(hotkeyAllowedInTerminal('view.toggleSidebar', 'mod+b', false)).toBe(false)
    expect(hotkeyAllowedInTerminal('chat.stopProcessing', 'escape', false)).toBe(false)
    expect(hotkeyAllowedInTerminal('chat.cyclePermissionMode', 'shift+tab', true)).toBe(false)
    // ⌘K still opens search on macOS
    expect(hotkeyAllowedInTerminal('app.search', 'mod+k', true)).toBe(true)
  })
})

describe('code editor focus', () => {
  const fires = (action: ActionId, place: string) => {
    ;(globalThis as unknown as { document: { querySelector: (_selector: string) => null } }).document = {
      querySelector: () => null,
    }
    const pressed = {
      target: { tagName: 'DIV', isContentEditable: false, closest: (s: string) => (s === place ? {} : null) },
    } as unknown as KeyboardEvent
    return evaluateWhen((actions[action] as ActionDefinition).when, getKeybindingContext(pressed))
  }

  it('leaves Escape to the editor, so closing its peek or find box does not stop a working agent', () => {
    expect(fires('chat.stopProcessing', '.monaco-editor')).toBe(false)
    expect(fires('chat.stopProcessing', '.chat')).toBe(true)
  })

  it('leaves Ctrl+/ to the editor, which comments the line out', () => {
    expect(fires('app.keyboardShortcuts', '.monaco-editor')).toBe(false)
    expect(fires('app.keyboardShortcuts', '.chat')).toBe(true)
  })
})
