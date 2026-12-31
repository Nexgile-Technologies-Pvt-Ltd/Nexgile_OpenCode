/**
 * The step rail of the Browser panel (BRW-05): what the agent did in one browser session, step by
 * step, with how each ended, a small picture of the page after it and the file it produced.
 *
 * Pure bookkeeping, no browser (renderer-safe). The main process keeps one `StepLog` per browser
 * session: the agent's runtime reports each `browser_tool` command as it starts and ends
 * (`BrowserStepAction`), the main process adds a note for what happens to the session between
 * calls (the user took over or gave it back, the page downloaded a file) and hangs a thumbnail
 * on a step when the picture arrives. Same list as the Coding Agent's `StepRail` / `StepLog`.
 *
 * Words for a step come from `captionForBrowserCommand`, which never carries a typed value (the
 * text of `fill`, `type`, `paste` or `set-clipboard`, or a script `evaluate` runs).
 */

export type BrowserStepStatus = 'running' | 'ok' | 'error' | 'note'

export type BrowserStepArtifactKind = 'screenshot' | 'trace' | 'recording' | 'pdf' | 'download'

/** A file a step produced, outside the project's folder (the app's own browser folder or Downloads). */
export interface BrowserStepArtifact {
  kind: BrowserStepArtifactKind
  path: string
}

export interface BrowserStepThumbnail {
  /** Base64 JPEG. */
  data: string
  width: number
  height: number
}

/**
 * One entry of the step rail: a browser command of the agent (`command` set), or a note for
 * something that happened to the session (the user took over, the page downloaded a file).
 */
export interface BrowserStep {
  /** Unique within the browser; a later copy with the same id replaces the step. */
  id: string
  /** 1-based, in order, counted from the browser's first step. */
  index: number
  /** The `browser_tool` command's name ("click"), for a step the agent took. */
  command?: string
  /** The words for it ("Click “Sign in”"), never a typed value. */
  label: string
  status: BrowserStepStatus
  /** Epoch milliseconds. */
  startedAt: number
  durationMs?: number
  /** The page after the step, without a user name or password. */
  url?: string
  /** One line about the outcome: the error of a failed command. */
  summary?: string
  /** A small JPEG of the page after the step. Kept only for the most recent steps. */
  thumbnail?: BrowserStepThumbnail
  artifact?: BrowserStepArtifact
}

/**
 * What the agent's runtime tells the browser about one command: it starts, or it ended. A finish
 * repeats the command and its start time, so a command that had no browser when it started
 * (`open`) is listed once it has one.
 */
export type BrowserStepAction =
  | { op: 'start'; command: string[] }
  | { op: 'finish'; id?: string; command: string[]; startedAt: number; ok: boolean; error?: string }

/** Steps kept per browser, oldest dropped first. */
export const BROWSER_STEPS_KEPT = 300

/** Steps that keep their thumbnail (the most recent ones); older steps keep their words. */
export const BROWSER_STEP_THUMBNAILS_KEPT = 60

/** Characters kept of a step's summary. */
export const BROWSER_STEP_SUMMARY_CHARS = 160

/** The size a step's thumbnail is fitted into. */
export const BROWSER_STEP_THUMBNAIL = { width: 240, height: 150 } as const

/** Characters of a target (an element's name, a URL, a key) a caption keeps. */
const CAPTION_PART_LIMIT = 60

export interface StepFinish {
  ok: boolean
  /** The step's words once it ended, where they say more than its caption. */
  label?: string
  summary?: string
  url?: string
  artifact?: BrowserStepArtifact
}

export interface StepNote {
  url?: string
  artifact?: BrowserStepArtifact
  /** One line more about it, clamped like a step's summary. */
  summary?: string
}

export class StepLog {
  private readonly steps: BrowserStep[] = []
  private next = 1

