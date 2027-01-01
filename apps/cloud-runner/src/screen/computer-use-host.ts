/**
 * The agent's `computer_use` on the workspace's screen (MCH-7): the shared controller's rules, asks and wording, on the
 * screen's driver and picture in the place of a person's computer (`apps/electron/src/main/computer-use/host.ts`).
 *
 * - `claim` starts the screen, and waits for a person or another chat that has it.
 * - Without a screen that runs there are no windows; only `claim` starts it.
 */
import { setTimeout as pause } from 'node:timers/promises'
import { parseKeyCombo } from '@nexgile/shared/computer-use/keys'
import { maskWindowsInBitmap } from '@nexgile/shared/computer-use/screen-geometry'
import type {
  ComputerUseCapture, ComputerUseCaptureOptions, ComputerUseFilm, ComputerUseFilmAbout, ComputerUseHost, ComputerUseMouseButton, ComputerUseRect, ComputerUseScrollDirection, ComputerUseStack,
  ComputerUseStep, ComputerUseTypeResult, ComputerUseWindow,
} from '@nexgile/shared/computer-use/types'
import { SCREEN_MESSAGES } from '@nexgile/shared/protocol'
import type { SessionManager } from '@nexgile/server-core/sessions'
import { MODIFIER_SYMBOL, modifierOf, symbolOfCharacter, symbolOfNamedKey, type Modifier } from './keys.ts'
import { cropped, pngOf } from './picture.ts'
import type { WorkspaceScreen } from './screen.ts'
import type { RunningScreen, ScreenWindow } from './server.ts'

/** Between two clicks of a double click, and the steps of a drag: programs tell them from a jump. */
const CLICK_PAUSE_MS = 40
const DRAG_STEPS = 12
const DRAG_STEP_MS = 12
/** The driver turns the wheel by this many steps at once. */
const WHEEL_AT_ONCE = 10
/** Programs draw what an input did before the agent looks. */
const SETTLE_MS = 120

/** The sessions' `computer_use` is this screen from the first time that there is one; its going and coming change what agents are offered. */
export function offerComputerUse(screen: WorkspaceScreen, sessions: Pick<SessionManager, 'setComputerUseHost' | 'getComputerUseStatus'>): void {
  let isSet = false
  let before: string | null = null
  const look = () => {
    const reason = screen.unavailable()
    if (!isSet && screen.state().status !== 'off') {
      isSet = true
      sessions.setComputerUseHost(new ScreenComputerUseHost(screen))
    } else if (isSet && reason !== before) void sessions.getComputerUseStatus()
    before = reason
  }
  screen.onState(look)
  look()
}

const asWindow = (window: ScreenWindow): ComputerUseWindow => ({
  id: String(window.id), app: window.app, title: window.title, bounds: window.bounds, frame: window.frame,
  ...(window.pid ? { pid: window.pid } : {}),
  ...(window.focused ? { focused: true } : {}),
  ...(window.minimized ? { minimized: true } : {}),
  ...(window.ownerId ? { ownerId: String(window.ownerId) } : {}),
  ...(window.popup ? { popup: true } : {}),
})

export class ScreenComputerUseHost implements ComputerUseHost {
  readonly place = 'workspace'

  constructor(private readonly screen: WorkspaceScreen) {}

  async unavailableReason(): Promise<string | null> {
    return this.screen.unavailable()
  }

  async claim(sessionId: string, goOn: () => boolean): Promise<{ changedHands: boolean }> {
    const { handedBack } = await this.screen.forAgent(sessionId, goOn)
    return { changedHands: handedBack }
  }

  release(sessionId: string): void {
    this.screen.agentLeft(sessionId)
  }

  messageFrom(sessionId: string, from: string | undefined): void {
    this.screen.messageFrom(sessionId, from)
  }

  // -- The film --------------------------------------------------------------------

  acted(sessionId: string, step: ComputerUseStep): void {
    this.screen.films?.acted(sessionId, step)
  }

  async startFilm(sessionId: string): Promise<void> {
    if (!this.screen.films) throw new Error('This workspace cannot make films.')
    await this.screen.films.start(sessionId)
  }

  async finishFilm(sessionId: string, folder: string, about?: ComputerUseFilmAbout): Promise<ComputerUseFilm | null> {
    return this.screen.films?.finish(sessionId, folder, about) ?? null
  }

  // -- Windows ---------------------------------------------------------------------

  private need(): RunningScreen {
    const running = this.screen.current
    if (!running) throw new Error(SCREEN_MESSAGES.notRunning)
    return running
  }

  private async windows(): Promise<ScreenWindow[]> {
    return this.screen.current?.driver.windows() ?? []
  }

  async listWindows(): Promise<ComputerUseWindow[]> {
    return (await this.windows()).map(asWindow)
  }

  async stackedWindows(): Promise<ComputerUseStack> {
    return { windows: (await this.windows()).filter(window => !window.minimized).map(asWindow), ordered: true }
  }

  async activeWindow(): Promise<ComputerUseWindow | null> {
    const window = (await this.windows()).find(one => one.focused)
    return window ? asWindow(window) : null
  }

  async focusWindow(windowId: string): Promise<void> {
    const id = Number(windowId)
    if (!(await this.windows()).some(window => window.id === id)) throw new Error(`Window ${windowId} is no longer open.`)
    await this.need().driver.activate(id)
  }

  async screenBounds(): Promise<ComputerUseRect> {
    return { x: 0, y: 0, ...this.screen.state().size }
  }

