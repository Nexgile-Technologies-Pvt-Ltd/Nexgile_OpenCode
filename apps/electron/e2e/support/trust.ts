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

/**
 * Approve a folder's project hooks as they are on disk, as the user does with **Approve** in
 * "Review hooks" (MSH-15). Project hooks run only once approved, even in a trusted folder, so tests
 * that write hook files by hand approve them afterwards (and again after changing them).
 */
export async function approveProjectHooks(window: Page, path: string): Promise<void> {
  await window.evaluate(async (folder) => {
    const api = (globalThis as unknown as {
      electronAPI: {
        getWorkspaces(): Promise<Array<{ id: string }>>
        approveHooks(workspaceId: string, workingDirectory?: string): Promise<unknown>
      }
    }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.approveHooks(workspace!.id, folder)
  }, path)
}
