/**
 * Why a file could not be read or written, in words for people (#1123). The runner answers with Node's own error
 * (`ENOENT: no such file or directory, stat '/data/…'`), the connection with its channel (`Not connected (channel:
 * workbench:readTextFile)`); anything else is shown as it came.
 */
import type { TFunction } from 'i18next'
import { ipcErrorMessage } from './ipc-error'

/** The client's errors for a connection that dropped or is not there (`packages/server-core/src/transport/client.ts`). */
export function isConnectionLoss(error: unknown): boolean {
  return /^(?:Connection lost\b|Not connected \(channel: |WebSocket error during connection setup\b|Connection timeout after )/.test(ipcErrorMessage(error))
}

export function fileErrorText(t: TFunction, error: unknown, path: string): string {
  if (isConnectionLoss(error)) return t('workbench.fileError.connection')
  const message = ipcErrorMessage(error)
  if (/\bENOENT: no such file or directory\b/.test(message)) return t('preview.fileMissing.at', { path })
  if (/\b(?:EACCES|EPERM): /.test(message)) return t('workbench.fileError.notAllowed', { path })
  if (/\bENOSPC: /.test(message)) return t('workbench.fileError.diskFull')
  return message
}
