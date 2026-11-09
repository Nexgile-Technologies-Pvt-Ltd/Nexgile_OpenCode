/**
 * Small app state kept in config: dismissed update version, deferred setup and server config.
 *
 * Split out of storage.ts (issue #90); storage.ts re-exports the public names.
 */

import { DEFAULT_SERVER_CONFIG, type ServerConfig } from '../server-config.ts';
import { randomUUID } from 'crypto';
import { loadStoredConfig, saveConfig } from './config-file.ts';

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

export function isSetupDeferred(): boolean {
  return loadStoredConfig()?.setupDeferred === true;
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

/**
 * Get the current server configuration.
 * Returns defaults if not yet configured.
 */
export function getServerConfig(): ServerConfig {
  const config = loadStoredConfig();
  return config?.serverConfig ?? { ...DEFAULT_SERVER_CONFIG };
}

/**
 * Persist server configuration.
 * Auto-generates a stable auth token on first enable if none exists.
 */
export function setServerConfig(serverConfig: ServerConfig): void {
  const config = loadStoredConfig();
  if (!config) return;

  // Generate a stable token when first enabled (or if token is missing)
  if (serverConfig.enabled && !serverConfig.token) {
    serverConfig.token = randomUUID();
  }

  config.serverConfig = serverConfig;
  saveConfig(config);
}
