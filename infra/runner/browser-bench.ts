#!/usr/bin/env bun
/**
 * RUN-06's latency check of the agent's browser (acceptance: the first call on an idle runner under 5 s at the 95th
 * percentile, a snapshot and a click under 1 s). `browser-smoke.sh` runs it in the runner's container (2 CPUs, 4 GiB,
 * RUN-09's profile) before any chat starts, with BROWSER_SMOKE_BENCH=<runs>; by hand in a container of the image:
 *
 *   bun /app/infra/runner/browser-bench.ts [--runs 50] [--json <file>]
 *
 * Each run is a browser host with no Chromium running, as on an idle runner: the first call (start Chromium through
 * the image's wrapper, as the runner does, open a page for the chat and navigate) is timed, then a snapshot, then a
 * click on the page's first link (which navigates), then the host is shut down so the next run starts cold again.
 * The page is served on 127.0.0.1 inside the container (`loopbackOnlyNetwork`), so the times are the browser's own
 * and not a website's. Prints one line per run and the p50, p95 and largest of each, and PASS or FAIL per limit;
 * exit 1 when a limit is missed.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HeadlessBrowserPaneManager, loopbackOnlyNetwork, NO_SITE_RULES, SILENT_LOG } from '../../packages/browser-host/src/index.ts'
import { CHROMIUM_WRAPPER } from '../../apps/cloud-runner/src/browser.ts'

export const LIMITS_MS = { first: 5_000, snapshot: 1_000, click: 1_000 } as const

/** Nearest-rank percentile of a list of numbers (0 for none). */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1]!
}

const PAGE = `<!doctype html><html><head><title>Bench page</title></head><body>
<h1>Bench page</h1><p>A page about the size of example.com's, with a link, a form and a list.</p>
<p><a href="/next">More information</a> and <a href="/other">another link</a>.</p>
<form><label>Name <input id="name"></label><button type="button">Send</button></form>
<ul>${Array.from({ length: 20 }, (_, i) => `<li>Item ${i + 1}</li>`).join('')}</ul>
</body></html>`

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  const arg = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const runs = Number(arg('--runs') ?? 50)
  if (!Number.isInteger(runs) || runs < 1) { console.error('browser-bench: --runs must be a whole number from 1'); return 2 }
  const jsonFile = arg('--json')
  const executablePath = existsSync(CHROMIUM_WRAPPER) ? CHROMIUM_WRAPPER : undefined
  console.log(`browser-bench: ${runs} runs, Chromium ${executablePath ? `through ${CHROMIUM_WRAPPER}` : 'as Playwright installed it (no wrapper here)'}, sandbox on`)

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const path = new URL(request.url).pathname
      if (path === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } })
      return new Response(`<!doctype html><title>Next</title><p>${path}</p>`, { headers: { 'content-type': 'text/html' } })
    },
  })
  const origin = `http://127.0.0.1:${server.port}`
  const configDir = mkdtempSync(join(tmpdir(), 'browser-bench-'))
  const times: Array<{ first: number; snapshot: number; click: number }> = []
  let failure = ''
  try {
    for (let run = 1; run <= runs; run++) {
      const manager = new HeadlessBrowserPaneManager({
        configDir,
        network: loopbackOnlyNetwork(),
        log: SILENT_LOG,
        sweep: false,
        ...(executablePath ? { executablePath } : {}),
        sitePolicy: NO_SITE_RULES,
      })
      const chat = `bench-${run}`
      manager.setSessionPathResolver(() => join(configDir, 'sessions', chat))
      try {
        let started = performance.now()
        const id = await manager.createForSessionAsync(chat)
        const opened = await manager.navigate(id, `${origin}/`)
        const first = performance.now() - started
        if (opened.title !== 'Bench page') throw new Error(`run ${run}: the page's title is ${JSON.stringify(opened.title)}`)

        started = performance.now()
        const snapshot = await manager.getAccessibilitySnapshot(id)
        const snapshotMs = performance.now() - started
        const link = snapshot.nodes.find(node => node.role === 'link')
        if (!link) throw new Error(`run ${run}: the snapshot has no link`)

        started = performance.now()
        await manager.clickElement(id, link.ref, { waitFor: 'navigation' })
        const click = performance.now() - started
        const after = await manager.evaluate(id, 'location.pathname')
        if (after !== '/next') throw new Error(`run ${run}: the click did not open the first link (at ${String(after)})`)

        times.push({ first, snapshot: snapshotMs, click })
        console.log(`  run ${String(run).padStart(2)}: first call ${first.toFixed(0)} ms, snapshot ${snapshotMs.toFixed(0)} ms, click ${click.toFixed(0)} ms`)
      } finally {
        await manager.shutdown()
      }
    }
  } catch (error) {
    failure = (error as Error).message
  } finally {
    server.stop(true)
    rmSync(configDir, { recursive: true, force: true })
  }

  let ok = !failure
  if (failure) console.log(`FAIL browser-bench: ${failure}`)
  const summary: Record<string, { p50: number; p95: number; max: number; limit: number }> = {}
  for (const key of ['first', 'snapshot', 'click'] as const) {
    const values = times.map(t => t[key])
    summary[key] = { p50: Math.round(percentile(values, 50)), p95: Math.round(percentile(values, 95)), max: Math.round(Math.max(0, ...values)), limit: LIMITS_MS[key] }
    const s = summary[key]!
    const within = times.length === runs && s.p95 < s.limit
    if (!within) ok = false
    const label = key === 'first' ? 'first call on an idle runner' : key
    console.log(`${within ? 'PASS' : 'FAIL'} ${label}: p95 ${s.p95} ms (limit ${s.limit} ms), p50 ${s.p50} ms, largest ${s.max} ms, over ${times.length} of ${runs} runs`)
  }
  if (jsonFile) writeFileSync(jsonFile, JSON.stringify({ runs, completed: times.length, chromium: executablePath ?? 'playwright', summary, times: times.map(t => ({ first: Math.round(t.first), snapshot: Math.round(t.snapshot), click: Math.round(t.click) })) }, null, 2))
  return ok ? 0 : 1
}

if (import.meta.main) process.exit(await main())