  // -- Pictures --------------------------------------------------------------------

  async captureScreen(options?: ComputerUseCaptureOptions): Promise<ComputerUseCapture> {
    return this.capture(await this.screenBounds(), options)
  }

  async captureWindow(window: ComputerUseWindow, options?: ComputerUseCaptureOptions): Promise<ComputerUseCapture> {
    const { driver } = this.need()
    // Its own picture, not that of what covers it
    if (!window.focused) {
      await driver.activate(Number(window.id))
      await pause(SETTLE_MS)
    }
    return this.capture(window.bounds, options, window)
  }

  /** `area` of the screen. With `of`, windows of other programs are blacked out too: the ask was for that window alone. */
  private async capture(area: ComputerUseRect, options: ComputerUseCaptureOptions | undefined, of?: ComputerUseWindow): Promise<ComputerUseCapture> {
    const stack = await this.stackedWindows()
    const { picture: look } = this.need()
    await look.fresh?.()
    const pixels = look.take(this.screen.state().size)!
    const picture = cropped(pixels, area)
    const others = new Set<string>()
    const hidden = maskWindowsInBitmap(picture.rgba, picture.width, picture.height, area, stack, (window) => {
      if (options?.hide?.(window)) return true
      const isOther = of !== undefined && window.app !== of.app
      if (isOther) others.add(window.id)
      return isOther
    }).filter(window => !others.has(window.id))
    const size = options?.size ?? { width: area.width, height: area.height }
    return { png: await pngOf(picture, size), ...size, bounds: area, ...(hidden.length > 0 ? { hidden } : {}) }
  }

  // -- Mouse and keyboard ------------------------------------------------------------

  /** The panel shows what was done at once; the agent's next look finds it drawn. */
  private async done(): Promise<void> {
    await this.need().driver.sync()
    this.screen.agentActed()
    await pause(SETTLE_MS)
  }

  pointerPosition(): Promise<{ x: number; y: number }> {
    const running = this.screen.current
    return running ? running.driver.pointer() : Promise.resolve({ x: 0, y: 0 })
  }

  async mouseMove(x: number, y: number): Promise<void> {
    this.need().driver.move(x, y)
    await this.done()
  }

  async click(x: number, y: number, options?: { button?: ComputerUseMouseButton; count?: number }): Promise<void> {
    const { driver } = this.need()
    const button = options?.button ?? 'left'
    driver.move(x, y)
    for (let i = 0; i < (options?.count ?? 1); i++) {
      if (i > 0) await pause(CLICK_PAUSE_MS)
      driver.button(button, true)
      driver.button(button, false)
      await driver.sync()
    }
    await this.done()
  }

  async drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
    const { driver } = this.need()
    driver.move(fromX, fromY)
    driver.button('left', true)
    try {
      for (let i = 1; i <= DRAG_STEPS; i++) {
        await driver.sync()
        await pause(DRAG_STEP_MS)
        driver.move(fromX + ((toX - fromX) * i) / DRAG_STEPS, fromY + ((toY - fromY) * i) / DRAG_STEPS)
      }
      await driver.sync()
      await pause(DRAG_STEP_MS)
    } finally {
      driver.button('left', false)
    }
    await this.done()
  }

  async scroll(x: number, y: number, direction: ComputerUseScrollDirection, amount: number): Promise<void> {
    const { driver } = this.need()
    driver.move(x, y)
    for (let left = amount; left > 0; left -= WHEEL_AT_ONCE) {
      const steps = Math.min(left, WHEEL_AT_ONCE) * (direction === 'up' || direction === 'left' ? -1 : 1)
      const isAcross = direction === 'left' || direction === 'right'
      driver.turnWheel(isAcross ? steps : 0, isAcross ? 0 : steps)
      await driver.sync()
    }
    await this.done()
  }

  async typeText(text: string, options?: { windowId?: string }): Promise<ComputerUseTypeResult> {
    const { driver } = this.need()
    const id = options?.windowId ? Number(options.windowId) : null
    const app = id === null ? null : (await this.windows()).find(window => window.id === id)?.app
    let interruptedBy: string | undefined
    const typed = await driver.type(text, async () => {
      if (id === null) return true
      const active = await driver.activeWindow()
      if (active === null || active === id) return true
      const window = (await driver.windows()).find(one => one.id === active)
      // A dialog of the same program that the text opened takes the rest of it, as it would for a person
      if (!window || window.app === app) return true
      interruptedBy = window.app
      return false
    })
    await this.done()
    // The controller counts as the text does (UTF-16), the driver in characters
    return { typed: interruptedBy ? [...text].slice(0, typed).join('').length : text.length, ...(interruptedBy ? { interruptedBy } : {}) }
  }

  async pressKey(combo: string): Promise<void> {
    const { modifiers, key } = parseKeyCombo(combo)
    const only = modifierOf(key)
    const symbol = [...key].length === 1 ? symbolOfCharacter(key) : symbolOfNamedKey(key)
    if (symbol === null && !only) throw new Error(`The screen has no key "${key}".`)
    const held = new Set<Modifier>(modifiers.flatMap(name => modifierOf(name) ?? []))
    await this.need().driver.press(symbol ?? MODIFIER_SYMBOL[only!], held)
    await this.done()
  }

  /** Nobody else's hands are on it: `claim` waits for a person who has it. */
  userIdleSeconds(): number {
    return Number.MAX_SAFE_INTEGER
  }
}
