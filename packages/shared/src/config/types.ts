/**
 * Config Types (Browser-safe)
 *
 * Pure type definitions for configuration.
 * Re-exports from @nexgile/core for compatibility.
 */

// Re-export all config types from core (single source of truth)
export type {
  Workspace,
  McpAuthType,
  AuthType,
  OAuthCredentials,
} from '@nexgile/core/types';

/**
 * Background running (desktop app): tray / menu-bar icon, launch at login and
 * scheduled automations while the window is closed.
 */
export interface BackgroundSettings {
  /** Closing the last window leaves the app running in the tray / menu bar, so schedules keep firing. */
  keepRunningInBackground: boolean;
  /** Start the app when the user signs in to the computer. */
  launchAtLogin: boolean;
  /** Scheduled (SchedulerTick) automations are paused app-wide. */
  schedulesPaused: boolean;
}

/** App-level network proxy configuration. */
export interface NetworkProxySettings {
  enabled: boolean;
  httpProxy?: string;
  httpsProxy?: string;
  noProxy?: string;
}
