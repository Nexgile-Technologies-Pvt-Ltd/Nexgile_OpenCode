/**
 * The steps of a setup that somebody handed to the signed-in person and that are open now (`GET /api/v1/me/setup-handovers`).
 * The tab asks when the person opens the page of such a step without the right to it (`OrgRoute`, `OrgSettingsPage`).
 */
import type { MySetupHandover, SetupHandoverStepName } from '@nexgile/platform-client'
import { serverNow } from '../server-clock'
import { PersonList, usePersonList, type PersonListState } from '../shell/person-list'
import { platform } from '../shell/platform'
import { sessionStore } from '../shell/session'

/** The tab's. */
export const setupHandovers = new PersonList<MySetupHandover>(async () => (await platform.call('setupHandovers.mine', {})).items, sessionStore)

export const useSetupHandovers = (ask: boolean): PersonListState<MySetupHandover> => usePersonList(ask, setupHandovers)

/** The open handover of one step of the organisation at `slug`. */
export function handoverOf(items: readonly MySetupHandover[], slug: string, step: SetupHandoverStepName | null, now = serverNow()): MySetupHandover | undefined {
  return items.find(item => item.slug === slug && item.step === step && Date.parse(item.expiresAt) > now)
}
