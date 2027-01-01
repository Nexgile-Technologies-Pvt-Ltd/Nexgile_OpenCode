/**
 * A browser fixture in Chromium: builds the entry (`build-fixture.ts`), serves it and opens it. Every answer that
 * changes the page is drawn 120 ms late, as on a busy machine (`drawLate`).
 *
 * Needs Chromium (`npx playwright install chromium`); without it `isMissing` says so, and the tests are skipped.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'
import { drawLate } from '@nexgile/ui/late-drawing'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    // Without a language (`LANG` is empty, as in a container) Chromium calls each saved file with an umlaut in its name "download"
    return await chromium.launch({ env: { ...process.env, LC_ALL: process.env.LC_ALL || 'C.UTF-8' } as Record<string, string> })
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

export async function browserPage(entry: string) {
  const browser = await launch()
  const script = basename(entry).replace(/\.tsx?$/, '.js')
  if (typeof browser === 'string') console.warn(`[${script}] skipped: Chromium is not installed (${browser})`)
  let outDir = ''
  let server: ReturnType<typeof Bun.serve> | null = null
  return {
    isMissing: typeof browser === 'string',
    async start() {
      outDir = mkdtempSync(join(tmpdir(), 'web-browser-page-'))
      const child = Bun.spawn([process.execPath, 'run', join(import.meta.dir, 'build-fixture.ts'), entry, outDir], { stdout: 'pipe', stderr: 'pipe' })
      const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
      if (code !== 0) throw new Error(`Bun.build failed:\n${stderr}`)
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fixture</title></head><body><div id="root"></div><script type="module" src="/${script}"></script></body></html>`
      server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
          const name = new URL(request.url).pathname.slice(1)
          if (!/^[\w.-]+\.js$/.test(name)) return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
          return new Response(Bun.file(join(outDir, name)), { headers: { 'content-type': 'text/javascript' } })
        },
      })
    },
    async stop() {
      server?.stop(true)
      if (outDir) rmSync(outDir, { recursive: true, force: true })
      if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
    },
    async open(work: (page: Page) => Promise<void>, options: BrowserContextOptions = {}): Promise<void> {
      const page = await (browser as Browser).newPage(options)
      try {
        await page.addInitScript(drawLate, 120)
        await page.goto(`http://127.0.0.1:${server!.port}/`)
        await work(page)
      } finally {
        await page.close()
      }
    },
  }
}
