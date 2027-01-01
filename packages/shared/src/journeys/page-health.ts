/**
 * A rerun journey's page health (BRW-09): the console errors, uncaught page errors and failed
 * requests its page had while it ran, read from the trace Playwright Test records of every test
 * (`trace: 'on'`).
 *
 * Only the zip's `*.trace` and `*.network` entries are inflated; screenshots and sources never are.
 * In a trace:
 * - `{"type":"console","messageType":"error","text":…}` is a console error, unless it is Chrome's
 *   "Failed to load resource" line for a failed request, which is that request;
 * - `{"type":"event","method":"pageError",…}` is an uncaught page error;
 * - `{"type":"resource-snapshot","snapshot":{…}}` is a request of a page (`pageref`): failed with a
 *   status of 400 or more, or with no response and a network error. A request the page cancelled
 *   (`net::ERR_ABORTED`) is not a failure, and one the test made itself (no page) is not counted.
 * Checked on traces of @playwright/test 1.63 (trace version 9). A trace of a version outside
 * `TRACE_VERSIONS` is not read: never a wrong count.
 */

import { unzipSync } from 'fflate'
import { readProjectBytes } from '../agent/core/project-files.ts'

export const TRACE_VERSIONS = { oldest: 6, newest: 10 } as const

export interface JourneyFailedRequest {
  method: string
  url: string
  /** HTTP status, or the network error */
  failure: string
}

export interface JourneyPageHealth {
  consoleErrors: string[]
  pageErrors: string[]
  failedRequests: JourneyFailedRequest[]
}

export type TracePageHealth = { ok: true; health: JourneyPageHealth } | { ok: false; reason: string }

const FAILED_RESOURCE = /^Failed to load resource:/
const ABORTED = 'net::ERR_ABORTED'
const KEPT = 300

function clip(text: string, max = KEPT): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** Page health from the lines of a trace's `.trace` and `.network` entries. */
export function pageHealthFromTraceLines(lines: Iterable<string>): TracePageHealth {
  const health: JourneyPageHealth = { consoleErrors: [], pageErrors: [], failedRequests: [] }
  let version: number | undefined
  for (const line of lines) {
    if (!line.trim()) continue
    let entry: Record<string, unknown>
    try {
      entry = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    switch (entry.type) {
      case 'context-options':
        if (typeof entry.version === 'number') version = entry.version
        break
      case 'console': {
        if (entry.messageType !== 'error' || typeof entry.text !== 'string') break
        if (FAILED_RESOURCE.test(entry.text)) break
        health.consoleErrors.push(clip(entry.text))
        break
      }
      case 'event': {
        if (entry.method !== 'pageError') break
        const params = entry.params as { error?: { error?: { message?: string; name?: string }; value?: string } } | undefined
        const error = params?.error?.error
        const text = error?.message ? `${error.name ? `${error.name}: ` : ''}${error.message}` : String(params?.error?.value ?? 'Uncaught error')
        health.pageErrors.push(clip(text))
        break
      }
      case 'resource-snapshot': {
        const snapshot = entry.snapshot as {
          pageref?: string
          request?: { method?: string; url?: string }
          response?: { status?: number; _failureText?: string }
        } | undefined
        if (!snapshot?.pageref || !snapshot.request?.url) break
        const status = snapshot.response?.status ?? -1
        const failureText = snapshot.response?._failureText
        let failure: string | undefined
        if (status >= 400) failure = String(status)
        else if (failureText && failureText !== ABORTED) failure = failureText
        if (failure) health.failedRequests.push({ method: snapshot.request.method ?? 'GET', url: clip(snapshot.request.url, 2048), failure })
        break
      }
    }
  }
  if (version === undefined || version < TRACE_VERSIONS.oldest || version > TRACE_VERSIONS.newest) {
    return { ok: false, reason: version === undefined ? 'trace format not recognised' : `trace version ${version} is not read` }
  }
  return { ok: true, health }
}

/** Page health of the trace zip at `path`. */
export function readTracePageHealth(path: string): TracePageHealth {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(readProjectBytes(path), { filter: file => /\.(trace|network)$/.test(file.name) })
  } catch {
    return { ok: false, reason: 'the trace could not be read' }
  }
  const decoder = new TextDecoder()
  // `.trace` entries first: their first line names the version
  const names = Object.keys(files).sort((a, b) => Number(b.endsWith('.trace')) - Number(a.endsWith('.trace')))
  const lines = names.flatMap(name => decoder.decode(files[name]).split('\n'))
  return pageHealthFromTraceLines(lines)
}

/** Whether the page had anything to report. */
export function hasPageHealthIssues(health: JourneyPageHealth): boolean {
  return health.consoleErrors.length + health.pageErrors.length + health.failedRequests.length > 0
}

/** "1 console error, 2 failed requests (GET http://…/api 500)" */
export function formatPageHealth(health: JourneyPageHealth): string {
  const parts: string[] = []
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  if (health.consoleErrors.length) parts.push(`${count(health.consoleErrors.length, 'console error', 'console errors')} (${health.consoleErrors.slice(0, 3).map(t => `"${clip(t, 120)}"`).join('; ')})`)
  if (health.pageErrors.length) parts.push(`${count(health.pageErrors.length, 'page error', 'page errors')} (${health.pageErrors.slice(0, 3).map(t => `"${clip(t, 120)}"`).join('; ')})`)
  if (health.failedRequests.length) parts.push(`${count(health.failedRequests.length, 'failed request', 'failed requests')} (${health.failedRequests.slice(0, 5).map(r => `${r.method} ${clip(r.url, 160)} ${r.failure}`).join('; ')})`)
  return parts.length ? parts.join(', ') : 'no errors'
}
