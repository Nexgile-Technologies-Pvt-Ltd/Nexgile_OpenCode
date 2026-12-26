/**
 * RUN-15 step 6: the four hooks the desktop's main process installs, installed by the runner on its sealed
 * pages (`installRunnerArtifactHosts`), with RUN-12's metrics and the `artifact.job` line.
 *
 * Without Chromium (fake parts): the hooks are set and taken out again; each job is one `artifact.job`
 * line with only `kind`, `type`, `format`, `result`, `reason` and `seconds`, never a name or content, and
 * a reason is a code even when the error quotes the content (C22); the poster queue drops the oldest past
 * 100 waiting and logs it (C19); the metrics count each job, its time, the refused loads and the queues.
 *
 * On real Chromium: a render check, a drawn export and a poster (artifact and page) through the installed
 * hooks, the page poster pushing the desktop's `notifyConfigFileChange`; a render check while RUN-08's
 * kill switch `cloud.browser_tool` is on still runs (C27: the switch is the agent's browser tool's).
 * Without a Chromium for playwright-core that part skips with the reason.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type LaunchOptions } from 'playwright-core'
import type { ArtifactProvenance } from '@nexgile/core/types'
import { createBrowserRenderChecker, createBrowserVisualExporter, keepBunChildPipes, SealedBusyError, SealedPageLost, SILENT_LOG, type SealedPages } from '@nexgile/browser-host'
import { buildArtifactExportFiles, hasArtifactVisualExporter } from '@nexgile/server-core/artifacts/export'
import { getArtifactRenderChecker } from '@nexgile/server-core/artifacts/render-check'
import { getArtifactService } from '@nexgile/server-core/artifacts/service'
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import { registerArtifactsHandlers } from '@nexgile/server-core/handlers/rpc/artifacts'
import type { RpcServer } from '@nexgile/server-core/transport'
import { createArtifact } from '@nexgile/shared/artifacts/store'
import { readArtifactThumbnailRecord } from '@nexgile/shared/artifacts/thumbnails'
import { createPage, loadPageConfig } from '@nexgile/shared/pages'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { builtKitReader } from '../../../../packages/shared/src/artifacts/__tests__/kit-source.ts'
import { artifactJobReason, createRunnerSealedPages, installRunnerArtifactHosts, logArtifactJob, THUMBNAILS_MAX_WAITING, type ArtifactHostSessions } from '../artifacts.ts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'
import { MetricsRegistry, setMetricsRegistry } from '../telemetry/metrics.ts'

const provenance: ArtifactProvenance = { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' }
const owner = { kind: 'session', sessionId: 's1' } as const
/** In each artifact's name and content: no line may hold it. */
const MARK = 'RUN15SECRETMARK'
const JOB_KEYS = ['kind', 'type', 'format', 'result', 'reason', 'seconds']

function logged(lines: readonly string[], event: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (const line of lines) {
    const at = line.indexOf(` ${event} {`)
    if (at >= 0) out.push(JSON.parse(line.slice(at + event.length + 2)) as Record<string, unknown>)
  }
  return out
}

async function waitFor(done: () => boolean): Promise<void> {
  for (let n = 0; n < 100 && !done(); n++) await Bun.sleep(10)
}

function fakeSessions() {
  const changes: string[] = []
  let enqueuePage: ((req: { workspaceId: string; workspaceRootPath: string; slug: string }) => void) | null = null
  const sessions: ArtifactHostSessions = {
    setPageThumbnailer: fn => { enqueuePage = fn },
    notifyConfigFileChange: (_root, relative) => { changes.push(relative) },
  }
  return { sessions, changes, enqueuePage: (req: { workspaceId: string; workspaceRootPath: string; slug: string }) => enqueuePage!(req) }
}

let lines: string[]
let restoreLog: () => void
let registry: MetricsRegistry
beforeEach(() => {
  lines = []
  restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
  registry = new MetricsRegistry()
  setMetricsRegistry(registry)
})
afterEach(() => {
  restoreLog()
  setMetricsRegistry(null)
})

const noPages = { stats: () => ({ running: 0, queued: { render_check: 0, export: 0, thumbnail: 0 }, openPages: 0, peakOpenPages: 0, browserRunning: false }) } as unknown as SealedPages

