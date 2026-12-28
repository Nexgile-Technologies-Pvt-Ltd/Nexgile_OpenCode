/**
 * Small app state kept in config: dismissed update version and deferred setup.
 *
 * Split out of storage.ts (issue #90); storage.ts re-exports the public names.
 */

import { loadStoredConfig, saveConfig } from './config-file.ts';
import { getRuntimeManagedSettings } from '../../managed-settings/runtime.ts';
import type { UpdateChannel } from '../../managed-settings/types.ts';

// ============================================
// Auto-Update Dismissed Version
// ============================================

/**
 * Get the dismissed update version.
 * Returns null if no version is dismissed.
 */
export function getDismissedUpdateVersion(): string | null {
  const config = loadStoredConfig();
  return config?.dismissedUpdateVersion ?? null;
}

/**
 * Set the dismissed update version.
 * Pass the version string to dismiss notifications for that version.
 */
export function setDismissedUpdateVersion(version: string): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.dismissedUpdateVersion = version;
  saveConfig(config);
}

/**
 * Clear the dismissed update version.
 * Call this when a new version is released (or on successful update).
 */
export function clearDismissedUpdateVersion(): void {
  const config = loadStoredConfig();
  if (!config) return;
  delete config.dismissedUpdateVersion;
  saveConfig(config);
}

// ============================================
// Last launched version (first launch after an update)
// ============================================

/** App version recorded at the previous launch, or null on a first launch. */
export function getLastLaunchedVersion(): string | null {
  return loadStoredConfig()?.lastLaunchedVersion ?? null;
}

/** Record the running app version. No-op until the config file exists. */
export function setLastLaunchedVersion(version: string): void {
  const config = loadStoredConfig();
  if (!config || config.lastLaunchedVersion === version) return;
  config.lastLaunchedVersion = version;
  saveConfig(config);
}

// ============================================
// Auto-Update Hold (after installing an earlier version)
// ============================================

/**
 * Release the app must not update back to automatically. Set when the user
 * installs an earlier version, so the launch check doesn't undo the downgrade.
 * A newer release than this one, or a manual "Check Now", updates as usual.
 */
export function getUpdateHoldVersion(): string | null {
  const config = loadStoredConfig();
  return config?.updateHoldVersion ?? null;
}

export function setUpdateHoldVersion(version: string): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.updateHoldVersion = version;
  saveConfig(config);
}

export function clearUpdateHoldVersion(): void {
  const config = loadStoredConfig();
  if (!config || config.updateHoldVersion === undefined) return;
  delete config.updateHoldVersion;
  saveConfig(config);
}

// ============================================
// Setup Deferred (user skipped onboarding)
// ============================================

/**
 * Whether onboarding was put off ("Setup later"). The app has no "Setup later" any more (it needs a
 * connection to work, so an older choice no longer opens it without one); only end-to-end runs
 * (`NEXGILE_E2E=1`) still put it off, to open the app with no connection.
 */
export function isSetupDeferred(): boolean {
  return process.env.NEXGILE_E2E === '1' && loadStoredConfig()?.setupDeferred === true;
}

export function setSetupDeferred(deferred: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  if (deferred) {
    config.setupDeferred = true;
  } else {
    delete config.setupDeferred;
  }
  saveConfig(config);
}

// ============================================
// Update channel (issue #79)
// ============================================

export interface UpdateChannelState {
  /** The channel the app follows. */
  channel: UpdateChannel;
  /** True when the organization's managed settings set it (the user cannot change it). */
  managed: boolean;
  /** True when the organization installs the versions itself: the app follows no channel (`appUpdates: off`). */
  updatesOff: boolean;
}

/** The update channel in force: the managed setting, else the user's choice, else stable. */
export function getUpdateChannelState(): UpdateChannelState {
  const { updateChannel: managed, appUpdates } = getRuntimeManagedSettings();
  const updatesOff = appUpdates === 'off';
  if (managed) return { channel: managed, managed: true, updatesOff };
  const stored = loadStoredConfig()?.updateChannel;
  return { channel: stored === 'beta' ? 'beta' : 'stable', managed: false, updatesOff };
}

export function getUpdateChannel(): UpdateChannel {
  return getUpdateChannelState().channel;
}

/** Save the user's update channel. Refused while the organization manages it. */
export function setUpdateChannel(channel: UpdateChannel): void {
  if (channel !== 'stable' && channel !== 'beta') throw new Error(`Unknown update channel: ${String(channel)}`);
  if (getRuntimeManagedSettings().updateChannel) {
    throw new Error('The update channel is managed by your organisation.');
  }
  const config = loadStoredConfig();
  if (!config) return;
  if (channel === 'stable') delete config.updateChannel;
  else config.updateChannel = channel;
  saveConfig(config);
}
