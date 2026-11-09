/**
 * Records a workflow in one built-in browser tab (issue #76): injects the capture script into
 * every page the tab shows while recording, collects the steps it reports and the page changes,
 * and hands back the step list when the user stops.
 */

import { randomBytes } from 'crypto'
import type { RecordedStep, RecordedTarget, WorkflowRecordingStatus } from '../../shared/browser-workflow-types'
import { buildCaptureScript, STOP_CAPTURE_SCRIPT, WORKFLOW_RECORDER_WORLD_ID, WORKFLOW_SIGNAL_PREFIX } from './capture-script'
import { mergeStep } from '../../shared/browser-workflow-steps'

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
  contents: RecordableContents
  signal: string
  steps: RecordedStep[]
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

/** The console message text, from either form of Electron's console-message event. */
function consoleText(args: any[]): string {
  if (typeof args[2] === 'string') return args[2] // (event, level, message, ...)
  const details = args[0]
  return typeof details?.message === 'string' ? details.message : ''
}

export class WorkflowRecorder {
  private recording: Recording | null = null

  constructor(private readonly now: () => number = Date.now) {}

  get isRecording(): boolean {
    return this.recording !== null
  }

  status(): WorkflowRecordingStatus {
    return {
      recording: this.recording !== null,
      instanceId: this.recording?.instanceId ?? null,
      steps: this.recording ? [...this.recording.steps] : [],
    }
  }

  /** Starts recording the tab; a recording in another tab stops first. */
  start(instanceId: string, contents: RecordableContents): WorkflowRecordingStatus {
    if (this.recording) this.stop()
    const signal = `${WORKFLOW_SIGNAL_PREFIX}${randomBytes(12).toString('hex')}:`
    const recording: Recording = { instanceId, contents, signal, steps: [], listeners: [] }
    this.recording = recording

    const add = (step: RecordedStep) => {
      if (this.recording !== recording) return
      recording.steps = mergeStep(recording.steps, step)
    }
    const inject = () => {
      if (contents.isDestroyed()) return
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
        const step = parseReportedStep(JSON.parse(message.slice(signal.length)), this.now())
        if (step) add(step)
      } catch {
        // not a step
      }
    })
    listen('did-navigate', (_event: unknown, url: string) => add({ type: 'navigate', url: String(url), at: this.now() }))
    listen('dom-ready', inject)
    listen('destroyed', () => { if (this.recording === recording) this.stop() })

    // Start from the page the tab is on
    const url = contents.isDestroyed() ? '' : contents.getURL()
    if (/^https?:|^file:/i.test(url)) recording.steps = [{ type: 'navigate', url, at: 0 }]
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