describe('the hooks and the artifact.job line (fake parts)', () => {
  it('installs the render check, the drawn exports and both posters, and takes them out again', () => {
    const { sessions } = fakeSessions()
    let pageHook = false
    const hosts = installRunnerArtifactHosts({ ...sessions, setPageThumbnailer: () => { pageHook = true } }, noPages, {
      renderChecker: async () => { throw new Error('unused') },
      visualExporter: async () => [],
      capture: async () => null,
    })
    expect(getArtifactRenderChecker()).not.toBeNull()
    expect(hasArtifactVisualExporter()).toBe(true)
    expect(pageHook).toBe(true)
    hosts.uninstall()
    expect(getArtifactRenderChecker()).toBeNull()
    expect(hasArtifactVisualExporter()).toBe(false)
  })

  it('logs one line per job with only its kind, type, format, result, reason and seconds; never a name or content (C22)', async () => {
    const { sessions } = fakeSessions()
    const hosts = installRunnerArtifactHosts(sessions, noPages, {
      // A failure that quotes the content, as Mermaid's parse errors do
      renderChecker: async (request) => { throw new Error(`Parse error on line 1: ${request.content}`) },
      visualExporter: async () => [{ name: `${MARK}.png`, mime: 'image/png', bytes: new Uint8Array([1]) }] as never,
      capture: async () => null,
    })
    try {
      const failed = await getArtifactRenderChecker()!({ type: 'mermaid', name: `Plan ${MARK}`, content: `graph TD; ${MARK}-->B` }).then(() => null, (e: Error) => e.message)
      expect(failed).toContain(MARK) // the agent is told; the log is not
      await buildArtifactExportFiles({ type: 'svg', name: `Logo ${MARK}`, content: `<svg xmlns="http://www.w3.org/2000/svg"><text>${MARK}</text></svg>` }, 'png', {})
      const jobs = logged(lines, 'artifact.job')
      expect(jobs).toHaveLength(2)
      expect(jobs[0]).toMatchObject({ kind: 'render_check', type: 'mermaid', result: 'error', reason: 'failed' })
      expect(jobs[1]).toMatchObject({ kind: 'export', type: 'svg', format: 'png', result: 'ok' })
      for (const job of jobs) {
        expect(Object.keys(job).every(key => JOB_KEYS.includes(key))).toBe(true)
        expect(typeof job.seconds).toBe('number')
      }
      expect(lines.some(line => line.includes(MARK))).toBe(false)
      // RUN-12's metrics, counted where the line is logged
      expect(registry.value('runner_artifact_jobs_total', { kind: 'render_check', result: 'error' })).toBe(1)
      expect(registry.value('runner_artifact_jobs_total', { kind: 'export', result: 'ok' })).toBe(1)
      expect(registry.value('runner_artifact_job_seconds', { kind: 'export' })).toBe(1)
    } finally {
      hosts.uninstall()
    }
  })

  it('a reason is a code: busy, refused sizes, timeouts, a lost page, a browser that did not start', () => {
    expect(artifactJobReason(new SealedBusyError('render_check'))).toBe('busy')
    expect(artifactJobReason(new Error('The render check is busy and did not run.'))).toBe('busy')
    expect(artifactJobReason(new Error('Too many exports are running. Try again in a minute.'))).toBe('busy')
    expect(artifactJobReason(new CodedError('TRANSFER_TOO_LARGE', 'The PDF is 20.0 MB'))).toBe('transfer_too_large')
    expect(artifactJobReason(new Error('Loading the poster took longer than 15 s'))).toBe('timeout')
    expect(artifactJobReason(new Error('The page did not finish drawing in 20 s, so it could not be printed.'))).toBe('timeout')
    expect(artifactJobReason(new SealedPageLost('The page crashed while loading the artifact; it may have used too much memory.'))).toBe('page_crashed')
    expect(artifactJobReason(new SealedPageLost('The browser stopped while opening the page. It starts again for the next one.'))).toBe('browser_stopped')
    expect(artifactJobReason(new SealedPageLost('The browser did not start: no executable'))).toBe('browser_did_not_start')
    expect(artifactJobReason(new SealedPageLost('The browser crashed 4 times in 5 minutes, so browser calls are paused for 2 more minutes.'))).toBe('crash_loop')
    expect(artifactJobReason(new Error('The artifact navigated away from its page (to about:blank)'))).toBe('navigated_away')
    expect(artifactJobReason(new Error(`Parse error on line 2: ${MARK}`))).toBe('failed')
  })

  it('a busy render check is logged busy, and the line\'s level follows the result', () => {
    logArtifactJob({ kind: 'render_check', type: 'html', result: 'busy', reason: 'busy', seconds: 0.0001 })
    logArtifactJob({ kind: 'thumbnail', type: 'svg', result: 'skipped', reason: 'disk_full' })
    expect(lines[0]).toMatch(/ INFO +artifact\.job \{"kind":"render_check","result":"busy","type":"html","reason":"busy","seconds":0\}$/)
    expect(lines[1]).toMatch(/ WARN +artifact\.job /)
  })

  it('past 100 posters waiting the oldest is dropped and logged as a thumbnail job (C19); the queues are a gauge', async () => {
    const { sessions } = fakeSessions()
    const hosts = installRunnerArtifactHosts(sessions, noPages, { renderChecker: async () => { throw new Error('unused') }, visualExporter: async () => [], capture: async () => null })
    registry.gauge('runner_artifact_queue_length', () => hosts.queueLengths())
    try {
      let release!: () => void
      hosts.thumbnails.enqueue('holder', () => new Promise<void>(resolve => { release = resolve }))
      for (let n = 0; n <= THUMBNAILS_MAX_WAITING; n++) hosts.thumbnails.enqueue(`k${n}`, async () => {})
      expect(hosts.thumbnails.waiting).toBe(100)
      expect(logged(lines, 'artifact.job')).toEqual([{ kind: 'thumbnail', result: 'dropped', reason: 'queue_full' }])
      expect(registry.value('runner_artifact_jobs_total', { kind: 'thumbnail', result: 'dropped' })).toBe(1)
      const gauge = registry.collect().find(m => m.name === 'runner_artifact_queue_length')
      expect(gauge?.kind).toBe('gauge')
      expect((gauge as { points: Array<{ attributes: Record<string, string>; value: number }> }).points.find(p => p.attributes.kind === 'thumbnail')?.value).toBe(101)
      release()
      await hosts.thumbnails.idle()
      expect(hosts.queueLengths().find(q => q.labels.kind === 'thumbnail')?.value).toBe(0)
    } finally {
      hosts.uninstall()
    }
  })
})

