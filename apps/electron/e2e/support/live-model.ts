/**
 * Helpers for end-to-end runs against a real model (DeepSeek through `real-model-proxy`), shared by
 * the live acceptance suite and the Claude benchmark (ART-64).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect } from './fixtures'
import { setUpFakeModel } from './chat'
import { DEEPSEEK_MODEL, startRealModelProxy, type RealModelProxy } from './real-model-proxy'
import { currentWorkspace, type WorkspaceRef } from './artifacts'

/** Clicks Yes on any permission prompt, and answers the agent's questions, while a turn runs. */
export async function allowPrompts(window: Page, until: () => boolean): Promise<number> {
  let allowed = 0
  while (!until()) {
    // The agent may ask before it writes ("The agent has questions for you"): a person takes the
    // choices it recommends, or dismisses the questions when those leave one unanswered
    const submit = window.getByRole('button', { name: 'Submit answers', exact: true })
    if (await submit.isVisible().catch(() => false)) {
      if (await submit.isEnabled().catch(() => false)) await submit.click().catch(() => {})
      else await window.getByRole('button', { name: 'Dismiss', exact: true }).click().catch(() => {})
    }
    const allow = window.getByRole('button', { name: 'Yes', exact: true })
    if (await allow.isVisible().catch(() => false)) {
      await allow.click().catch(() => {})
      allowed++
    }
    await window.waitForTimeout(1500)
  }
  return allowed
}

/**
 * Waits until the chat's turn has ended: no Stop button, no questions from the agent and no
 * permission prompt for 5 seconds. A turn waiting on the person shows no Stop button, so the
 * Stop button alone ended the wait while the agent's questions were still open.
 */
export async function turnEnds(window: Page, timeout = 540_000): Promise<void> {
  await expect(window.getByRole('button', { name: /^Stop/ }).first()).toBeVisible({ timeout: 30_000 }).catch(() => {})
  const waiting = [
    window.getByRole('button', { name: /^Stop/ }),
    window.getByRole('button', { name: 'Submit answers', exact: true }),
    window.getByRole('button', { name: 'Yes', exact: true }),
  ]
  const deadline = Date.now() + timeout
  let quietSince = 0
  while (Date.now() < deadline) {
    const busy = (await Promise.all(waiting.map(l => l.count()))).some(n => n > 0)
    if (busy) quietSince = 0
    else if (!quietSince) quietSince = Date.now()
    else if (Date.now() - quietSince >= 5_000) return
    await window.waitForTimeout(1_000)
  }
  throw new Error(`the turn did not end within ${timeout / 1000} s`)
}

/** The page's visible text and rows, for the facts check. */
export function textOf(ws: WorkspaceRef, id: string, content: string): string {
  const rowsFile = join(ws.rootPath, 'artifacts', id, 'db.json')
  const rows = existsSync(rowsFile) ? readFileSync(rowsFile, 'utf8') : ''
  const dataDir = join(ws.rootPath, 'artifacts', id, 'data')
  const data = existsSync(dataDir) ? readdirSync(dataDir).map(f => { try { return readFileSync(join(dataDir, f), 'utf8') } catch { return '' } }).join(' ') : ''
  return `${content} ${rows} ${data}`
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;/g, "'")
    .replace(/\\u00a3/g, '£').replace(/\\u20ac/g, '€')
    .replace(/\s+/g, ' ')
}

/**
 * The facts the text does not show. Commas in numbers are optional, spaces do not count (a tile may set its unit in
 * a tag of its own: `3.2<small>%</small>`), and `a|b` is met by either.
 */
export function missingFacts(text: string, facts: string[]): string[] {
  const plain = (value: string) => value.replace(/(\d),(\d)/g, '$1$2').replace(/\s+/g, '').toLowerCase()
  const shown = plain(text)
  const shows = (f: string) => shown.includes(plain(f))
  return facts.filter(f => !f.split('|').some(shows))
}

export async function startLive(launch: () => Promise<{ app: ElectronApplication; window: Page; pageErrors: Error[] }>): Promise<{ app: ElectronApplication; window: Page; pageErrors: Error[]; proxy: RealModelProxy; ws: WorkspaceRef }> {
  const apiKey = process.env.DEEPSEEK_API_KEY!
  const proxy = await startRealModelProxy({ apiKey })
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 960) })
  await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
  const ws = await currentWorkspace(window)
  return { app, window, pageErrors, proxy, ws }
}

export const toolNames = (proxy: RealModelProxy) => proxy.toolCalls().map(c => c.name.replace(/^mcp__session__/, ''))
