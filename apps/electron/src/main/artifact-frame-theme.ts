/**
 * Light or dark for the artifact frames of a window (ART-12, #245).
 *
 * Pages and other artifact frames are sandboxed without `allow-same-origin`, so Chromium runs them in a
 * process of their own (an out-of-process iframe): the app cannot touch their document, and neither the
 * iframe's `color-scheme` nor the window's own preference reaches them. What a page answers to
 * `prefers-color-scheme` is set here instead, per frame, through the DevTools protocol of the window
 * (`Emulation.setEmulatedMedia` on each child frame's session, found with `Target.setAutoAttach`): the
 * frames switch at once, without a reload, and static pages (no scripts) switch too. The app's own
 * document is never emulated, so its theme keeps following its own setting.
 *
 * `theme: null` lets go: the debugger is detached, which drops every override, and frames follow the
 * system again. The view that shows artifacts sets the theme while it is open (useArtifactFrameTheme).
 */
import type { WebContents } from 'electron'
import { mainLog } from './logger'

export type ArtifactFrameTheme = 'light' | 'dark'

interface FrameThemeState {
  theme: ArtifactFrameTheme
  /** Child frame sessions (flattened), each emulated with `theme`. */
  sessions: Set<string>
  listener: (event: unknown, method: string, params: any) => void
}

const states = new WeakMap<WebContents, FrameThemeState>()

function mediaFor(theme: ArtifactFrameTheme | null) {
  return { features: [{ name: 'prefers-color-scheme', value: theme ?? '' }] }
}

async function emulate(contents: WebContents, sessionId: string, theme: ArtifactFrameTheme): Promise<void> {
  await contents.debugger.sendCommand('Emulation.setEmulatedMedia', mediaFor(theme), sessionId).catch(() => {
    // The frame went away meanwhile
  })
}

/** Sets the scheme every artifact frame of this window answers to, or lets go with `null`. */
export async function setArtifactFrameTheme(contents: WebContents, theme: ArtifactFrameTheme | null): Promise<boolean> {
  if (contents.isDestroyed()) return false
  const current = states.get(contents)
  if (theme === null) {
    if (!current) return true
    states.delete(contents)
    contents.debugger.removeListener('message', current.listener as never)
    try {
      contents.debugger.detach()
    } catch {
      // Already detached
    }
    return true
  }
  if (current) {
    if (current.theme === theme) return true
    current.theme = theme
    await Promise.all([...current.sessions].map(sessionId => emulate(contents, sessionId, theme)))
    return true
  }

  if (contents.debugger.isAttached()) {
    // Something else (DevTools protocol work of the browser pane, a test) holds the debugger: leave it be
    mainLog.warn('[artifact-frame-theme] the window has a debugger attached already; frames follow the system theme')
    return false
  }
  try {
    contents.debugger.attach('1.3')
  } catch (error) {
    mainLog.warn('[artifact-frame-theme] could not attach:', error)
    return false
  }
  const state: FrameThemeState = {
    theme,
    sessions: new Set(),
    listener: (_event, method, params) => {
      if (method === 'Target.attachedToTarget' && params?.targetInfo?.type === 'iframe') {
        state.sessions.add(params.sessionId)
        void emulate(contents, params.sessionId, state.theme)
      } else if (method === 'Target.detachedFromTarget') {
        state.sessions.delete(params?.sessionId)
      }
    },
  }
  states.set(contents, state)
  contents.debugger.on('message', state.listener as never)
  contents.debugger.once('detach', () => {
    if (states.get(contents) === state) states.delete(contents)
  })
  try {
    await contents.debugger.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
    return true
  } catch (error) {
    mainLog.warn('[artifact-frame-theme] could not follow the frames:', error)
    await setArtifactFrameTheme(contents, null)
    return false
  }
}
