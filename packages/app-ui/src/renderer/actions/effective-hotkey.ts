/**
 * Which keys run an action (WEB-12 step 6): the person's own binding from keybindings.json, else the host's default
 * (FND-03's `hotkeyDefaults`: a browser keeps some keys for itself, so the web host moves those actions to others),
 * else the action's `defaultHotkey`. The registry's `getHotkey`, its keydown matcher, Settings > Shortcuts ("Default:
 * …", reset) and the composer's keycaps all read these, so they agree. The desktop host gives no defaults: every
 * action keeps its `defaultHotkey`, as before.
 */
import { peekAppHost } from '../host'
import { actions, type ActionId } from './definitions'
import type { ActionOverrides } from './registry'

/** The installed host's default shortcuts; none before a host is installed (tests, the playground) */
export function hostHotkeyDefaults(): ActionOverrides | undefined {
  return peekAppHost()?.hotkeyDefaults
}

/** The action's default here: the host's when it has one (null: no shortcut), else the action's own. */
export function defaultHotkeyOf(actionId: ActionId, hostDefaults: ActionOverrides | undefined = hostHotkeyDefaults()): string | null {
  if (hostDefaults && actionId in hostDefaults) return hostDefaults[actionId] ?? null
  return actions[actionId].defaultHotkey
}

/** The keys that run the action now: the person's override, then the host's default, then the action's own. */
export function effectiveHotkey(actionId: ActionId, overrides: ActionOverrides, hostDefaults: ActionOverrides | undefined = hostHotkeyDefaults()): string | null {
  if (actionId in overrides) return overrides[actionId] ?? null
  return defaultHotkeyOf(actionId, hostDefaults)
}
