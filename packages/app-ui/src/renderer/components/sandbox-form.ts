import type { SandboxSettingsView } from '../../shared/types'

/**
 * What Settings > App > Sandbox says about an allow-list of the person's own in the cloud (#1255).
 *
 * There such a list can only narrow the workspace's. A Save tells once which entries were not added; this is what
 * stays under the field, also when the page is opened later: the entries of the person's list that the workspace's
 * does not allow (`notInEffect`), that commands have no network when none is left (`noNetwork`), and whether there
 * is a workspace list to go back to (`canUseWorkspaceList`). The desktop answers none of the fields this reads, so
 * nothing is said there.
 */
export interface SandboxFormState {
  /** The person's entries the workspace's list does not allow. */
  notInEffect: string[]
  /** Limited, with a list of the person's own of which nothing is in effect: commands reach no host. */
  noNetwork: boolean
  /** A list of the person's own is stored where the workspace has one to go back to. */
  canUseWorkspaceList: boolean
}

export function sandboxFormState(settings: SandboxSettingsView): SandboxFormState {
  const ownList = settings.locked === true && settings.ownList === true
  return {
    notInEffect: ownList ? settings.notInEffect ?? [] : [],
    noNetwork: ownList && settings.network === 'limited' && settings.allowedDomains.length === 0,
    canUseWorkspaceList: ownList,
  }
}
