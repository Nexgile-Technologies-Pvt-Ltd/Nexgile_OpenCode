/**
 * Records a workflow in one built-in browser tab (issue #76): injects the capture script into
 * every page the tab shows while recording, collects the steps it reports and the page changes,
 * and hands back the step list when the user stops.
 *
 * Host-neutral (RUN-18): the desktop gives it a tab's WebContents, the cloud runner a Playwright page
 * through `RecordableContents` (`@nexgile/browser-host`'s `workflow-contents.ts`).
 */

import { randomBytes } from 'crypto'
import { PAGE_DIALOG_ANSWERED_EVENT, RECORDED_DIALOG_KINDS, type RecordedStep, type RecordedTarget, type RecordingMode, type WorkflowRecordingStatus } from '@nexgile/shared/browser-workflow/types'
import { buildCaptureScript, STOP_CAPTURE_SCRIPT, WORKFLOW_RECORDER_WORLD_ID, WORKFLOW_SIGNAL_PREFIX } from './capture-script'
import { navigateStep } from '@nexgile/shared/browser-workflow/addresses'
import { mergeStep } from '@nexgile/shared/browser-workflow/steps'

/** The desktop's new-tab page (`browser-empty-state.html`): one of the app's own pages, never part of a workflow. */
export const BROWSER_EMPTY_STATE_PAGE = 'browser-empty-state.html'

type Listener = (...args: any[]) => void

/** The parts of a tab's WebContents the recorder uses */
export interface RecordableContents {
  getURL(): string
  isDestroyed(): boolean
  executeJavaScriptInIsolatedWorld(worldId: number, scripts: Array<{ code: string }>): Promise<unknown>
  on(event: string, listener: Listener): unknown
  removeListener(event: string, listener: Listener): unknown
}

interface Recording {
  instanceId: string
  mode: RecordingMode
  contents: RecordableContents
  signal: string
  steps: RecordedStep[]
  /** The names of the password and code fields filled in so far: a form sent with GET puts them in the next address */
  secretFields: Set<string>
  listeners: Array<[string, Listener]>
}

const MAX_TEXT = 2_000

function text(value: unknown, max = MAX_TEXT): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

function readTarget(value: any): RecordedTarget | null {
  if (!value || typeof value !== 'object') return null
  const role = text(value.role, 40)
  if (!role) return null
  const selector = text(value.selector, 300)
  return { role, name: text(value.name, 120), ...(selector ? { selector } : {}) }
}

/** A step as the page reported it, checked and stamped; null if it is not a step. */
export function parseReportedStep(raw: unknown, at: number): RecordedStep | null {
  if (!raw || typeof raw !== 'object') return null
  const step = raw as any
  switch (step.type) {
    case 'click': {
      const target = readTarget(step.target)
      return target ? { type: 'click', target, at } : null
    }
    case 'fill': {
      const target = readTarget(step.target)
      if (!target) return null
      return step.secret === true ? { type: 'fill', target, value: '', secret: true, at } : { type: 'fill', target, value: text(step.value), at }
    }
    case 'select': {
      const target = readTarget(step.target)
      return target ? { type: 'select', target, value: text(step.value, 300), at } : null
    }
    case 'check': {
      const target = readTarget(step.target)
      return target ? { type: 'check', target, checked: step.checked === true, at } : null
    }
    case 'key': {
      const key = text(step.key, 20)
      if (!key) return null
      const target = readTarget(step.target)
      return target ? { type: 'key', key, target, at } : { type: 'key', key, at }
    }
    default:
      return null
  }
}

/**
 * The answer to a question of the page as the tab reported it (#1257), checked and stamped; null if
 * it is not one. Only a prompt that was answered with OK has a text.
 */
export function parseDialogAnswer(raw: unknown, at: number): RecordedStep | null {
  if (!raw || typeof raw !== 'object') return null
  const answer = raw as any
  const kind = RECORDED_DIALOG_KINDS.find(k => k === answer.kind)
  if (!kind || typeof answer.accept !== 'boolean') return null
  return kind === 'prompt' && answer.accept
    ? { type: 'dialog', kind, accept: true, value: text(answer.text), at }
    : { type: 'dialog', kind, accept: answer.accept, at }
}

/** The console message text, from either form of Electron's console-message event. */
function consoleText(args: any[]): string {
  if (typeof args[2] === 'string') return args[2] // (event, level, message, ...)
  const details = args[0]
  return typeof details?.message === 'string' ? details.message : ''
}

/**
 * The app's own pages a tab can show, like the new-tab page (`browser-empty-state.html`, loaded
 * from the app's files or the dev server). They are not part of anyone's workflow.
 */
