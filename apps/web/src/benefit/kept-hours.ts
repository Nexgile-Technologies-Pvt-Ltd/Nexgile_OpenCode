/**
 * What stands in the two fields of the hours and was not saved (CTL-11). When the sign-in ends, or the page is loaded again, the tab gets another document,
 * and the values are there again. They wait in this tab for this person and this organisation, until they are saved, taken back, or the person signs out
 * (`KEPT_TYPING_PREFIX`). `shell/kept-typing.ts` keeps long texts only.
 */
import { KEPT_TYPING_PREFIX } from '../security/clear-browser-data'
import { steadyStorage, type WordStorage } from '../shell/steady-storage'
import type { HoursForm } from './model'

const keyOf = (userId: string, orgId: string): string => `${KEPT_TYPING_PREFIX}${userId}.benefit.${orgId}`

export function keepHours(userId: string, orgId: string, form: HoursForm | null, storage: WordStorage = steadyStorage('session')): void {
  if (form) storage.setItem(keyOf(userId, orgId), JSON.stringify(form))
  else storage.removeItem(keyOf(userId, orgId))
}

export function keptHours(userId: string, orgId: string, storage: WordStorage = steadyStorage('session')): HoursForm | null {
  try {
    const form = JSON.parse(storage.getItem(keyOf(userId, orgId)) ?? 'null') as Partial<HoursForm> | null
    return typeof form?.request === 'string' && typeof form.look === 'string' ? { request: form.request.slice(0, 20), look: form.look.slice(0, 20) } : null
  } catch {
    return null
  }
}
