/**
 * What stands in the two fields of the hours and was not saved (CTL-11). When the sign-in ends, or the page is loaded again, the tab gets another document,
 * and the values are there again. They wait in this tab for this person and this organisation, until they are saved, taken back, or the person signs out
 * (`KEPT_TYPING_PREFIX`). `shell/kept-typing.ts` keeps long texts only.
 *
 * What the person saw while they typed waits with them. Without it, whatever somebody else saved meanwhile would pass for seen, and the next press on Save
 * would overwrite it without a word.
 */
import { BenefitSettings } from '@nexgile/platform-client'
import { KEPT_TYPING_PREFIX } from '../security/clear-browser-data'
import { steadyStorage, type WordStorage } from '../shell/steady-storage'
import type { HoursForm } from './model'

const keyOf = (userId: string, orgId: string): string => `${KEPT_TYPING_PREFIX}${userId}.benefit.${orgId}`

export interface KeptHours { form: HoursForm; seen: BenefitSettings }

export function keepHours(userId: string, orgId: string, kept: KeptHours | null, storage: WordStorage = steadyStorage('session')): void {
  if (kept) storage.setItem(keyOf(userId, orgId), JSON.stringify(kept))
  else storage.removeItem(keyOf(userId, orgId))
}

export function keptHours(userId: string, orgId: string, storage: WordStorage = steadyStorage('session')): KeptHours | null {
  try {
    const { form, seen } = JSON.parse(storage.getItem(keyOf(userId, orgId)) ?? '{}') as { form?: Partial<HoursForm>; seen?: unknown }
    const settings = BenefitSettings.safeParse(seen)
    if (typeof form?.request !== 'string' || typeof form.look !== 'string' || !settings.success) return null
    return { form: { request: form.request.slice(0, 20), look: form.look.slice(0, 20) }, seen: settings.data }
  } catch {
    return null
  }
}