// --- On real Chromium ---------------------------------------------------------------------------

async function probeChromium(): Promise<{ available: boolean; sandbox: boolean; reason?: string }> {
  // The runner's Chromium runs in its Linux image. Elsewhere playwright-core's launch under Bun can wait out
  // its 3-minute timeout (twice per file on Windows), so the probe does not try it there.
  if (process.platform !== 'linux') return { available: false, sandbox: false, reason: 'Linux only (the runner image)' }
  keepBunChildPipes()
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true })
    await browser.close()
    return { available: true, sandbox: true }
  } catch (sandboxed) {
    try {
      const browser = await chromium.launch({ headless: true, chromiumSandbox: false })
      await browser.close()
      return { available: true, sandbox: false, reason: String((sandboxed as Error).message).split('\n').find(line => /sandbox|root/i.test(line)) ?? 'the sandbox did not start' }
    } catch (error) {
      return { available: false, sandbox: false, reason: String((error as Error).message).split('\n')[0] }
    }
  }
}

const probe = await probeChromium()
if (!probe.available) console.log(`[cloud-runner] artifact-hosts.test.ts: the Chromium part is skipped: no Chromium for playwright-core here (${probe.reason})`)
else if (!probe.sandbox) console.log(`[cloud-runner] artifact-hosts.test.ts: Chromium's sandbox cannot start for this user (${probe.reason}); the test's launcher starts it unsandboxed.`)

