/**
 * Traces of the runner's browsers (RUN-18 step 5, BRW-08 on desktop): `start-tracing` keeps each step
 * from then on with a picture of the page, and the requests and console messages; `stop-tracing`
 * writes the desktop's bundle, a folder under the browser's step files (`<config>/browser/artifacts/
 * <owner>/traces/trace-<time>/`):
 *
 * - `trace.har`: HAR 1.2 of the requests while tracing (RUN-06's network log),
 * - `steps.json`: each step with its outcome and its picture,
 * - `console.json`, `screenshots/` and `index.html`, the viewer that replays the steps.
 *
 * The trace keeps its own copy of the requests and console messages, so a page of another site
 * (which starts the browser's own lists again) does not take them out of it. Every text file is
 * redacted of values typed by name before it is written.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserStep } from '@nexgile/shared/protocol'
import type { BrowserConsoleEntry } from '@nexgile/server-core/handlers'
import { harEntry, harLog, traceViewerHtml, type BrowserTraceStep } from '@nexgile/server-core/browser/trace-bundle'
import type { BrowserHostLog } from './log'

/** A trace's pictures fit this box (the desktop's). */
export const TRACE_SHOT_MAX = { width: 1280, height: 900 } as const
/** A trace keeps at most this many steps, requests and console messages (the last ones). */
export const TRACE_KEPT = { steps: 1_000, requests: 5_000, console: 5_000 } as const

interface TracedRequest {
  method: string
  url: string
  status: number
  ok: boolean
  resourceType: string
  timestamp: number
  startedAt: number
}

/** A trace under way, kept on its browser. */
export interface BrowserTraceLog {
  startedAt: number
  dir: string
  steps: Map<string, BrowserTraceStep>
  requests: TracedRequest[]
  console: BrowserConsoleEntry[]
  /** The pictures being taken, by step. */
  pending: Map<string, Promise<void>>
}

/** What a trace needs of the browser host. */
export interface TracingHost<I extends { id: string; trace: BrowserTraceLog | null }> {
  now(): number
  dir(instance: I): string
  /** A JPEG of the page now that fits `box`; null without an open page. */
  picture(instance: I, box: { maxWidth: number; maxHeight: number }): Promise<Buffer | null>
  /** The page's title (or address), for the viewer's heading. */
  title(instance: I): string
  redact(text: string): string
  version(): string
  log: BrowserHostLog
}

export interface SavedTrace {
  viewer: string
  har: string
  dir: string
  steps: number
  requests: number
  console: number
}

const keepLast = <T>(list: T[], max: number): void => {
  if (list.length > max) list.splice(0, list.length - max)
}

/** A request finished on a traced browser. */
export function traceRequest(trace: BrowserTraceLog | null, entry: { method: string; url: string; status: number; ok: boolean; resourceType: string; timestamp: number }, startedAt: number): void {
  if (!trace) return
  trace.requests.push({ method: entry.method, url: entry.url, status: entry.status, ok: entry.ok, resourceType: entry.resourceType, timestamp: entry.timestamp, startedAt })
  keepLast(trace.requests, TRACE_KEPT.requests)
}

/** A console message on a traced browser. */
export function traceConsole(trace: BrowserTraceLog | null, entry: BrowserConsoleEntry): void {
  if (!trace) return
  trace.console.push({ ...entry })
  keepLast(trace.console, TRACE_KEPT.console)
}

export class BrowserTracing<I extends { id: string; trace: BrowserTraceLog | null }> {
  constructor(private readonly host: TracingHost<I>) {}

  start(instance: I): void {
    if (instance.trace) throw new Error('Tracing is already on in this browser session. Call stop-tracing first.')
    const startedAt = this.host.now()
    const dir = join(this.host.dir(instance), `trace-${new Date(startedAt).toISOString().replace(/[:.]/g, '-')}`)
    mkdirSync(join(dir, 'screenshots'), { recursive: true })
    instance.trace = { startedAt, dir, steps: new Map(), requests: [], console: [], pending: new Map() }
    this.host.log.info(`[browser-host] tracing started id=${instance.id}`)
  }

