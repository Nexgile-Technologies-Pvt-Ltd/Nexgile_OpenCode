/**
 * RUN-15 step 5: `export:printHtmlToPdf` on the runner, behind RUN-10's guard with the cloud table's row
 * (`runner`, `available`, `editor`). The arguments are checked first (a string of at most 2 MiB of UTF-8,
 * no option but `cssPageSize`), a viewer is refused before the handler runs, a runner without its sealed
 * pages answers CAPABILITY_UNAVAILABLE, and a PDF that one WebSocket message cannot carry answers
 * TRANSFER_TOO_LARGE instead of a dropped connection. On real Chromium a print answers `{ base64, bytes }`
 * of a PDF with its pages and its page size, and the job is logged without the document.
 *
 * Chromium's sandbox needs a user it can drop to: where it cannot start, the test's launcher starts it
 * unsandboxed and says so (the runner always asks for the sandbox). Without a Chromium for playwright-core
 * the Chromium part skips with the reason.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chromium, type LaunchOptions } from 'playwright-core'
import { keepBunChildPipes, SILENT_LOG } from '@nexgile/browser-host'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { runtimeMaxMessageBytes } from '@nexgile/shared/protocol/message-limits'
import {
  createRunnerSealedPages,
  maxPrintedPdfBytes,
  PRINT_HTML_MAX_BYTES,
  printArguments,
  registerArtifactHandlers,
  runnerSealedPages,
  setRunnerSealedPages,
} from '../artifacts.ts'
import { createChannelGuard } from '../channel-guard.ts'
import { setLogWriters } from '../log.ts'
import { storySteps } from './helpers/story.ts'

const PRINT = RPC_CHANNELS.export.PRINT_HTML_TO_PDF
const MiB = 1024 * 1024

const person = (role: Principal['role']): Principal => ({ sub: `usr_${role}`, orgId: 'o', workspaceId: 'w', role, name: 'P', kind: 'person', tokenId: 't' })
const ctx = (principal?: Principal): RequestContext => ({ clientId: 'c1', workspaceId: null, webContentsId: null, ...(principal ? { principal } : {}) })

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer & { call(c: string, x: RequestContext, ...a: unknown[]): Promise<unknown> } = {
    handle(channel, fn) {
      if (handlers.has(channel)) throw new Error(`Handler already registered for channel: ${channel}`)
      handlers.set(channel, fn)
    },
    push() {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
    async call(channel, x, ...args) {
      const fn = handlers.get(channel)
      if (!fn) throw new CodedError('CHANNEL_NOT_FOUND', `No handler for: ${channel}`)
      return await fn(x, ...args)
    },
  }
  return server
}

/** The print handler behind the runner's guard with the cloud table, as `registerRunnerHandlers` installs it. */
function guardedServer(options: Parameters<typeof registerArtifactHandlers>[1] = {}) {
  const raw = fakeServer()
  registerArtifactHandlers(createChannelGuard(CLOUD_CHANNELS).wrap(raw), options)
  return raw
}

async function failureOf(p: Promise<unknown>): Promise<{ code: string; message: string; data?: unknown } | null> {
  try {
    await p
    return null
  } catch (error) {
    return { code: (error as { code?: string }).code ?? 'not-coded', message: (error as Error).message, data: (error as { data?: unknown }).data }
  }
}

function thrown(fn: () => unknown): { code: string; message: string } | null {
  try {
    fn()
    return null
  } catch (error) {
    return { code: (error as { code?: string }).code ?? 'not-coded', message: (error as Error).message }
  }
}

/** The fields of each logged `event` (a test writer gets `<time> <LEVEL> <event> <fields as JSON>`). */
function logged(lines: readonly string[], event: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (const line of lines) {
    const at = line.indexOf(` ${event} {`)
    if (at >= 0) out.push(JSON.parse(line.slice(at + event.length + 2)) as Record<string, unknown>)
  }
  return out
}

