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

/** Clicks Allow on any permission prompt while a turn runs. */
export async function allowPrompts(window: Page, until: () => boolean): Promise<number> {
  let allowed = 0
  while (!until()) {
    const allow = window.getByRole('button', { name: 'Allow', exact: true })
    if (await allow.isVisible().catch(() => false)) {
      await allow.click().catch(() => {})
      allowed++
    }
    await window.waitForTimeout(1500)
  }
  return allowed
}

/** Waits until the chat's turn has ended (no Stop button for a while). */
export async function turnEnds(window: Page, timeout = 540_000): Promise<void> {
  await expect(window.getByRole('button', { name: /^Stop/ }).first()).toBeVisible({ timeout: 30_000 }).catch(() => {})
  await expect(window.getByRole('button', { name: /^Stop/ })).toHaveCount(0, { timeout })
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

export function missingFacts(text: string, facts: string[]): string[] {
  const plain = text.replace(/(\d),(\d)/g, '$1$2').toLowerCase()
  return facts.filter(f => !text.includes(f) && !plain.includes(f.replace(/(\d),(\d)/g, '$1$2').toLowerCase()))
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
