/** What the Screen and the Phone panel make of the runner's state (MCH-7, MCH-8): who drives, and how a person's keys get there. */
import type { BrowserPanelInput, ScreenState } from '@nexgile/shared/protocol'
import type { LiveViewSource } from '../browser/LiveBrowserView'

/** The live view asks for a picture by name; the workspace has one screen. */
export const SCREEN_VIEW_ID = 'screen'

export type ScreenDriver =
  | { kind: 'you' }
  | { kind: 'member'; name: string }
  /** This chat's agent, or another chat's */
  | { kind: 'agent' }
  | { kind: 'other-agent'; sessionId: string }
  | { kind: 'nobody' }

export function screenDriver(state: Pick<ScreenState, 'holder' | 'agentSessionId'>, me: { sub: string | undefined; sessionId: string | undefined }): ScreenDriver {
  if (state.holder) return state.holder.sub === me.sub ? { kind: 'you' } : { kind: 'member', name: state.holder.name.trim() }
  if (!state.agentSessionId) return { kind: 'nobody' }
  return state.agentSessionId === me.sessionId ? { kind: 'agent' } : { kind: 'other-agent', sessionId: state.agentSessionId }
}

const [CTRL, META] = [2, 4]

/** For programs of Linux and of Windows: what a Mac does with ⌘ they do with Ctrl. */
export function forLinuxKeys(event: BrowserPanelInput): BrowserPanelInput {
  if (event.kind === 'text' || event.kind === 'wheel') return event
  const modifiers = event.modifiers && event.modifiers & META ? (event.modifiers & ~META) | CTRL : event.modifiers
  if (event.kind === 'key' && event.key === 'Meta') return { ...event, key: 'Control', code: event.code.replace('Meta', 'Control'), modifiers }
  return { ...event, modifiers }
}

/** On the screen of a company's Mac (MCH-11), Ctrl is ⌘ for who has no such key. */
export function forMacKeys(event: BrowserPanelInput): BrowserPanelInput {
  if (event.kind === 'text' || event.kind === 'wheel') return event
  const modifiers = event.modifiers && event.modifiers & CTRL ? (event.modifiers & ~CTRL) | META : event.modifiers
  if (event.kind === 'key' && event.key === 'Control') return { ...event, key: 'Meta', code: event.code.replace('Control', 'Meta'), modifiers }
  return { ...event, modifiers }
}

/** How the keys of a person go to a screen: between a Mac and another system, the key of the shortcuts is the other's. */
export function keysTo(screen: ScreenState['of'], isMac: boolean): ((event: BrowserPanelInput) => BrowserPanelInput) | null {
  if (isMac === (screen === 'macos')) return null
  return isMac ? forLinuxKeys : forMacKeys
}

/** The live picture of the screen beside a chat and the person's input to it, for `LiveBrowserView`. */
export function screenSource(isMac: boolean, { of, threadId, sessionId }: Pick<ScreenState, 'of' | 'threadId'> & { sessionId: string | undefined }): LiveViewSource {
  const { screen } = window.electronAPI
  const as = keysTo(of, isMac)
  return {
    api: {
      watch: (_id, options) => screen.watch(options, sessionId),
      unwatch: () => screen.unwatch(sessionId),
      frameAck: (_id, seq) => screen.frameAck(seq, sessionId),
      // Another panel of this window may show the workspace's, or another thread's
      onFrame: callback => screen.onFrame((frame, from) => { if (from === threadId) callback(SCREEN_VIEW_ID, frame) }),
      input: (_id, events) => screen.input(as ? events.map(as) : events, sessionId),
    },
    takesKeys: true,
    words: {
      label: 'cloud.screen.viewLabel',
      hint: 'cloud.screen.viewHint',
      watching: 'cloud.screen.viewWatching',
      reconnecting: 'cloud.screen.reconnecting',
      stalled: 'cloud.screen.stalled',
      tooMany: 'cloud.screen.tooManyWatchers',
      closed: 'cloud.screen.closed',
      tooLarge: 'cloud.screen.inputTooLarge',
    },
  }
}

/** Megabytes as the panel's line says them. */
export const megabytes = (bytes: number): number => Math.round(bytes / 1024 / 1024)