describe.skipIf(!probe.available)('the installed hooks on the runner\'s sealed pages (Chromium)', () => {
  let pages: SealedPages
  let root: string
  const kit = builtKitReader()
  const fake = fakeSessions()
  let hosts: ReturnType<typeof installRunnerArtifactHosts>

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'runner-artifact-hosts-'))
    pages = createRunnerSealedPages({ log: SILENT_LOG, launch: (options: LaunchOptions) => chromium.launch({ ...options, chromiumSandbox: probe.sandbox }) })
    // As index.ts installs them; the kit built from source for the drawings that need it (the image bundles it)
    hosts = installRunnerArtifactHosts(fake.sessions, pages, {
      renderChecker: (request) => createBrowserRenderChecker(pages)({ ...request, kit } as never),
      visualExporter: createBrowserVisualExporter(pages, { kit }),
    })
  })
  afterAll(async () => {
    hosts.uninstall()
    await pages.close('shutdown')
    resetDisabledFeatures()
    rmSync(root, { recursive: true, force: true })
  })

  it('a render check through the installed hook: drawn, one render_check line, the refused loads counted', async () => {
    // The page's policy refuses a fetch before it is a request; a navigation reaches the seal's route, which refuses it
    const content = `<!doctype html><html><body><h1>${MARK}</h1><script>fetch('https://example.com/').catch(function () {}); location = 'https://example.com/'</script></body></html>`
    const result = await getArtifactRenderChecker()!({ type: 'html', name: `Page ${MARK}`, content })
    expect(result.pictures).toHaveLength(4)
    const jobs = logged(lines, 'artifact.job')
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({ kind: 'render_check', type: 'html', result: 'ok' })
    expect(registry.value('runner_artifact_blocked_loads_total')).toBeGreaterThan(0)
    expect(lines.some(line => line.includes(MARK))).toBe(false)
  }, 60_000)

  it('runs while RUN-08\'s kill switch cloud.browser_tool is on: the switch is the agent\'s browser tool\'s (C27)', async () => {
    setDisabledFeatures(['cloud.browser_tool'])
    try {
      const result = await getArtifactRenderChecker()!({ type: 'svg', name: 'Logo', content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#c33"/></svg>' })
      expect(result.pictures).toHaveLength(4)
      expect(logged(lines, 'artifact.job').at(-1)).toMatchObject({ kind: 'render_check', type: 'svg', result: 'ok' })
    } finally {
      resetDisabledFeatures()
    }
  }, 60_000)

  it('a drawn export through the installed hook, and Mermaid\'s refusal logged without its words', async () => {
    const files = await buildArtifactExportFiles({ type: 'svg', name: 'Logo', content: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#36c"/></svg>' }, 'png', { kit })
    expect(Buffer.from(files[0]!.bytes).subarray(1, 4).toString('latin1')).toBe('PNG')
    const refused = await buildArtifactExportFiles({ type: 'mermaid', name: `Flow ${MARK}`, content: `graph TD\n  A --> ${MARK} -->` }, 'svg', { kit }).then(() => null, (e: Error) => e.message)
    expect(refused).toMatch(/Parse error/)
    const jobs = logged(lines, 'artifact.job')
    expect(jobs.map(j => [j.kind, j.type, j.format, j.result])).toEqual([['export', 'svg', 'png', 'ok'], ['export', 'mermaid', 'svg', 'error']])
    expect(jobs[1]!.reason).toBe('failed')
    expect(lines.some(line => line.includes(MARK))).toBe(false)
  }, 60_000)

  it('posters of an artifact and of a page through the installed thumbnailers; the page pushes notifyConfigFileChange and the gallery\'s event', async () => {
    const pushed: unknown[][] = []
    registerArtifactsHandlers(
      { handle() {}, push: (channel: string, _target: unknown, ...args: unknown[]) => { pushed.push([channel, ...args]) } } as unknown as RpcServer,
      { sessionManager: { notifyConfigFileChange() {}, enqueuePageThumbnail() {} } } as unknown as HandlerDeps,
    )
    const id = (await createArtifact(root, { type: 'html', name: `Poster ${MARK}`, description: 'A page.', icon: 'page', content: `<!doctype html><body style="background:#c33"><h1>${MARK}</h1></body>`, provenance, owner })).config.id
    hosts.artifactThumbnailer.enqueue({ workspaceId: 'w', workspaceRootPath: root, id })
    await hosts.artifactThumbnailer.idle()
    expect(readArtifactThumbnailRecord(root, id)).toMatchObject({ version: 1, schemes: ['light', 'dark'] })

    const slug = createPage(root, { name: `Board ${MARK}`, content: '<!doctype html><p>Board</p>' }).slug
    await getArtifactService().syncPage({ id: 'w', rootPath: root }, slug)
    fake.enqueuePage({ workspaceId: 'w', workspaceRootPath: root, slug })
    await hosts.pageThumbnailer.idle()
    await waitFor(() => pushed.some(([channel, , event]) => channel === RPC_CHANNELS.artifacts.THUMBNAIL_CHANGED && (event as { id: string }).id === slug))
    expect(loadPageConfig(root, slug)?.thumbnail?.width).toBe(800)
    expect(fake.changes).toEqual([`artifacts/${slug}/page.json`])
    // The card in Creations draws its picture again at this event only (#1795)
    expect(pushed).toContainEqual([RPC_CHANNELS.artifacts.THUMBNAIL_CHANGED, 'w', { id: slug, version: 1 }])

    const jobs = logged(lines, 'artifact.job')
    expect(jobs.map(j => [j.kind, j.type, j.result])).toEqual([['thumbnail', 'html', 'ok'], ['thumbnail', 'html', 'ok'], ['thumbnail', 'page', 'ok']])
    expect(registry.value('runner_artifact_job_seconds', { kind: 'thumbnail' })).toBe(3)
    expect(lines.some(line => line.includes(MARK) || line.toLowerCase().includes(MARK.toLowerCase()))).toBe(false)
  }, 60_000)
})
