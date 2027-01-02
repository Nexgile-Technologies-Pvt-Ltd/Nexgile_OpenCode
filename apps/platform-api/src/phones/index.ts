/**
 * Phones for the apps of an organisation (MCH-8, docs/cloud/phone-apps.md), as the platform has them: whether a person has accepted the licence of the Android
 * tools, told to each runner at its start and with every heartbeat. What runs is in the runner alone (apps/cloud-runner/src/phone).
 */
import type { OrgTx } from '@nexgile/db'
import { PHONES_FLAG } from '@nexgile/platform-client'
import type { RunnerPhones } from '@nexgile/platform-client/internal'
import { isLicenceAccepted } from './store.ts'

/** For the runner control service: absent while the organisation has no phones. */
export function phonesOffer(flags: { isEnabled(flag: typeof PHONES_FLAG, about: { orgId: string }): boolean }): (tx: OrgTx) => Promise<RunnerPhones | undefined> {
  return async (tx) => (flags.isEnabled(PHONES_FLAG, { orgId: tx.orgId }) ? { licenceAccepted: await isLicenceAccepted(tx) } : undefined)
}
