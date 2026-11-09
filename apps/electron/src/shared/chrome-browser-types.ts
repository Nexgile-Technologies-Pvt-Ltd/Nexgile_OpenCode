/**
 * Types for letting the agent use the user's own Chrome through the Nexgile Code extension
 * (issue #75). No imports: the main process, the renderer and the end-to-end tests share them.
 */

export type AgentBrowserChoice = 'builtin' | 'chrome'

export interface ChromeBrowserStatus {
  /** Which browser the agent drives */
  agentBrowser: AgentBrowserChoice
  /** The app is waiting for the extension (only while "Your Chrome" is chosen) */
  listening: boolean
  /** The extension is connected and paired */
  connected: boolean
  /** "NXG-<port>-<token>" to paste into the extension; null while not listening */
  connectionCode: string | null
  /** The connected Chrome's user agent */
  userAgent?: string
  /** Folder to load with "Load unpacked" in chrome://extensions */
  extensionDir: string
  extensionId: string
}
