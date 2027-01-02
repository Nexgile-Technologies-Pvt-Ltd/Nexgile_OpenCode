/**
 * Why a file could not be read or written, in words for people (#1123). The runner answers with Node's own error
 * (`ENOENT: no such file or directory, stat '/data/…'`), the connection with its channel (`Not connected (channel:
 * workbench:readTextFile)`); anything else is shown as it came.
 */
import type { TFunction } from 'i18next'
import { ipcErrorMessage } from './ipc-error'

/** The client's errors for a connection that dropped or is not there (`packages/server-core/src/transport/client.ts`). */
export function isConnectionLoss(error: unknown): boolean {
  if (error instanceof Error && (error as { connectionLoss?: unknown }).connectionLoss === true) return true
  // A call while there is no connection fails with the close's own reason ("offline", or none): its code says what it was
  const code = error instanceof Error ? (error as { code?: unknown }).code : undefined
  if (typeof code === 'string' && /^WS_(?:ERROR|CLOSE_(?:1001|1006|4001))$/.test(code)) return true
  return /^(?:Connection lost\b|Not connected \(channel: |WebSocket error during connection setup\b|Connection timeout after )/.test(ipcErrorMessage(error))
}

/**
 * Whether what was asked for never left: the connection was not there when it was to be sent. False for a call that was
 * under way when the connection dropped, which the other side may have taken.
 */
export function isNeverSent(error: unknown): boolean {
  if (!isConnectionLoss(error)) return false
  const known = error as { connectionLoss?: boolean; neverSent?: boolean }
  if (known.connectionLoss) return known.neverSent === true
  const message = ipcErrorMessage(error)
  return message === 'Connection lost before handshake' || !message.startsWith('Connection lost')
}

/**
 * Gives a connection's error words for people. Many screens show the message of the error they got under what they
 * could not do, and "WebSocket error during connection setup" tells nobody that trying again is all there is to do.
 * `isConnectionLoss` and `isNeverSent` still know the error afterwards.
 */
export function wordConnectionLoss(error: unknown, message: string): void {
  if (!(error instanceof Error) || !isConnectionLoss(error)) return
  Object.assign(error, { neverSent: isNeverSent(error), connectionLoss: true, message })
}

const IS_FULL_DISK = /\b(?:ENOSPC|EDQUOT): /

/** The same for a disk without room: "ENOSPC: no space left on device, mkdir '/data/…'" names a folder that no person knows. */
export function wordFullDisk(error: unknown, message: string): void {
  if (error instanceof Error && IS_FULL_DISK.test(error.message)) error.message = message
}

export function fileErrorText(t: TFunction, error: unknown, path: string): string {
  if (isConnectionLoss(error)) return t('workbench.fileError.connection')
  const message = ipcErrorMessage(error)
  if (/\bENOENT: no such file or directory\b/.test(message)) return t('preview.fileMissing.at', { path })
  if (/\b(?:EACCES|EPERM): /.test(message)) return t('workbench.fileError.notAllowed', { path })
  if (IS_FULL_DISK.test(message)) return t('workbench.fileError.diskFull')
  return message
}
