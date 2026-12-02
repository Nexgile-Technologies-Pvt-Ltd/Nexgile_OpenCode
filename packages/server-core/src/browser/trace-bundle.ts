/**
 * The trace bundle's pure parts (BRW-08), shared by the desktop's tracing and the cloud runner's
 * (RUN-18): a HAR 1.2 entry of a request, and `index.html`, the self-contained viewer that replays
 * the steps with their pictures, requests and console.
 */

import type { BrowserStep } from '@nexgile/shared/protocol'
import type { BrowserNetworkEntry } from '../handlers/browser-pane-manager-interface'

/** One step of a trace, with its picture's path inside the bundle. */
export interface BrowserTraceStep {
  index: number
  label: string
  status: BrowserStep['status']
  startedAt: number
  durationMs?: number
  url?: string
  summary?: string
  screenshot?: string
}

/** A finished request as a HAR 1.2 entry; `startedAt` is when it began. */
export function harEntry(entry: Pick<BrowserNetworkEntry, 'method' | 'url' | 'status' | 'ok' | 'resourceType' | 'timestamp'>, startedAt: number = entry.timestamp): Record<string, unknown> & { time: number } {
  const time = Math.max(0, entry.timestamp - startedAt)
  return {
    startedDateTime: new Date(startedAt).toISOString(),
    time,
    request: { method: entry.method, url: entry.url, httpVersion: '', cookies: [], headers: [], queryString: queryOf(entry.url), headersSize: -1, bodySize: -1 },
    response: { status: entry.status, statusText: '', httpVersion: '', cookies: [], headers: [], content: { size: -1, mimeType: '' }, redirectURL: '', headersSize: -1, bodySize: -1, ...(entry.ok ? {} : { _failed: true }) },
    cache: {},
    timings: { send: 0, wait: time, receive: 0 },
    _resourceType: entry.resourceType,
  }
}

/** A HAR 1.2 log of these entries. */
export function harLog(entries: unknown[], creatorVersion: string): { log: { version: string; creator: { name: string; version: string }; pages: unknown[]; entries: unknown[] } } {
  return { log: { version: '1.2', creator: { name: 'Nexgile Code', version: creatorVersion }, pages: [], entries } }
}

function queryOf(url: string): Array<{ name: string; value: string }> {
  try {
    return Array.from(new URL(url).searchParams.entries()).map(([name, value]) => ({ name, value }))
  } catch {
    return []
  }
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!))

/** The trace's viewer: its steps with pictures, then requests and console, from the data written beside it. */
export function traceViewerHtml(data: { title: string; startedAt: number; endedAt: number; steps: BrowserTraceStep[]; requests: Array<{ method: string; url: string; status: number; time: number; ok: boolean }>; console: Array<{ level: string; message: string; timestamp: number }> }): string {
  const time = (at: number) => new Date(at).toISOString().slice(11, 23)
  const steps = data.steps.map(step => `
    <li class="step ${step.status}">
      <div class="head"><span class="index">${step.status === 'note' ? '' : step.index}</span><span class="status">${step.status === 'ok' ? 'Done' : step.status === 'error' ? 'Failed' : step.status === 'note' ? 'Note' : 'Running'}</span><span class="label">${escapeHtml(step.label)}</span><span class="meta">${time(step.startedAt)}${step.durationMs !== undefined ? ` · ${(step.durationMs / 1000).toFixed(1)} s` : ''}</span></div>
      ${step.url ? `<div class="url">${escapeHtml(step.url)}</div>` : ''}
      ${step.summary ? `<div class="summary">${escapeHtml(step.summary)}</div>` : ''}
      ${step.screenshot ? `<img src="${escapeHtml(step.screenshot)}" alt="The page after step ${step.index}" loading="lazy">` : ''}
    </li>`).join('')
  const requests = data.requests.map(r => `<tr class="${r.ok ? '' : 'failed'}"><td>${escapeHtml(r.method)}</td><td>${r.status || '—'}</td><td>${Math.round(r.time)} ms</td><td class="u">${escapeHtml(r.url)}</td></tr>`).join('')
  const consoleRows = data.console.map(c => `<tr class="${escapeHtml(c.level)}"><td>${time(c.timestamp)}</td><td>${escapeHtml(c.level)}</td><td class="u">${escapeHtml(c.message)}</td></tr>`).join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trace: ${escapeHtml(data.title)}</title>
<style>
:root { color-scheme: light dark; --bg: #fff; --fg: #1d1d1f; --muted: #6e6e73; --line: #e5e5ea; --bad: #c62828; --ok: #2e7d32; }
@media (prefers-color-scheme: dark) { :root { --bg: #1c1c1e; --fg: #f2f2f7; --muted: #a1a1a6; --line: #3a3a3c; --bad: #ff6b6b; --ok: #66bb6a; } }
body { margin: 0; padding: 24px; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--fg); }
h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 28px 0 8px; } .muted { color: var(--muted); }
ol { list-style: none; padding: 0; margin: 0; } .step { border-top: 1px solid var(--line); padding: 10px 0; }
.head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; } .index { width: 2em; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
.status { font-size: 12px; font-weight: 600; } .ok .status { color: var(--ok); } .error .status { color: var(--bad); } .note .status, .meta, .url { color: var(--muted); }
.label { font-weight: 500; } .meta { margin-left: auto; font-size: 12px; } .url, .summary { margin-left: calc(2em + 10px); font-size: 12px; word-break: break-all; }
.error .summary { color: var(--bad); } img { display: block; margin: 8px 0 0 calc(2em + 10px); max-width: min(720px, calc(100% - 3em)); border: 1px solid var(--line); border-radius: 4px; }
table { border-collapse: collapse; width: 100%; font-size: 12px; } td { border-top: 1px solid var(--line); padding: 4px 8px 4px 0; vertical-align: top; } td.u { word-break: break-all; }
tr.failed td, tr.error td { color: var(--bad); }
</style></head><body>
<h1>Browser trace</h1>
<p class="muted">${escapeHtml(data.title)} · ${new Date(data.startedAt).toISOString()} to ${new Date(data.endedAt).toISOString()} · ${data.steps.length} steps, ${data.requests.length} requests. The requests are also in trace.har.</p>
<h2>Steps</h2><ol>${steps || '<li class="muted">No steps while tracing.</li>'}</ol>
<h2>Network</h2>${requests ? `<table><tbody>${requests}</tbody></table>` : '<p class="muted">No requests.</p>'}
<h2>Console</h2>${consoleRows ? `<table><tbody>${consoleRows}</tbody></table>` : '<p class="muted">No console messages.</p>'}
</body></html>
`
}
