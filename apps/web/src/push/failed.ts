/** A change on the page of the notifications that was taken back (EVR-1), said in the corner of the page; the toast library loads with the first one. */
import { i18n } from '@nexgile/shared/i18n'
import { lastWords, wasMaybeDone } from '../shell/errors'

const FAILED = { save: 'web.notifications.preferences.saveFailed', end: 'web.notifications.push.devices.endFailed' } as const

export function sayFailed(kind: keyof typeof FAILED, error: unknown): void {
  const key = wasMaybeDone(error) ? lastWords(error).key : FAILED[kind]
  void import('@/lib/host-toast').then(({ toast }) => toast.error(i18n.t(key)), () => undefined)
}
