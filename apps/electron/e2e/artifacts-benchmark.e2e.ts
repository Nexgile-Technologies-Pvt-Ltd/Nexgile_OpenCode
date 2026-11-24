/**
 * ART-64 (#306): the Claude benchmark, our side. Runs each prompt of `fixtures/benchmark/prompts.json`
 * in a new chat with a real model (DeepSeek through `real-model-proxy`), as a person would type it,
 * and keeps what a reviewer needs to compare it with claude.ai's answer to the same prompt:
 *
 *   <BENCH_OUT>/nexgile/<prompt-id>/
 *     1280-light.png 1280-dark.png 390-light.png 390-dark.png   the artifact alone, at that width
 *     chat.png                                                  the chat with its card
 *     content.<ext>                                             the artifact's saved content
 *     result.json                                               type, time, tool calls, facts, render check
 *
 * The screenshots pin the artifact's own box (the viewer's `artifact-content`) to the width and
 * height in prompts.json, so an html page's media queries and a deck's fit see that width, as a
 * phone or laptop browser would on claude.ai. The Claude side is captured by a person into
 * `<BENCH_OUT>/claude/<prompt-id>/` with the same file names (see benchmark/README.md), and
 * `scripts/build-benchmark-comparison.ts` builds the side-by-side page from both.
 *
 * One command: `bun run benchmark:artifacts` (scripts/benchmark-artifacts.ts). Needs DEEPSEEK_API_KEY
 * (skipped otherwise). BENCH_ONLY=<id,id> runs only those prompts.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt } from './support/chat'
import { listArtifactsViaRpc, openArtifactPage, readVersionFromDisk, setAppTheme } from './support/artifacts'
import { allowPrompts, missingFacts, startLive, textOf, toolNames, turnEnds } from './support/live-model'
import { DEEPSEEK_MODEL } from './support/real-model-proxy'

interface BenchPrompt { id: string; area: string; prompt: string; facts: string[]; interact: string }
interface BenchFile { version: number; widths: number[]; heights: Record<string, number>; prompts: BenchPrompt[] }

const FILE = fileURLToPath(new URL('./fixtures/benchmark/prompts.json', import.meta.url))
const bench = JSON.parse(readFileSync(FILE, 'utf8')) as BenchFile
const OUT = process.env.BENCH_OUT ?? join(process.cwd(), 'benchmark-out')
const only = process.env.BENCH_ONLY?.split(',').map(s => s.trim()).filter(Boolean)

const EXTENSION: Record<string, string> = {
  doc: 'md', html: 'html', svg: 'svg', mermaid: 'mmd', code: 'txt', slides: 'json', design: 'json', sheet: 'json', data: 'json', whiteboard: 'json',
}

/**
 * Pins the artifact's box to `width` x `height` at the window's top left, hides the app's chrome
 * around it, and screenshots it.
 */
async function shotAt(window: Page, content: Locator, width: number, height: number, path: string): Promise<void> {
  await content.evaluate((el, { width, height }) => {
    const box = el as HTMLElement
    if (!document.getElementById('bench-only-artifact')) {
      const style = document.createElement('style')
      style.id = 'bench-only-artifact'
      style.textContent = 'body * { visibility: hidden !important; } [data-testid="artifact-content"], [data-testid="artifact-content"] * { visibility: visible !important; }'
      document.head.append(style)
    }
    for (const [key, value] of Object.entries({
      position: 'fixed', left: '0px', top: '0px', 'z-index': '2147483000', flex: 'none',
      width: `${width}px`, 'min-width': `${width}px`, 'max-width': `${width}px`,
      height: `${height}px`, 'min-height': `${height}px`, 'max-height': `${height}px`,
    })) box.style.setProperty(key, value, 'important')
    box.scrollTop = 0
  }, { width, height })
  // Frames reflow, decks refit and charts redraw at the new size
  await window.waitForTimeout(2500)
  await content.screenshot({ path, animations: 'disabled', caret: 'hide' })
}

async function unpin(content: Locator): Promise<void> {
  await content.evaluate(el => {
    document.getElementById('bench-only-artifact')?.remove()
    const box = el as HTMLElement
    for (const key of ['position', 'left', 'top', 'z-index', 'flex', 'width', 'min-width', 'max-width', 'height', 'min-height', 'max-height']) box.style.removeProperty(key)
  })
}

/** What a page artifact shows once its scripts ran: each frame's text and its inputs' values. */
async function framesText(window: Page): Promise<string> {
  const texts = await Promise.all(window.frames().filter(f => f !== window.mainFrame()).map(f => f.evaluate(() => {
    const values = [...document.querySelectorAll('input, select, textarea, output')].map(e => (e as HTMLInputElement).value ?? '')
    return `${document.body?.innerText ?? ''} ${values.join(' ')}`
  }).catch(() => '')))
  return texts.join(' ')
}

