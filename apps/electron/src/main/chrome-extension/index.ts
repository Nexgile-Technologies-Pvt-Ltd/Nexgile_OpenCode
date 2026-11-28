/**
 * "Your Chrome" for agent browsing (issue #75, CW-53): ties the Settings choice, the pairing code,
 * the local server the extension connects to, and the extension files the user loads into Chrome.
 */

import { cpSync, existsSync, mkdirSync, rmSync } from 'fs'
import { join } from 'path'
import type { BrowserPaneFns } from '@nexgile/shared/agent'
import {
  getAgentBrowser,
  setAgentBrowser,
  getChromeExtensionToken,
  setChromeExtensionToken,
  type AgentBrowser,
} from '@nexgile/shared/config/storage'
import { mainLog } from '../logger'
import { ChromeExtensionServer, newPairingToken, CHROME_EXTENSION_ID, type ChromeBridgeStatus } from './server'
import { ChromeBrowserController } from './chrome-browser'
import type { ChromeBrowserStatus } from '@nexgile/app-ui/shared/chrome-browser-types'

export { CHROME_EXTENSION_ID } from './server'

export interface ChromeBrowserBridgeOptions {
  /** The extension as bundled with the app (dist/resources/chrome-extension) */
  extensionSourceDir: string
  /** Where the extension is copied for "Load unpacked" (inside the app's config folder) */
  extensionInstallDir: string
  workspaceForSession?: (sessionId: string) => string | null
  /** Port to listen on; 0 picks a free one (tests) */
  preferredPort?: number
  /** Origin the server accepts; tests use the extension id their Chrome reports */
  origin?: string
}

export class ChromeBrowserBridge {
  readonly server: ChromeExtensionServer

  readonly controller: ChromeBrowserController

  private fnsBySession = new Map<string, BrowserPaneFns>()

  private listeners = new Set<(status: ChromeBrowserStatus) => void>()

  constructor(private readonly options: ChromeBrowserBridgeOptions) {
    this.server = new ChromeExtensionServer({ preferredPort: options.preferredPort, origin: options.origin })
    this.controller = new ChromeBrowserController(this.server, options.workspaceForSession)
    this.server.on('status', () => this.notify())
  }

  private token(): string {
    let token = getChromeExtensionToken()
    if (!token) {
      token = newPairingToken()
      setChromeExtensionToken(token)
    }
    return token
  }

  /** Start or stop listening to match the saved choice. */
  async apply(): Promise<void> {
    if (getAgentBrowser() === 'chrome') {
      try {
        this.installExtensionFiles()
        const port = await this.server.start(this.token())
        mainLog.info(`[chrome-browser] waiting for the Chrome extension on 127.0.0.1:${port}`)
      } catch (error) {
        mainLog.error('[chrome-browser] could not start:', error)
      }
    } else if (this.server.isListening) {
      this.server.stop()
      mainLog.info('[chrome-browser] stopped (agent uses the built-in browser)')
    }
    this.notify()
  }

  async setAgentBrowser(browser: AgentBrowser): Promise<ChromeBrowserStatus> {
    setAgentBrowser(browser)
    await this.apply()
    return this.status()
  }

  /** A new connection code; the paired Chrome has to pair again. */
  async resetConnectionCode(): Promise<ChromeBrowserStatus> {
    setChromeExtensionToken(newPairingToken())
    if (this.server.isListening) await this.server.start(this.token())
    return this.status()
  }

  /** Copies the bundled extension to a real folder Chrome can load (the app's own files may sit in an archive). */
  installExtensionFiles(): string {
    const target = this.options.extensionInstallDir
    if (!existsSync(this.options.extensionSourceDir)) throw new Error(`Chrome extension files are missing: ${this.options.extensionSourceDir}`)
    rmSync(target, { recursive: true, force: true })
    mkdirSync(target, { recursive: true })
    cpSync(this.options.extensionSourceDir, target, { recursive: true })
    return target
  }

  status(): ChromeBrowserStatus {
    const bridge: ChromeBridgeStatus = this.server.status()
    return {
      agentBrowser: getAgentBrowser(),
      ...bridge,
      extensionDir: this.options.extensionInstallDir,
      extensionId: CHROME_EXTENSION_ID,
    }
  }

  onStatus(listener: (status: ChromeBrowserStatus) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(): void {
    const status = this.status()
    for (const listener of this.listeners) listener(status)
  }

  /** Browser functions for a session while "Your Chrome" is chosen; null means the built-in browser. */
  paneFnsFor(sessionId: string): BrowserPaneFns | null {
    if (getAgentBrowser() !== 'chrome') return null
    let fns = this.fnsBySession.get(sessionId)
    if (!fns) {
      fns = this.controller.paneFnsFor(sessionId)
      this.fnsBySession.set(sessionId, fns)
    }
    return fns
  }

  stop(): void {
    this.server.stop()
  }
}

export function defaultExtensionInstallDir(configDir: string): string {
  return join(configDir, 'chrome-extension')
}
