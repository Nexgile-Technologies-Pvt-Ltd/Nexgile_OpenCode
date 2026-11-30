/**
 * The live view of a cloud browser (RUN-14): the limits the runner applies and the web app's Browser
 * panel (WEB-08) follows, and the sizes both compute the same way. Browser-safe.
 *
 * A watcher calls `browser-pane:watch`, gets `browser-pane:frame` pushes (JPEG, base64) and
 * acknowledges each with `browser-pane:frame-ack` before the next one comes; frames in between are
 * dropped, never queued. Input (`browser-pane:input`) is in the frame's pixels.
 */

import { BROWSER_TAKEOVER_IDLE_MS } from './browser-takeover'

export const BROWSER_LIVE_VIEW_LIMITS = {
  /** JPEG quality of the frames. */
  quality: 60,
  /** A frame fits 1280 x 800 either way round: its longer side at most 1280, its shorter at most 800. */
  frameLongSide: 1280,
  frameShortSide: 800,
  /** Frames a second to each watcher. */
  framesPerSecond: 10,
  /** From this many watchers of one browser on, each gets `crowdedFramesPerSecond`. */
  crowdedWatchers: 20,
  crowdedFramesPerSecond: 2,
  /** The screencast stops this long after the last watcher left; one who comes back sooner reuses it. */
  lingerMs: 5_000,
  /** Watchers of one browser. */
  watchersPerBrowser: 50,
  /** Browsers one client watches at once. */
  watchedPerClient: 4,
  /** Events in one `browser-pane:input` call. */
  eventsPerCall: 50,
  /** Events a second from one client, across calls. */
  eventsPerSecond: 200,
  /** Characters of one `text` event. */
  textChars: 10_000,
  /** Characters of a `key` event's `key` and of its `code`. */
  keyChars: 32,
  /** `browser-pane:set-view-size`: the page sizes a person may set, in CSS pixels, and the default. */
  view: { minWidth: 320, maxWidth: 1920, minHeight: 240, maxHeight: 1200, width: 1280, height: 800 },
  /** A member who has the browser and sends no input for this long hands it back. */
  holderIdleMs: BROWSER_TAKEOVER_IDLE_MS,
} as const

/** What the runner answers in words (the web app shows them as they are). */
export const BROWSER_LIVE_VIEW_MESSAGES = {
  closed: 'This browser is no longer open.',
  tooManyWatchers: 'Too many people are watching this browser.',
  deviceScreen: 'This browser shows a phone or tablet, whose screen has its own size. Switch it to the desktop first.',
} as const

const positive = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : undefined

/**
 * The most a frame of a page of `page` CSS pixels may measure, given what a watcher asked: the
 * runner's limit (1280 x 800, turned for a portrait page), lowered to `asked` where it asks less.
 */
export function frameBox(page: { width: number; height: number }, asked: { maxWidth?: number; maxHeight?: number } = {}): { maxWidth: number; maxHeight: number } {
  const portrait = page.height > page.width
  const limitWidth = portrait ? BROWSER_LIVE_VIEW_LIMITS.frameShortSide : BROWSER_LIVE_VIEW_LIMITS.frameLongSide
  const limitHeight = portrait ? BROWSER_LIVE_VIEW_LIMITS.frameLongSide : BROWSER_LIVE_VIEW_LIMITS.frameShortSide
  return {
    maxWidth: Math.min(limitWidth, positive(asked.maxWidth) ?? limitWidth),
    maxHeight: Math.min(limitHeight, positive(asked.maxHeight) ?? limitHeight),
  }
}

