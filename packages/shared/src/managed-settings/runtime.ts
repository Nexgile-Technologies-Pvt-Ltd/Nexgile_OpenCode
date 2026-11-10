/**
 * Browser-safe access to the managed settings in force, for modules that the
 * renderer also bundles (they cannot import the Node loader).
 *
 * In the main process the loader (`loader.ts`) registers itself as the
 * provider when it is first imported; until then, and in the renderer, the
 * provider returns no managed settings. The renderer gets the real state over
 * RPC (`managedSettings:get`) and passes it to the matchers itself.
 */

import type { ManagedSettings } from './types.ts';

let provider: () => ManagedSettings = () => ({});

export function setManagedSettingsProvider(fn: () => ManagedSettings): void {
  provider = fn;
}

/** The enforced managed settings, or `{}` where no loader is registered. */
export function getRuntimeManagedSettings(): ManagedSettings {
  try {
    return provider();
  } catch {
    return {};
  }
}