async function shots(app: ElectronApplication, window: Page, content: Locator, dir: string): Promise<string[]> {
  const files: string[] = []
  for (const theme of ['light', 'dark'] as const) {
    await setAppTheme(app, window, theme)
    for (const width of bench.widths) {
      const name = `${width}-${theme}.png`
      await shotAt(window, content, width, bench.heights[String(width)] ?? 800, join(dir, name))
      files.push(name)
    }
  }
  await unpin(content)
  await setAppTheme(app, window, 'light')
  return files
}

// Each prompt has its own profile and app, so `--workers=N` runs N prompts at once
test.describe.configure({ mode: 'parallel' })

for (const item of bench.prompts) {
  test(`benchmark: ${item.id}`, async ({ launch }) => {
    test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
    test.skip(!!only && !only.includes(item.id), 'not selected')
    test.setTimeout(900_000)
    const dir = join(OUT, 'nexgile', item.id)
    mkdirSync(dir, { recursive: true })
    const { app, window, pageErrors, proxy, ws } = await startLive(launch)
    // Wide enough for the 1280 px box to fit inside the window
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1600, 1000) })
    let done = false
    const base: Record<string, unknown> = { id: item.id, area: item.area, prompt: item.prompt, model: DEEPSEEK_MODEL, at: new Date().toISOString() }
    const write = (result: Record<string, unknown>) => writeFileSync(join(dir, 'result.json'), `${JSON.stringify({ ...base, ...result }, null, 2)}\n`)
    try {
      const started = Date.now()
      await sendPrompt(window, item.prompt)
      const allowing = allowPrompts(window, () => done)
      await turnEnds(window)
      done = true
      const allowed = await allowing
      const seconds = Math.round((Date.now() - started) / 1000)
      const reply = await window.locator('[data-message-role="assistant"], [data-role="assistant"]').last().innerText().catch(() => '')
      await window.screenshot({ path: join(dir, 'chat.png') })
      const artifacts = await listArtifactsViaRpc(window, ws)
      Object.assign(base, {
        seconds,
        allowed,
        calls: toolNames(proxy),
        modelRequests: proxy.requests.length,
        reply: reply.slice(0, 1200),
        artifacts: artifacts.map(a => ({ id: a.id, type: a.type, name: a.name, v: a.currentVersion })),
      })
      if (!artifacts.length) {
        const crashed = await window.getByText('Something went wrong').isVisible().catch(() => false)
        write({
          verdict: crashed ? 'app crashed' : 'no artifact',
          callArgs: proxy.toolCalls().map(c => `${c.name}: ${JSON.stringify(c.arguments).slice(0, 300)}`),
          pageErrors: pageErrors.map(e => `${String(e).slice(0, 300)}\n${(e.stack ?? '').split('\n').slice(1, 6).join('\n')}`),
          screenshots: [],
        })
        expect(artifacts.length, `${item.id}: no artifact was made`).toBeGreaterThan(0)
        return
      }
      const artifact = artifacts.at(-1)!
      const version = readVersionFromDisk(ws, artifact.id)
      const contentFile = `content.${EXTENSION[artifact.type] ?? 'txt'}`
      writeFileSync(join(dir, contentFile), version.content)
      const view = await openArtifactPage(window, artifact.id)
      const content = view.getByTestId('artifact-content')
      await expect(content).toBeVisible({ timeout: 30_000 })
      // An app draws after its frame loads (React mounts it): wait for its text before reading the frames
      if (artifact.type === 'app') {
        await expect(view.frameLocator('[data-artifact-app] iframe').first().locator('body')).not.toBeEmpty({ timeout: 30_000 }).catch(() => {})
        await window.waitForTimeout(1500)
      }
      const shown = `${await content.innerText({ timeout: 5_000 }).catch(() => '')} ${await framesText(window)}`
      const missing = missingFacts(`${textOf(ws, artifact.id, version.content)} ${shown}`, item.facts)
      const stateCards = await view.locator('[data-testid^="artifact-state-"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')))
      const screenshots = await shots(app, window, content, dir)
      const render = version.meta.check?.render
      write({
        verdict: 'artifact',
        type: artifact.type,
        name: artifact.name,
        bytes: version.meta.sizeBytes,
        contentFile,
        facts: item.facts,
        missing,
        check: version.meta.check ? { ok: version.meta.check.ok, status: render?.status, findings: render?.findings?.map(f => `${f.kind}: ${f.text}`).slice(0, 8), lint: version.meta.check.lint?.map(f => `${f.kind}: ${f.text}`).slice(0, 8), fixPass: render?.fixPass } : null,
        stateCards,
        pageErrors: pageErrors.map(e => String(e).slice(0, 200)),
        screenshots,
      })
      expect.soft(missing, `${item.id}: facts missing`).toEqual([])
      expect.soft(stateCards, `${item.id}: the viewer shows an error state`).toEqual([])
      expect.soft(pageErrors).toEqual([])
    } finally {
      done = true
      await proxy.close()
    }
  })
}