export function isAppPageUrl(url: string): boolean {
  let path = url
  try {
    path = decodeURIComponent(new URL(url).pathname)
  } catch {
    // not a URL: match the text
  }
  return path.endsWith(`/${BROWSER_EMPTY_STATE_PAGE}`) || path.endsWith(`\\${BROWSER_EMPTY_STATE_PAGE}`) || path === BROWSER_EMPTY_STATE_PAGE
}

/** Pages a recording covers: web and local file pages, but not the app's own pages (QA 2026-11-10 item 18). */
export function isRecordablePageUrl(url: string, isAppPage: (url: string) => boolean = isAppPageUrl): boolean {
  return /^(https?|file):/i.test(url) && !isAppPage(url)
}

export class WorkflowRecorder {
  private recording: Recording | null = null

  /**
   * @param isAppPage also counts as the app's own pages (the handler adds the app's renderer
   *   folder, wherever it is installed)
   */
  constructor(
    private readonly now: () => number = Date.now,
    private readonly isAppPage: (url: string) => boolean = isAppPageUrl,
  ) {}

  private recordable(url: string): boolean {
    return isRecordablePageUrl(url, (u) => isAppPageUrl(u) || this.isAppPage(u))
  }

  get isRecording(): boolean {
    return this.recording !== null
  }

  status(): WorkflowRecordingStatus {
    return {
      recording: this.recording !== null,
      instanceId: this.recording?.instanceId ?? null,
      ...(this.recording ? { mode: this.recording.mode } : {}),
      steps: this.recording ? [...this.recording.steps] : [],
    }
  }

  /** Starts recording the tab; a recording in another tab stops first. */
  start(instanceId: string, contents: RecordableContents, mode: RecordingMode = 'workflow'): WorkflowRecordingStatus {
    if (this.recording) this.stop()
    const signal = `${WORKFLOW_SIGNAL_PREFIX}${randomBytes(12).toString('hex')}:`
    const recording: Recording = { instanceId, mode, contents, signal, steps: [], secretFields: new Set(), listeners: [] }
    this.recording = recording

    const add = (step: RecordedStep) => {
      if (this.recording !== recording) return
      recording.steps = mergeStep(recording.steps, step, { keepCausedNavigation: recording.mode === 'test' })
    }
    const currentUrl = () => (contents.isDestroyed() ? '' : contents.getURL())
    const inject = () => {
      if (contents.isDestroyed() || !this.recordable(currentUrl())) return
      void contents.executeJavaScriptInIsolatedWorld(WORKFLOW_RECORDER_WORLD_ID, [{ code: buildCaptureScript(signal) }]).catch(() => {})
    }
    const listen = (event: string, listener: Listener) => {
      contents.on(event, listener)
      recording.listeners.push([event, listener])
    }

    listen('console-message', (...args: any[]) => {
      const message = consoleText(args)
      if (!message.startsWith(signal)) return
      try {
        const reported = JSON.parse(message.slice(signal.length))
        const step = parseReportedStep(reported, this.now())
        if (step?.type === 'fill' && step.secret) {
          const field = text(reported.field, 200)
          if (field) recording.secretFields.add(field)
        }
        // A step reported from a page left behind for one of the app's own is not the user's
        if (step && this.recordable(currentUrl())) add(step)
      } catch {
        // not a step
      }
    })
    listen('did-navigate', (_event: unknown, url: string) => {
      if (this.recordable(String(url))) add(navigateStep(String(url), this.now(), recording.secretFields))
    })
    // The answer to a question of the page is given outside the page (the panel's card, the agent's
    // tool), so the page's script cannot report it: the tab does.
    listen(PAGE_DIALOG_ANSWERED_EVENT, (_event: unknown, answer: unknown) => {
      const step = parseDialogAnswer(answer, this.now())
      if (step && this.recordable(currentUrl())) add(step)
    })
    listen('dom-ready', inject)
    listen('destroyed', () => { if (this.recording === recording) this.stop() })

    // Start from the page the tab is on
    const url = currentUrl()
    if (this.recordable(url)) recording.steps = [navigateStep(url, 0)]
    inject()
    return this.status()
  }

  /** Stops recording and returns the steps. */
  stop(): RecordedStep[] {
    const recording = this.recording
    if (!recording) return []
    this.recording = null
    for (const [event, listener] of recording.listeners) recording.contents.removeListener(event, listener)
    if (!recording.contents.isDestroyed()) {
      void recording.contents.executeJavaScriptInIsolatedWorld(WORKFLOW_RECORDER_WORLD_ID, [{ code: STOP_CAPTURE_SCRIPT }]).catch(() => {})
    }
    return recording.steps
  }
}