  constructor(
    private readonly key: string,
    private readonly onChange: (step: BrowserStep) => void = () => {},
    private readonly limits = { kept: BROWSER_STEPS_KEPT, thumbnails: BROWSER_STEP_THUMBNAILS_KEPT },
  ) {}

  /** Copies, oldest first. */
  list(): BrowserStep[] {
    return this.steps.map(step => ({ ...step }))
  }

  get size(): number {
    return this.steps.length
  }

  find(id: string): BrowserStep | undefined {
    return this.steps.find(step => step.id === id)
  }

  /** A command is about to run. */
  start(command: string | undefined, label: string, now = Date.now()): BrowserStep {
    return this.add({ ...(command ? { command } : {}), label, status: 'running', startedAt: now })
  }

  /** The command ended. A step no longer kept is left alone. */
  finish(id: string, outcome: StepFinish, now = Date.now()): BrowserStep | undefined {
    const kept = this.steps.find(entry => entry.id === id)
    if (!kept) return undefined
    kept.status = outcome.ok ? 'ok' : 'error'
    kept.durationMs = Math.max(0, now - kept.startedAt)
    if (outcome.label) kept.label = outcome.label
    const summary = clampStepSummary(outcome.summary)
    if (summary) kept.summary = summary
    if (outcome.url) kept.url = outcome.url
    if (outcome.artifact) kept.artifact = { ...outcome.artifact }
    this.onChange({ ...kept })
    return { ...kept }
  }

  /** Something happened to the session between commands. */
  note(label: string, extra: StepNote = {}, now = Date.now()): BrowserStep {
    const summary = clampStepSummary(extra.summary)
    return this.add({
      label,
      status: 'note',
      startedAt: now,
      ...(summary ? { summary } : {}),
      ...(extra.url ? { url: extra.url } : {}),
      ...(extra.artifact ? { artifact: { ...extra.artifact } } : {}),
    })
  }

  /** The picture of the page after a step arrived. Older steps lose theirs. */
  setThumbnail(id: string, thumbnail: BrowserStepThumbnail): void {
    const kept = this.steps.find(entry => entry.id === id)
    if (!kept) return
    kept.thumbnail = thumbnail
    this.trimThumbnails()
    this.onChange({ ...kept })
  }

  /** Attach a file to a step after it ended (a recording saved on its own). */
  setArtifact(id: string, artifact: BrowserStepArtifact): void {
    const kept = this.steps.find(entry => entry.id === id)
    if (!kept) return
    kept.artifact = { ...artifact }
    this.onChange({ ...kept })
  }

  /** Every file a step of this browser produced: the only files the panel may open. */
  artifactPaths(): string[] {
    return this.steps.flatMap(step => (step.artifact ? [step.artifact.path] : []))
  }

  private add(fields: Omit<BrowserStep, 'id' | 'index'>): BrowserStep {
    const index = this.next++
    const step: BrowserStep = { id: `${this.key}#${index}`, index, ...fields }
    this.steps.push(step)
    if (this.steps.length > this.limits.kept) this.steps.splice(0, this.steps.length - this.limits.kept)
    this.trimThumbnails()
    this.onChange({ ...step })
    return { ...step }
  }

  private trimThumbnails(): void {
    let withThumbnail = 0
    for (let i = this.steps.length - 1; i >= 0; i--) {
      const step = this.steps[i]!
      if (!step.thumbnail) continue
      withThumbnail++
      if (withThumbnail > this.limits.thumbnails) delete step.thumbnail
    }
  }
}

/** How many of a browser's first steps are no longer listed: steps are numbered from its first. */
export function droppedStepCount(steps: readonly BrowserStep[]): number {
  return steps.length > 0 ? Math.max(0, steps[0]!.index - 1) : 0
}

/** One line, clamped; undefined for nothing worth showing. */
export function clampStepSummary(text: string | undefined): string | undefined {
  const flat = text?.replace(/\s+/g, ' ').trim()
  if (!flat) return undefined
  return flat.length > BROWSER_STEP_SUMMARY_CHARS ? `${flat.slice(0, BROWSER_STEP_SUMMARY_CHARS - 1)}…` : flat
}