const pdfPages = (bytes: Uint8Array) => (Buffer.from(bytes).toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length
const mediaBoxes = (bytes: Uint8Array) => [...Buffer.from(bytes).toString('latin1').matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(m => [Number(m[3]) - Number(m[1]), Number(m[4]) - Number(m[2])])

const TWO_PAGES = '<!doctype html><title>Two pages</title><style>section { break-after: page; }</style><section><h1>RUN15_PRINT_MARK one</h1></section><section><h1>Page two</h1></section>'

describe('the print\'s arguments (RUN-15 step 5)', () => {
  it('takes a document as a string of HTML, and refuses anything else in words', () => {
    for (const value of [42, null, undefined, { html: '<p>x</p>' }, ['<p>x</p>'], new Uint8Array([60, 112, 62])]) {
      expect(thrown(() => printArguments(value, undefined))).toEqual({ code: 'not-coded', message: 'export:printHtmlToPdf needs the document as a string of HTML.' })
    }
  })

  it('refuses an empty document (nothing to print) rather than printing a blank page', () => {
    for (const value of ['', '   ', '\n\t\n']) {
      expect(thrown(() => printArguments(value, undefined))?.message).toBe('export:printHtmlToPdf needs a document to print; this one is empty.')
    }
  })

  it('takes 2 MiB of HTML and refuses one byte more with TRANSFER_TOO_LARGE, counting UTF-8 bytes, not characters', () => {
    const exact = '<p>' + 'a'.repeat(PRINT_HTML_MAX_BYTES - 7) + '</p>'
    expect(Buffer.byteLength(exact)).toBe(PRINT_HTML_MAX_BYTES)
    expect(printArguments(exact, undefined).html).toBe(exact)
    const over = thrown(() => printArguments(exact + 'a', undefined))
    expect(over?.code).toBe('TRANSFER_TOO_LARGE')
    // 1.5 Mi characters of two bytes each: under 2 Mi characters, 3 MiB of UTF-8
    const wide = 'é'.repeat(1.5 * MiB)
    expect(wide.length).toBeLessThan(PRINT_HTML_MAX_BYTES)
    expect(thrown(() => printArguments(wide, undefined))).toEqual({ code: 'TRANSFER_TOO_LARGE', message: 'The document is 3.0 MB; a print takes at most 2.0 MB of HTML.' })
  })

  it('takes no options, null, {} or a boolean cssPageSize, and names anything else', () => {
    expect(printArguments('<p>x</p>', undefined)).toEqual({ html: '<p>x</p>', cssPageSize: false })
    expect(printArguments('<p>x</p>', null)).toEqual({ html: '<p>x</p>', cssPageSize: false })
    expect(printArguments('<p>x</p>', {})).toEqual({ html: '<p>x</p>', cssPageSize: false })
    expect(printArguments('<p>x</p>', { cssPageSize: true })).toEqual({ html: '<p>x</p>', cssPageSize: true })
    expect(printArguments('<p>x</p>', { cssPageSize: false })).toEqual({ html: '<p>x</p>', cssPageSize: false })
    expect(thrown(() => printArguments('<p>x</p>', { cssPageSize: 'yes' }))?.message).toBe('export:printHtmlToPdf\'s cssPageSize is true or false.')
    // The desktop's SavePdfFileOptions has dialog fields; the cloud takes none of them
    expect(thrown(() => printArguments('<p>x</p>', { cssPageSize: true, defaultPath: '/tmp/x.pdf', title: 'x' }))?.message).toBe('export:printHtmlToPdf takes only cssPageSize as an option, not defaultPath, title.')
    for (const value of ['a4', 1, true, [true]]) {
      expect(thrown(() => printArguments('<p>x</p>', value))?.message).toBe('export:printHtmlToPdf takes its options as an object: { cssPageSize?: boolean }.')
    }
  })
})

describe('the largest PDF one answer carries', () => {
  it('leaves room for the answer\'s envelope once the PDF is base64', () => {
    for (const limit of [runtimeMaxMessageBytes(), 16 * MiB, 4 * MiB, 64 * 1024 + 4000]) {
      const most = maxPrintedPdfBytes(limit)
      expect(most).toBeGreaterThan(0)
      const base64 = Math.ceil(most / 3) * 4
      expect(base64 + 64 * 1024).toBeLessThanOrEqual(limit)
      // and one more 3-byte group would not fit
      expect(Math.ceil((most + 3) / 3) * 4 + 64 * 1024).toBeGreaterThan(limit)
    }
    expect(maxPrintedPdfBytes(16 * MiB)).toBe(12_533_760)
  })
})

describe('export:printHtmlToPdf behind the guard', () => {
  let restoreLog: () => void
  const lines: string[] = []
  beforeAll(() => {
    restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
  })
  afterAll(() => restoreLog())

  it('is the cloud table\'s runner channel for editors', () => {
    expect(CLOUD_CHANNELS[PRINT]).toMatchObject({ host: 'runner', status: 'available', minRole: 'editor', kind: 'invoke' })
  })

  it('refuses a viewer with FORBIDDEN_ROLE before the handler runs', async () => {
    setRunnerSealedPages(null)
    const server = guardedServer()
    // Without pages the handler would answer CAPABILITY_UNAVAILABLE: the guard answers first
    expect((await failureOf(server.call(PRINT, ctx(person('viewer')), TWO_PAGES)))?.code).toBe('FORBIDDEN_ROLE')
  })

  it('answers CAPABILITY_UNAVAILABLE on a runner without its sealed pages, for an editor and an owner', async () => {
    setRunnerSealedPages(null)
    const server = guardedServer()
    for (const role of ['editor', 'owner'] as const) {
      expect(await failureOf(server.call(PRINT, ctx(person(role)), TWO_PAGES))).toEqual({ code: 'CAPABILITY_UNAVAILABLE', message: 'Printing to PDF is not available on this runner.' })
    }
  })

  it('checks the arguments before anything else: 3 MiB of HTML is TRANSFER_TOO_LARGE, a number is refused in words', async () => {
    setRunnerSealedPages(null)
    const server = guardedServer()
    const big = '<p>' + 'x'.repeat(3 * MiB) + '</p>'
    expect((await failureOf(server.call(PRINT, ctx(person('editor')), big)))?.code).toBe('TRANSFER_TOO_LARGE')
    expect((await failureOf(server.call(PRINT, ctx(person('editor')), 7)))?.message).toBe('export:printHtmlToPdf needs the document as a string of HTML.')
    // Nothing was printed, so nothing was logged as a job
    expect(logged(lines, 'artifact.job')).toEqual([])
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
if (!probe.available) console.log(`[cloud-runner] artifacts.test.ts: the prints on Chromium are skipped: no Chromium for playwright-core here (${probe.reason})`)
else if (!probe.sandbox) console.log(`[cloud-runner] artifacts.test.ts: Chromium's sandbox cannot start for this user (${probe.reason}); the test's launcher starts it unsandboxed.`)

describe.skipIf(!probe.available)('export:printHtmlToPdf on the runner\'s sealed pages (Chromium)', () => {
  let restoreLog: () => void
  const lines: string[] = []
  // The last test reads the log of the three prints before it, so they are one story: `--randomize` runs a file's
  // tests in any order, and each step first runs the ones before it (DSK-13)
  const step = storySteps()

  beforeAll(() => {
    restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
    // As index.ts makes them, with the test's launcher (the sandbox as this user can run it)
    setRunnerSealedPages(createRunnerSealedPages({
      log: SILENT_LOG,
      launch: (options: LaunchOptions) => chromium.launch({ ...options, chromiumSandbox: probe.sandbox }),
    }))
  })

  afterAll(async () => {
    await runnerSealedPages()?.close('shutdown')
    setRunnerSealedPages(null)
    restoreLog()
  })

  step('logs that the runner has its artifact pages, and which Chromium they start', () => {
    // No wrapper outside the image: Playwright's own Chromium
    expect(logged(lines, 'runner.artifact_pages')).toEqual([{ chromium: 'playwright' }])
  })

  step('prints a two-page document as an editor: %PDF-, two A4 pages, base64 of exactly `bytes` bytes', async () => {
    const server = guardedServer()
    const answer = await server.call(PRINT, ctx(person('editor')), TWO_PAGES) as { base64: string; bytes: number }
    const pdf = Buffer.from(answer.base64, 'base64')
    expect(pdf.byteLength).toBe(answer.bytes)
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(pdfPages(pdf)).toBe(2)
    for (const [w, h] of mediaBoxes(pdf)) {
      expect(w).toBeCloseTo(595.92, 0)
      expect(h).toBeCloseTo(842.88, 0)
    }
  }, 60_000)

  step('follows the document\'s @page size with cssPageSize (1280 × 720 px is 960 × 540 pt)', async () => {
    const server = guardedServer()
    const deck = '<!doctype html><style>@page { size: 1280px 720px; margin: 0 } body { margin: 0 }</style><h1>Slide</h1>'
    const answer = await server.call(PRINT, ctx(person('owner')), deck, { cssPageSize: true }) as { base64: string; bytes: number }
    const pdf = Buffer.from(answer.base64, 'base64')
    expect(mediaBoxes(pdf).length).toBeGreaterThan(0)
    for (const [w, h] of mediaBoxes(pdf)) {
      expect(w).toBeCloseTo(960, 0)
      expect(h).toBeCloseTo(540, 0)
    }
  }, 60_000)

  step('answers TRANSFER_TOO_LARGE, with what to do, for a PDF one message of this WebSocket cannot carry', async () => {
    // A WebSocket whose messages carry 4,000 bytes beside the envelope: about 3,000 bytes of PDF
    const server = guardedServer({ maxMessageBytes: 64 * 1024 + 4000 })
    const failure = await failureOf(server.call(PRINT, ctx(person('editor')), TWO_PAGES))
    expect(failure?.code).toBe('TRANSFER_TOO_LARGE')
    expect(failure?.message).toMatch(/^The PDF is \d+\.\d MB, more than one answer can carry here \(0\.0 MB\)\. Print fewer pages at a time\.$/)
    // WEB-09: the size and the limit go with the refusal, so the browser can say them in the person's words
    const data = failure?.data as { size: number; limit: number }
    expect(data.size).toBeGreaterThan(data.limit)
    expect(data.limit).toBe(maxPrintedPdfBytes(64 * 1024 + 4000))
  }, 60_000)

  step('logs each print as one artifact.job (an export of a document to pdf: result, reason, seconds) and never the document', () => {
    const jobs = logged(lines, 'artifact.job')
    expect(jobs.map(j => j.result)).toEqual(['ok', 'ok', 'refused'])
    expect(jobs[2]!.reason).toBe('transfer_too_large')
    for (const job of jobs) {
      expect(job).toMatchObject({ kind: 'export', type: 'document', format: 'pdf' })
      expect(typeof job.seconds).toBe('number')
      expect(Object.keys(job).every(key => ['kind', 'type', 'format', 'result', 'reason', 'seconds'].includes(key))).toBe(true)
    }
    expect(lines.some(l => l.includes('RUN15_PRINT_MARK') || l.includes('Two pages') || l.includes('<h1>'))).toBe(false)
  })
})
