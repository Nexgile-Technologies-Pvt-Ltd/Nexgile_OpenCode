/**
 * What a person sees when a chat could not be made: the reason, for example that a cloud workspace's disk is full. The
 * places that make one without waiting for it (New, the board, the editor's selection) said nothing before.
 */
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { ipcErrorMessage } from './ipc-error'

export function showChatNotStarted(t: TFunction, error: unknown): void {
  console.error('[Chat] Could not start a chat:', error)
  toast.error(t('toast.couldNotStartChat'), { description: ipcErrorMessage(error) })
}
