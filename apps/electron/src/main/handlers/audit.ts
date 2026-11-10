/**
 * Settings → Enterprise → Audit export (#81): asks where to save, then writes the audit
 * record of sessions and tool calls. Electron-only because it shows native file dialogs.
 */

import type { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { AuditExportOptions, AuditExportResult, AuditVerifyResult } from '@nexgile/shared/audit/types'
import type { HandlerDeps } from './handler-deps'
import { userFolderPath } from '../user-folders'

export const GUI_HANDLED_CHANNELS = [
  RPC_CHANNELS.audit.EXPORT,
  RPC_CHANNELS.audit.VERIFY,
] as const

// Electron is loaded when a handler runs, not when this module loads (tests import the module
// with a stubbed electron).
async function parentWindow(deps: HandlerDeps, webContentsId: number | null | undefined): Promise<BrowserWindow | undefined> {
  const { BrowserWindow } = await import('electron')
  return (webContentsId != null ? deps.windowManager?.getWindowByWebContentsId(webContentsId) : undefined)
    ?? BrowserWindow.getFocusedWindow()
    ?? BrowserWindow.getAllWindows()[0]
}

function defaultFileName(format: 'jsonl' | 'csv'): string {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  return `nexgile-audit-${stamp}.${format}`
}

export function registerAuditGuiHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.audit.EXPORT, async (ctx, options: AuditExportOptions): Promise<AuditExportResult> => {
    const format = options.format === 'csv' ? 'csv' : 'jsonl'
    const { app, dialog } = await import('electron')
    const win = await parentWindow(deps, ctx.webContentsId)
    const saveOptions: Electron.SaveDialogOptions = {
      title: 'Export audit record',
      defaultPath: join(userFolderPath(app, 'documents'), defaultFileName(format)),
      filters: format === 'csv'
        ? [{ name: 'CSV', extensions: ['csv'] }]
        : [{ name: 'JSON Lines', extensions: ['jsonl'] }],
    }
    const choice = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions)
    if (choice.canceled || !choice.filePath) return { canceled: true }

    // Sessions are saved in the background: write pending changes first so the record is current
    await deps.sessionManager?.flushAllSessions?.()

    const [{ writeAuditExport }, { getWorkspaces, CONFIG_DIR }] = await Promise.all([
      import('@nexgile/shared/audit'),
      import('@nexgile/shared/config/storage'),
    ])
    const { getAppVersion } = await import('@nexgile/shared/version')
    const account = await currentAccount()
    return writeAuditExport(choice.filePath, {
      workspaces: getWorkspaces(),
      privilegedActionsLog: join(CONFIG_DIR, 'logs', 'privileged-actions.jsonl'),
      app: { name: 'Nexgile Code', version: getAppVersion() },
      ...(account ? { account } : {}),
    }, { ...options, format })
  })

  server.handle(RPC_CHANNELS.audit.VERIFY, async (ctx): Promise<AuditVerifyResult> => {
    const { dialog } = await import('electron')
    const win = await parentWindow(deps, ctx.webContentsId)
    const openOptions: Electron.OpenDialogOptions = {
      title: 'Verify audit record',
      properties: ['openFile'],
      filters: [{ name: 'JSON Lines', extensions: ['jsonl'] }],
    }
    const choice = win ? await dialog.showOpenDialog(win, openOptions) : await dialog.showOpenDialog(openOptions)
    const filePath = choice.filePaths[0]
    if (choice.canceled || !filePath) return { canceled: true, ok: false, records: 0 }
    const { verifyAuditFile } = await import('@nexgile/shared/audit')
    try {
      return await verifyAuditFile(filePath)
    } catch (error) {
      return { filePath, ok: false, records: 0, couldNotCheck: true, error: error instanceof Error ? error.message : String(error) }
    }
  })
}

/** The signed-in Nexgile account (#82), recorded in the export header. */
async function currentAccount(): Promise<{ id: string; email?: string } | undefined> {
  const { nexgileAccount } = await import('@nexgile/server-core/account')
  await nexgileAccount().getStatus()
  return nexgileAccount().signedInAccount()
}
