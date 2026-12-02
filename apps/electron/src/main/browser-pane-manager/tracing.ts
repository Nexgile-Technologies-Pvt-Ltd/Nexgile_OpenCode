/**
 * Tracing a browser (BRW-08): OpenCode's equivalent of the Coding Agent's Playwright trace.
 *
 * Electron has no Playwright tracer, so a trace here is a bundle folder: `trace.har` (HAR 1.2 of
 * the page's requests while tracing), `steps.json` (each step with its outcome and a screenshot),
 * `console.json`, `screenshots/` and `index.html`, a self-contained viewer that replays the steps
 * with their pictures, requests and console. "Replay the trace" in the step rail opens it.
 *
 * The HAR entries and the viewer are `@nexgile/server-core/browser/trace-bundle`'s, shared with the
 * cloud runner's traces (RUN-18).
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import type { BrowserStep } from '@nexgile/shared/protocol'
import { harEntry, harLog, traceViewerHtml, type BrowserTraceStep } from '@nexgile/server-core/browser/trace-bundle'
import { stepArtifactDir } from './steps'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

const TRACE_SHOT_MAX = { width: 1280, height: 900 }

export interface BrowserTrace {
  startedAt: number
  dir: string
  steps: BrowserTraceStep[]
  pending: Set<Promise<void>>
}

export function startTracing(this: BrowserPaneManager, instance: BrowserInstance): void {
  if (instance.trace) throw new Error('Tracing is already on in this browser session. Call stop-tracing first.')
  const startedAt = Date.now()
  const dir = join(stepArtifactDir(instance, 'trace'), `trace-${new Date(startedAt).toISOString().replace(/[:.]/g, '-')}`)
  mkdirSync(join(dir, 'screenshots'), { recursive: true })
  instance.trace = { startedAt, dir, steps: [], pending: new Set() }
}

/** A step ended (or a note was added) while tracing: keep it with a picture of the page. */
export function traceStep(this: BrowserPaneManager, instance: BrowserInstance, step: BrowserStep): void {
  const trace = instance.trace
  if (!trace) return
  const entry: BrowserTraceStep = {
    index: step.index,
    label: step.label,
    status: step.status,
    startedAt: step.startedAt,
    ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
    ...(step.url ? { url: step.url } : {}),
    ...(step.summary ? { summary: step.summary } : {}),
  }
  trace.steps.push(entry)
  if (step.status === 'note' || instance.onInternalPage) return
  const work = (async () => {
    try {
      const wc = instance.pageView.webContents
      if (wc.isDestroyed()) return
      const image = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })
      if (image.isEmpty()) return
      const size = image.getSize()
      const scale = Math.min(1, TRACE_SHOT_MAX.width / size.width, TRACE_SHOT_MAX.height / size.height)
      const fitted = scale < 1 ? image.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale), quality: 'good' }) : image
      const name = `${String(step.index).padStart(4, '0')}.jpg`
      writeFileSync(join(trace.dir, 'screenshots', name), fitted.toJPEG(75))
      entry.screenshot = `screenshots/${name}`
    } catch {
      // The step stays without a picture
    }
  })()
  trace.pending.add(work)
  void work.finally(() => trace.pending.delete(work))
}

function harOf(this: BrowserPaneManager, instance: BrowserInstance, since: number): unknown {
  const entries = instance.networkLogs
    .filter(entry => entry.timestamp >= since)
    .map(entry => harEntry(entry, this.networkEntryStartedAt.get(entry) ?? entry.timestamp))
  return harLog(entries, safeVersion())
}

function safeVersion(): string {
  try { return app.getVersion() } catch { return '0' }
}

/** Stop tracing and write the bundle; answers the viewer's path and what it holds. */
export async function stopTracing(this: BrowserPaneManager, instance: BrowserInstance): Promise<{ viewer: string; har: string; dir: string; steps: number; requests: number; console: number } | null> {
  const trace = instance.trace
  if (!trace) return null
  instance.trace = null
  await Promise.all(Array.from(trace.pending))
  const endedAt = Date.now()
  const har = harOf.call(this, instance, trace.startedAt) as { log: { entries: Array<{ request: { method: string; url: string }; response: { status: number }; time: number }> } }
  const consoleEntries = instance.consoleLogs.filter(entry => entry.timestamp >= trace.startedAt)
  const requests = har.log.entries.map((entry, i) => {
    const source = instance.networkLogs.filter(e => e.timestamp >= trace.startedAt)[i]
    return { method: entry.request.method, url: entry.request.url, status: entry.response.status, time: entry.time, ok: source?.ok ?? true }
  })
  writeFileSync(join(trace.dir, 'trace.har'), JSON.stringify(har, null, 2))
  writeFileSync(join(trace.dir, 'steps.json'), JSON.stringify({ startedAt: trace.startedAt, endedAt, steps: trace.steps }, null, 2))
  writeFileSync(join(trace.dir, 'console.json'), JSON.stringify(consoleEntries, null, 2))
  const viewer = join(trace.dir, 'index.html')
  writeFileSync(viewer, traceViewerHtml({
    title: instance.title && instance.title !== 'New Tab' ? instance.title : instance.currentUrl,
    startedAt: trace.startedAt,
    endedAt,
    steps: trace.steps,
    requests,
    console: consoleEntries,
  }))
  return { viewer, har: join(trace.dir, 'trace.har'), dir: trace.dir, steps: trace.steps.length, requests: requests.length, console: consoleEntries.length }
}