  /**
   * A step of a traced browser started, ended or changed (the step log's own notice). A step that
   * ended is kept with a picture of the page; a note without one.
   */
  stepChanged(instance: I, step: BrowserStep): void {
    const trace = instance.trace
    // A step that ended before tracing started is not the trace's (a later thumbnail changes it too)
    if (!trace || step.status === 'running' || step.startedAt + (step.durationMs ?? 0) < trace.startedAt) return
    const known = trace.steps.get(step.id)
    const entry: BrowserTraceStep = {
      index: step.index,
      label: step.label,
      status: step.status,
      startedAt: step.startedAt,
      ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
      ...(step.url ? { url: step.url } : {}),
      ...(step.summary ? { summary: step.summary } : {}),
      ...(known?.screenshot ? { screenshot: known.screenshot } : {}),
    }
    trace.steps.set(step.id, entry)
    if (!known && trace.steps.size > TRACE_KEPT.steps) trace.steps.delete(trace.steps.keys().next().value!)
    if (known || step.status === 'note') return
    const work = (async () => {
      try {
        const picture = await this.host.picture(instance, { maxWidth: TRACE_SHOT_MAX.width, maxHeight: TRACE_SHOT_MAX.height })
        if (!picture || instance.trace !== trace) return
        const name = `${String(step.index).padStart(4, '0')}.jpg`
        writeFileSync(join(trace.dir, 'screenshots', name), picture)
        const kept = trace.steps.get(step.id)
        if (kept) kept.screenshot = `screenshots/${name}`
      } catch (error) {
        // The step stays without a picture
        this.host.log.info(`[browser-host] no trace picture for step ${step.index}: ${error instanceof Error ? error.message : String(error)}`)
      }
    })()
    trace.pending.set(step.id, work)
    void work.finally(() => { if (trace.pending.get(step.id) === work) trace.pending.delete(step.id) })
  }

  /**
   * Waits for the picture of a step that just ended (the page picture's own time limit bounds it), so
   * the next command's page change does not come before it: the agent waits for its step to end.
   */
  async pictureTaken(instance: I, stepId: string): Promise<void> {
    await instance.trace?.pending.get(stepId)
  }

  /** Stops tracing and writes the bundle; null when tracing is off. */
  async stop(instance: I): Promise<SavedTrace | null> {
    const trace = instance.trace
    if (!trace) return null
    await Promise.all(Array.from(trace.pending.values()))
    instance.trace = null
    const endedAt = this.host.now()
    const steps = [...trace.steps.values()].sort((a, b) => a.startedAt - b.startedAt || a.index - b.index)
    const entries = trace.requests.map(request => harEntry(request, request.startedAt))
    const requests = trace.requests.map((request, i) => ({ method: request.method, url: request.url, status: request.status, time: entries[i]!.time, ok: request.ok }))
    const redact = (text: string) => this.host.redact(text)
    writeFileSync(join(trace.dir, 'trace.har'), redact(JSON.stringify(harLog(entries, this.host.version()), null, 2)))
    writeFileSync(join(trace.dir, 'steps.json'), redact(JSON.stringify({ startedAt: trace.startedAt, endedAt, steps }, null, 2)))
    writeFileSync(join(trace.dir, 'console.json'), redact(JSON.stringify(trace.console, null, 2)))
    const viewer = join(trace.dir, 'index.html')
    writeFileSync(viewer, redact(traceViewerHtml({
      title: this.host.title(instance),
      startedAt: trace.startedAt,
      endedAt,
      steps,
      requests,
      console: trace.console,
    })))
    this.host.log.info(`[browser-host] tracing stopped id=${instance.id} steps=${steps.length} requests=${requests.length} console=${trace.console.length}`)
    return { viewer, har: join(trace.dir, 'trace.har'), dir: trace.dir, steps: steps.length, requests: requests.length, console: trace.console.length }
  }
}
