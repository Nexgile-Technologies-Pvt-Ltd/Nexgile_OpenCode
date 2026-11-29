/**
 * The page's own confirmation dialog (ConfirmDialogHost registers it). The web client offers the
 * server no capabilities yet (`clientCapabilities: []`), so nothing asks it; WEB-02 answers the
 * server's confirmations with the handler kept here.
 */
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { WebHostMethods } from './types'

type ConfirmDialogHandler = Parameters<NonNullable<ElectronAPI['setConfirmDialogHandler']>>[0]

export function confirmDialogMethods(): { methods: WebHostMethods; current(): ConfirmDialogHandler } {
  let handler: ConfirmDialogHandler = null
  return {
    methods: () => ({
      setConfirmDialogHandler: next => {
        handler = next
      },
    }),
    current: () => handler,
  }
}