/**
 * What a failed command's error says, in one line: its first line without an `Error:` prefix. A
 * batch's error repeats what the earlier commands printed; the line after "Command N of M failed:"
 * is the one that matters.
 */
export function summarizeBrowserStepFailure(message: string | undefined): string | undefined {
  if (!message) return undefined
  const batch = /Command \d+ of \d+ failed:\s*([^\n]*)/.exec(message)
  const first = batch?.[1] ?? message.split(/\r?\n/).map(line => line.trim()).find(line => line !== '')
  return clampStepSummary(first?.replace(/^Error:\s*/i, ''))
}

/** "1.2 s", "45 s", "2 min 05 s". */
export function stepDurationLabel(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`
}

/** The host of a page's URL, for a step's meta line; the text itself, clamped, when it does not parse. */
export function stepHostLabel(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return parsed.host || parsed.protocol
  } catch {
    return url.length > 40 ? `${url.slice(0, 39)}…` : url
  }
}

/** A URL as a step shows it: never with a user name or password. */
export function displayStepUrl(raw: string | undefined): string | undefined {
  const text = raw?.trim()
  if (!text) return undefined
  try {
    const url = new URL(text)
    if (url.username || url.password) {
      url.username = ''
      url.password = ''
    }
    return url.toString()
  } catch {
    // A bare host the browser completes ("example.com"): only its credentials go
    return text.replace(/^([a-z][a-z0-9+.-]*:\/\/)?[^/@\s]*@/i, '$1')
  }
}

function clamp(text: string, limit = CAPTION_PART_LIMIT): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

const quoted = (text: string | undefined): string | undefined => (text ? `“${clamp(text)}”` : undefined)

/** A URL in a caption: host and path, no credentials, no query. */
function captionUrl(raw: string | undefined): string | undefined {
  const shown = displayStepUrl(raw)
  if (!shown) return undefined
  try {
    const url = new URL(shown)
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return clamp(`${url.host}${url.pathname === '/' ? '' : url.pathname}`)
    }
    return clamp(shown)
  } catch {
    return clamp(shown.split(/[?#]/)[0] ?? shown)
  }
}

/** A key name as `key` takes it ("Enter", "k", "ArrowDown"): anything else is not shown. */
const KEY_NAME = /^[A-Za-z0-9]{1,20}$/
const REF = /^@?e\d+$/

const isFlag = (part: string): boolean => part.startsWith('--')

/**
 * The words for one `browser_tool` command (its parts, the command first), as the step rail shows
 * them. `nameOf` names an element ref from the page's last snapshot ("Sign in"). Typed values are
 * never shown: `fill @e5 secret` reads "Fill in “Password”".
 */
export function captionForBrowserCommand(parts: readonly string[], nameOf?: (ref: string) => string | undefined): string {
  const cmd = parts[0]?.toLowerCase() ?? ''
  const args = parts.slice(1)
  const element = (ref: string | undefined, fallback: string): string => {
    if (!ref) return fallback
    const name = nameOf?.(ref.startsWith('@') ? ref : `@${ref}`)?.trim()
    return name ? (quoted(name) ?? fallback) : REF.test(ref) ? (ref.startsWith('@') ? ref : `@${ref}`) : fallback
  }

  switch (cmd) {
    case 'open':
      return 'Open the browser'
    case 'navigate': {
      const deviceAt = args.findIndex(part => part.toLowerCase() === '--device')
      const device = deviceAt >= 0 ? args[deviceAt + 1]?.toLowerCase() : undefined
      const url = captionUrl((deviceAt >= 0 ? [...args.slice(0, deviceAt), ...args.slice(deviceAt + 2)] : args).join(' '))
      const on = device === 'phone' || device === 'tablet' ? ` on a ${device}` : ''
      return url ? `Open ${url}${on}` : 'Open a page'
    }
    case 'snapshot':
      return 'Read the page'
    case 'find': {
      const words = args.filter(part => !isFlag(part)).join(' ')
      return words ? `Find ${quoted(words)}` : 'Find elements'
    }
    case 'click':
      return `Click ${element(args[0], 'an element')}`
    case 'click-at': {
      const [x, y] = args.map(Number)
      return Number.isFinite(x) && Number.isFinite(y) ? `Click at ${x}, ${y}` : 'Click on the page'
    }
    case 'drag': {
      const [x1, y1, x2, y2] = args.map(Number)
      return [x1, y1, x2, y2].every(Number.isFinite) ? `Drag from ${x1}, ${y1} to ${x2}, ${y2}` : 'Drag on the page'
    }
    case 'fill':
      return `Fill in ${element(args[0], 'a field')}`
    case 'type':
      return 'Type into the focused field'
    case 'select':
      return `Choose an option in ${element(args[0], 'a list')}`
    case 'upload': {
      const count = args.slice(1).filter(part => !isFlag(part)).length
      return count === 1 ? 'Upload a file' : count > 1 ? `Upload ${count} files` : 'Upload files'
    }
    case 'set-clipboard':
      return 'Write to the clipboard'
    case 'get-clipboard':
      return 'Read the clipboard'
    case 'paste':
      return 'Paste into the focused field'
    case 'screenshot':
      return args.includes('--annotated') || args.includes('--annotate') ? 'Take an annotated screenshot' : 'Take a screenshot'
    case 'screenshot-region': {
      const refAt = args.indexOf('--ref')
      if (refAt >= 0) return `Take a screenshot of ${element(args[refAt + 1], 'an element')}`
      if (args.includes('--selector')) return 'Take a screenshot of an element'
      return 'Take a screenshot of a region'
    }
    case 'console':
      return 'Read the console'
    case 'window-resize': {
      const [width, height] = args.map(Number)
      return Number.isFinite(width) && Number.isFinite(height) ? `Resize to ${width} × ${height}` : 'Resize the browser'
    }
    case 'network':
      return 'List the network requests'
    case 'wait': {
      const kind = args[0]?.toLowerCase()
      const value = args.slice(1).filter(part => !isFlag(part) && !/^\d+$/.test(part)).join(' ')
      if (kind === 'text') return value ? `Wait for ${quoted(value)}` : 'Wait for text'
      if (kind === 'selector') return 'Wait for an element'
      if (kind === 'url') return value ? `Wait for ${captionUrl(value) ?? 'the address'}` : 'Wait for the address'
      if (kind === 'network-idle') return 'Wait until the network is quiet'
      return 'Wait'
    }
    case 'key': {
      const key = args[0]
      if (!key || !KEY_NAME.test(key)) return 'Press a key'
      const modifiers = args.slice(1).filter(part => /^(shift|control|alt|meta)$/i.test(part)).map(part => part[0]!.toUpperCase() + part.slice(1).toLowerCase())
      return `Press ${[...modifiers, key].join('+')}`
    }
    case 'downloads':
      return args[0]?.toLowerCase() === 'wait' ? 'Wait for a download' : 'List the downloads'
    case 'scroll': {
      const direction = args[0]?.toLowerCase()
      return direction && /^(up|down|left|right)$/.test(direction) ? `Scroll ${direction}` : 'Scroll'
    }
    case 'back':
      return 'Go back'
    case 'forward':
      return 'Go forward'
    case 'evaluate':
      return 'Run JavaScript in the page'
    case 'focus':
      return 'Show the browser window'
    case 'windows':
      return 'List the browser windows'
    case 'release':
      return 'Hand the browser back'
    case 'close':
      return 'Close the browser window'
    case 'hide':
      return 'Hide the browser window'
    case 'device': {
      const device = args[0]?.toLowerCase()
      return device === 'phone' || device === 'tablet' || device === 'desktop' ? `Switch to a ${device}` : 'Switch the device'
    }
    case 'emulate-media': {
      const schemeAt = args.findIndex(part => part.toLowerCase() === '--color-scheme')
      const scheme = schemeAt >= 0 ? args[schemeAt + 1]?.toLowerCase() : undefined
      if (args[0]?.toLowerCase() === 'reset') return 'Stop emulating media'
      return scheme === 'dark' ? 'Emulate dark mode' : scheme === 'light' ? 'Emulate light mode' : 'Emulate media features'
    }
    case 'network-state':
      return args[0]?.toLowerCase() === 'offline' ? 'Go offline' : 'Go back online'
    case 'start-video':
      return args[0]?.toLowerCase() === 'webm' ? 'Start a video recording' : 'Start a GIF recording'
    case 'video-chapter': {
      const words: string[] = []
      for (const part of args) {
        if (isFlag(part)) break
        words.push(part)
      }
      const title = words.join(' ')
      return title ? `Chapter ${quoted(title)}` : 'Add a chapter'
    }
    case 'stop-video':
      return 'Save the recording'
    case 'start-tracing':
      return 'Start tracing'
    case 'stop-tracing':
      return 'Save the trace'
    case 'hover':
      return `Hover over ${element(args[0], 'an element')}`
    case 'mouse-move': {
      const [x, y] = args.map(Number)
      return Number.isFinite(x) && Number.isFinite(y) ? `Move the mouse to ${x}, ${y}` : 'Move the mouse'
    }
    case 'mouse-click': {
      const [x, y] = args.map(Number)
      return Number.isFinite(x) && Number.isFinite(y) ? `Click at ${x}, ${y}` : 'Click on the page'
    }
    case 'mouse-down':
      return 'Press the mouse button'
    case 'mouse-up':
      return 'Release the mouse button'
    case 'mouse-wheel':
      return 'Turn the mouse wheel'
    case 'drop':
      return `Drop onto ${element(args[0], 'an element')}`
    case 'fill-form':
      return 'Fill in a form'
    case 'tabs':
      return 'List the browser pages'
    case 'network-request':
      return 'Read a network request'
    case 'route':
      return args[0] && !isFlag(args[0]) ? `Mock ${quoted(args[0])}` : 'Mock requests'
    case 'route-list':
      return 'List the mocks'
    case 'unroute':
      return 'Remove mocks'
    case 'check-accessibility':
      return 'Check accessibility'
    case 'check-edits':
      return 'Check the changes by hand'
    case 'verify-element':
    case 'verify-text':
    case 'verify-list':
    case 'verify-value':
      return 'Verify the page'
    case 'generate-locator':
      return `Make a locator for ${element(args[0], 'an element')}`
    default:
      return cmd && /^[a-z][a-z-]{0,30}$/.test(cmd) ? `Run “${cmd}”` : 'Run a browser command'
  }
}

/** The commands after which the page looks no different, so no thumbnail is taken. */
export const NO_THUMBNAIL_COMMANDS: ReadonlySet<string> = new Set([
  'snapshot',
  'find',
  'console',
  'network',
  'get-clipboard',
  'set-clipboard',
  'downloads',
  'windows',
  'release',
  'close',
  'hide',
  'focus',
  'start-video',
  'video-chapter',
  'stop-video',
  'start-tracing',
  'stop-tracing',
  'tabs',
  'network-request',
  'route',
  'route-list',
  'unroute',
  'check-accessibility',
  'verify-element',
  'verify-text',
  'verify-list',
  'verify-value',
  'generate-locator',
])

/** Commands that are no step at all: help text. */
export function isBrowserStepCommand(parts: readonly string[]): boolean {
  const cmd = parts[0]?.toLowerCase()
  return !!cmd && cmd !== '--help' && cmd !== '-h' && cmd !== 'help'
}
