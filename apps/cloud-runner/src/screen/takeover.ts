/**
 * Who drives the workspace's screen (MCH-7) or one of its phones (MCH-8), as with a cloud browser (`packages/browser-host/src/takeover.ts`):
 *
 * - A member takes it with Take over, and has it until they give it back, close the panel, write to the chat whose agent
 *   used it, or send no input for 10 minutes. Meanwhile the agent's actions wait, and everybody else only watches.
 * - Taking it from another member is for the workspace's owner alone.
 * - Viewers never drive, nor does somebody whose roles in the organisation do not have the right to use the browser.
 */
import { BROWSER_TAKEOVER_IDLE_MS, CodedError, type ScreenHolder, type ScreenTakeoverAction } from '@nexgile/shared/protocol'
import { hasCloudRight, isTheirWorkspace, looksOnly } from '@nexgile/shared/protocol/cloud-rights'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'

export type HandBack = 'given-back' | 'panel-closed' | 'message' | 'timeout' | 'ended'

const nameOf = (holder: ScreenHolder): string => holder.name.trim() || 'Another member'
const refused = (message: string) => new CodedError('FORBIDDEN_ROLE', message)

/** What is driven: the workspace's screen, or one of its phones (MCH-8). */
export type Driven = 'screen' | 'phone'

export function assertMayDrive(caller: BrowserPanelCaller, what: string, driven: Driven = 'screen'): void {
  if (looksOnly(caller)) throw refused(`A viewer can watch the ${driven} but not ${what}.`)
  if (!hasCloudRight(caller, 'cowork.browser.use')) throw refused(`Your roles in the organisation do not let you use the browser and the ${driven} of a workspace, so you can watch it but not ${what}.`)
}

export class ScreenTakeover {
  private held: { holder: ScreenHolder; lastInputAt: number } | null = null

  constructor(private readonly options: { what: Driven; now(): number; changed(handBack: HandBack | null): void; idleMs?: number }) {}

  get holder(): ScreenHolder | null {
    return this.held?.holder ?? null
  }

  act(action: ScreenTakeoverAction, caller: BrowserPanelCaller): void {
    if (action === 'panel-closed') {
      if (this.held?.holder.sub === caller.sub) this.end('panel-closed')
      return
    }
    assertMayDrive(caller, 'take it over', this.options.what)
    const holder = this.holder
    if (action === 'give-back') {
      if (!holder) return
      if (holder.sub !== caller.sub && !isTheirWorkspace(caller)) throw refused(`${nameOf(holder)} has the ${this.options.what}: only they or the workspace's owner can give it back.`)
      this.end('given-back')
      return
    }
    if (holder?.sub === caller.sub) return
    if (holder && !isTheirWorkspace(caller)) throw refused(`${nameOf(holder)} has the ${this.options.what}. Only the workspace's owner can take it from them.`)
    this.held = { holder: { sub: caller.sub, name: caller.name }, lastInputAt: this.options.now() }
    this.options.changed(null)
  }

  /** Whether the caller's input goes to the screen; it counts as use. */
  takesInput(caller: BrowserPanelCaller): boolean {
    if (!this.held || this.held.holder.sub !== caller.sub || !hasCloudRight(caller, 'cowork.browser.use')) return false
    this.held.lastInputAt = this.options.now()
    return true
  }

  /** Refuses what only the one who drives may do; without a driver, any editor. */
  assertMayChange(caller: BrowserPanelCaller, what: string): void {
    assertMayDrive(caller, what, this.options.what)
    const holder = this.holder
    if (holder && holder.sub !== caller.sub) throw refused(`${nameOf(holder)} has the ${this.options.what}: only they can ${what} now.`)
  }

  /** A member wrote to the chat whose agent used the screen. */
  message(from: string | undefined): void {
    if (this.held && this.held.holder.sub === from) this.end('message')
  }

  /** Gives it back when its holder did nothing for the idle time. */
  sweep(): void {
    if (this.held && this.options.now() - this.held.lastInputAt >= (this.options.idleMs ?? BROWSER_TAKEOVER_IDLE_MS)) this.end('timeout')
  }

  end(how: HandBack): void {
    if (!this.held) return
    this.held = null
    this.options.changed(how)
  }
}
