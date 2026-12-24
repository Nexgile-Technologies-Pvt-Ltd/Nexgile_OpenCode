import type { TFunction } from 'i18next'
import { wasStopped } from '@nexgile/shared/dev-servers/exit-code'

/** How a program in a terminal ended: "Stopped", or its exit code. */
export function endText(t: TFunction, exitCode: number | null): string {
  return wasStopped(exitCode) ? t('terminal.stopped') : t('terminal.exited', { code: exitCode ?? '?' })
}
