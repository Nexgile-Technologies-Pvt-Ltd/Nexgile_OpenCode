/**
 * The screen of a cloud workspace (MCH-7): one display for programs that are no web page. The runner has it
 * (`apps/cloud-runner/src/screen/`), and the Screen panel beside the Browser panel shows it. Its picture and a person's
 * input go as the Browser panel's do (`browser-live-view.ts`): JPEG frames that each watcher acknowledges, input in the
 * frame's pixels. Browser-safe.
 */

/** The switch: the image's programs, the panel and the `computer_use` tool in the cloud. */
export const SCREEN_FEATURE = 'cloud.desktop_screen'

export interface ScreenSize {
  width: number
  height: number
}

export const SCREEN_LIMITS = {
  /** The sizes a person may choose. */
  sizes: [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
    { width: 1680, height: 1050 },
    { width: 1920, height: 1080 },
  ],
  defaultSize: { width: 1440, height: 900 },
  /** Nobody looked at it or used it for this long: it ends, and with it the programs on it. */
  unusedMs: 10 * 60_000,
  /** The memory the workspace needs at least, in MB: size `medium` has 4096. */
  memoryMb: 3000,
} as const

/**
 * - `off`: switched off, or this workspace's runner has none.
 * - `too-small`: the workspace has less memory than a screen and its programs need.
 * - `not-here`: the screen of a company's Windows or Mac that cannot be used now; `reason` says why and what to do (MCH-11).
 * - `ready`: nothing runs yet; it starts by itself when a program opens a window, or with Start.
 * - `asleep`: it is the screen of a thread's own machine, which does not run now; Start wakes it (only with `threadId`).
 */
export type ScreenStatus = 'off' | 'too-small' | 'not-here' | 'asleep' | 'ready' | 'starting' | 'running'

export interface ScreenHolder {
  /** The member's user id (`principal.sub`). */
  sub: string
  /** Their display name; may be empty. */
  name: string
}

export interface ScreenState {
  status: ScreenStatus
  size: ScreenSize
  /** The system of the company's computer whose screen it is. It has a size of its own, and its programs go on when nobody looks. */
  of?: 'windows' | 'macos'
  /** With `not-here`. */
  reason?: string
  /** The programs with a window on it, by name. */
  programs: string[]
  /** What the screen itself takes of the workspace's memory, in bytes, while it runs. */
  memoryBytes?: number
  /** The member who drives it. Without one the agent may. */
  holder?: ScreenHolder
  /** The chat whose agent uses it now. */
  agentSessionId?: string
  /** Why it ended last, until it starts again. */
  ended?: 'unused' | 'stopped' | 'failed'
  /** The thread on whose own machine it is (MCH-2); absent: the workspace's. The workspace adds it to what that machine says. */
  threadId?: string
  /** With `asleep`: the thread is resolved, or that machine is deleted. Nothing starts it for a look. */
  gone?: true
}

export type ScreenTakeoverAction = 'take-over' | 'give-back' | 'panel-closed'

export function isScreenSize(size: unknown): size is ScreenSize {
  if (!size || typeof size !== 'object') return false
  const { width, height } = size as Partial<ScreenSize>
  return SCREEN_LIMITS.sizes.some(offered => offered.width === width && offered.height === height)
}

/** What the runner answers in words (the web app shows them as they are). */
export const SCREEN_MESSAGES = {
  off: 'The screen is switched off for this workspace right now.',
  tooSmall: 'A screen needs a workspace of size medium or larger.',
  notRunning: 'The screen is not running.',
  failed: 'The screen could not be started.',
  ownSize: 'This is the screen of a computer, which has its own size.',
} as const
