/**
 * Trust a project folder as the user does in Settings > Trusted folders (issue #15). Project hook
 * files, steering files and AGENTS.md load only from trusted folders, so tests that put them in a
 * temporary project must trust it first.
 */
import type { Page } from '@playwright/test'

export async function trustFolder(window: Page, path: string): Promise<void> {
  await window.evaluate(async (folder) => {
    await (globalThis as unknown as { electronAPI: { addTrustedFolder(p: string): Promise<unknown> } }).electronAPI.addTrustedFolder(folder)
  }, path)
}
