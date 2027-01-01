/**
 * A file that is let go beside the box that takes it (stray-files.ts): the browser does not open it, a box, a file field
 * and dragged text work as before. The drag comes from Chromium's own input, as from another program.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[stray-files.browser.test] skipped: Chromium is not installed (${browser})`)
const folder = mkdtempSync(join(tmpdir(), 'stray-files-'))
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
  rmSync(folder, { recursive: true, force: true })
})

describe.skipIf(typeof browser === 'string')('a file dragged onto a page', () => {
  test('beside a box nothing happens; the box, a file field and dragged text are as before', async () => {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../../../../packages/ui/src/lib/stray-files.ts')], format: 'esm', target: 'browser' })
    const file = join(folder, 'report.html')
    writeFileSync(file, '<h1>I am the file</h1>')
    const context = await (browser as Browser).newContext()
    const page = await context.newPage()
    try {
      await page.setContent('<div id="page" style="height:60px">page</div><textarea id="typing">half a sentence</textarea><div id="box" style="height:60px">box</div><input type="file" id="field"><input id="line">')
      await page.evaluate(() => {
        const box = document.getElementById('box')!
        box.addEventListener('dragover', (event) => event.preventDefault())
        box.addEventListener('drop', (event) => {
          event.preventDefault()
          box.textContent = event.dataTransfer!.files[0]!.name
        })
      })
      const input = await context.newCDPSession(page)
      const letGo = async (where: string, what: { files: string[] } | { text: string }) => {
        const place = (await page.locator(where).boundingBox())!
        const data = { items: 'text' in what ? [{ mimeType: 'text/plain', data: what.text }] : [], files: 'files' in what ? what.files : [], dragOperationsMask: 1 }
        for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await input.send('Input.dispatchDragEvent', { type, x: place.x + 10, y: place.y + 8, data })
      }
      const opened = () => context.pages().length

      // as a browser does without it
      const [tab] = await Promise.all([context.waitForEvent('page'), letGo('#page', { files: [file] })])
      await tab.close()

      await page.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;installStrayFiles()\ndocument.body.dataset.ready = ''` })
      await page.waitForSelector('body[data-ready]')
      for (const where of ['#page', '#typing', '#line']) await letGo(where, { files: [file] })
      await letGo('#box', { files: [file] })
      await letGo('#field', { files: [file] })
      await letGo('#line', { text: 'dragged words' })
      await page.waitForFunction(() => (document.getElementById('line') as HTMLInputElement).value === 'dragged words')
      expect(opened()).toBe(1)
      expect(await page.locator('#box').textContent()).toBe('report.html')
      expect(await page.evaluate(() => [...(document.getElementById('field') as HTMLInputElement).files!].map((f) => f.name))).toEqual(['report.html'])
      expect(await page.inputValue('#typing')).toBe('half a sentence')
    } finally {
      await context.close()
    }
  }, 30_000)
})
