/**
 * OPS-16's switches for the shared app (WEB-08): `cloud.terminal` and `cloud.browser_tool` as the tab's flags read them
 * for the workspace's organisation (`flags.org`, read again every 60 s while the workspace shows). The terminal and the
 * Browser panel then say they are turned off for now, and come back without a reload once the flag is on again. The
 * gateway's `FEATURE_DISABLED` and the runner stay the real control. `cloud.prompt_hints` (EVR-6) is off until the platform
 * said that it is on.
 */
import type { HostFeatureFlags } from '@/host/types'
import { flagsStore, useFlag, type FlagsStore } from '../shell/flags'

export function hostFeatureFlags(orgId: string, store: FlagsStore = flagsStore): HostFeatureFlags {
  return {
    useOn(key) {
      const isOn = useFlag(key, orgId, store)
      return key === 'cloud.prompt_hints' ? store.isSetOn(orgId, key) : isOn
    },
    async refresh(key) {
      await store.load(orgId)
      return key === 'cloud.prompt_hints' ? store.isSetOn(orgId, key) : store.isOn(orgId, key)
    },
  }
}