/** The size of a frame of `page` that fits `box`, keeping its shape and never larger than the page. */
export function fitFrame(page: { width: number; height: number }, box: { maxWidth: number; maxHeight: number }): { width: number; height: number } {
  const width = Math.max(1, Math.round(page.width))
  const height = Math.max(1, Math.round(page.height))
  const scale = Math.min(1, box.maxWidth / width, box.maxHeight / height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** A page size a person asked for, kept within `BROWSER_LIVE_VIEW_LIMITS.view`; null when it is not two numbers. */
export function clampViewSize(size: unknown): { width: number; height: number } | null {
  if (!size || typeof size !== 'object') return null
  const { width, height } = size as { width?: unknown; height?: unknown }
  if (typeof width !== 'number' || typeof height !== 'number' || !Number.isFinite(width) || !Number.isFinite(height)) return null
  const view = BROWSER_LIVE_VIEW_LIMITS.view
  return {
    width: Math.min(view.maxWidth, Math.max(view.minWidth, Math.round(width))),
    height: Math.min(view.maxHeight, Math.max(view.minHeight, Math.round(height))),
  }
}

/**
 * The words the web app's Browser panel shows about who has a cloud browser (WEB-08), as `en.json` keys
 * (`cloud.browser.*`); `{{name}}` is the member's display name. `browserLiveViewStatus` picks them.
 */
export const BROWSER_LIVE_VIEW_TEXT = {
  /** Another member has the browser. */
  holder: 'cloud.browser.holder',
  /** The caller has the browser. */
  holderYou: 'cloud.browser.holderYou',
  /** Another member has it after the agent's sign-in request or security check: no picture for the others. */
  signingIn: 'cloud.browser.signingIn',
  /** The caller is a viewer: they watch, and every control is off. */
  viewOnly: 'cloud.browser.viewOnly',
  /** Under "view only": why. */
  viewOnlyHint: 'cloud.browser.viewOnlyHint',
  /** The agent's next browser call waits for the member who has the browser. */
  agentWaiting: 'cloud.browser.agentWaiting',
  /** The agent's next browser call waits for the caller, who has the browser. */
  agentWaitingForYou: 'cloud.browser.agentWaitingForYou',
  /** Someone paused the agent here (Pause): its next call waits for Step or Resume. */
  agentPaused: 'cloud.browser.agentPaused',
  /** The workspace's owner may take the browser from the member who has it (D11). */
  ownerTakeOver: 'cloud.browser.ownerTakeOver',
  /** Stands for `{{name}}` when the member's token has no display name. */
  anotherMember: 'cloud.browser.anotherMember',
  /** Shown once with the live view: every member who watches sees what the page shows. */
  everyoneSees: 'cloud.browser.everyoneSees',
} as const

export type BrowserLiveViewTextKey = (typeof BROWSER_LIVE_VIEW_TEXT)[keyof typeof BROWSER_LIVE_VIEW_TEXT]

/** What the panel needs of a browser's state (`BrowserInstanceInfo`) to say who has it. */
export interface BrowserLiveViewStatusInput {
  takeover?: { kind: 'user' | 'request' | 'challenge'; holder?: { sub: string; name: string } } | null
  pause?: { paused: boolean } | null
}

/**
 * One line of the panel: a key of `BROWSER_LIVE_VIEW_TEXT` and the member's name for `{{name}}`. When the
 * name is empty, `nameKey` is set: show its words as the name.
 */
export interface BrowserLiveViewLine {
  key: BrowserLiveViewTextKey
  values?: { name: string }
  nameKey?: typeof BROWSER_LIVE_VIEW_TEXT.anotherMember
}

/**
 * The lines the Browser panel shows above a cloud browser for the member looking at it, in order: who
 * has it (or "view only"), whether the agent waits, and the owner's take-it action. The runner's rules
 * decide (`packages/browser-host/src/takeover.ts`); these lines only say them.
 */
export function browserLiveViewStatus(info: BrowserLiveViewStatusInput, me: { sub: string; role: 'viewer' | 'editor' | 'owner' }): BrowserLiveViewLine[] {
  const lines: BrowserLiveViewLine[] = []
  const holder = info.takeover?.holder
  const mine = !!holder && holder.sub === me.sub
  const named = (key: BrowserLiveViewTextKey): BrowserLiveViewLine => {
    const name = holder?.name.trim() ?? ''
    return name ? { key, values: { name } } : { key, values: { name: '' }, nameKey: BROWSER_LIVE_VIEW_TEXT.anotherMember }
  }
  if (mine) lines.push({ key: BROWSER_LIVE_VIEW_TEXT.holderYou })
  else if (holder && (info.takeover!.kind === 'request' || info.takeover!.kind === 'challenge')) lines.push(named(BROWSER_LIVE_VIEW_TEXT.signingIn))
  else if (holder) lines.push(named(BROWSER_LIVE_VIEW_TEXT.holder))
  if (me.role === 'viewer') lines.push({ key: BROWSER_LIVE_VIEW_TEXT.viewOnly }, { key: BROWSER_LIVE_VIEW_TEXT.viewOnlyHint })
  if (mine) lines.push({ key: BROWSER_LIVE_VIEW_TEXT.agentWaitingForYou })
  else if (holder) lines.push(named(BROWSER_LIVE_VIEW_TEXT.agentWaiting))
  else if (info.pause?.paused) lines.push({ key: BROWSER_LIVE_VIEW_TEXT.agentPaused })
  if (holder && !mine && me.role === 'owner') lines.push(named(BROWSER_LIVE_VIEW_TEXT.ownerTakeOver))
  return lines
}
