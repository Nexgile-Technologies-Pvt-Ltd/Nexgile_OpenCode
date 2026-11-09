/**
 * OpenTelemetry export settings (issue #80), saved in config.json under `openTelemetry`.
 */

import { normalizeOpenTelemetrySettings, type OpenTelemetrySettings } from '../../telemetry/otlp/config.ts';
import { loadStoredConfig, saveConfig } from './config-file.ts';

export function getOpenTelemetrySettings(): OpenTelemetrySettings | undefined {
  return loadStoredConfig()?.openTelemetry;
}

/** Persist the settings; the key is removed when export is off and nothing else is set. */
export function setOpenTelemetrySettings(settings: OpenTelemetrySettings): void {
  const config = loadStoredConfig();
  if (!config) return;
  const normalized = normalizeOpenTelemetrySettings(settings);
  if (!normalized.enabled && !normalized.endpoint && !normalized.headers && !normalized.includeContent && !normalized.resourceAttributes) {
    delete config.openTelemetry;
  } else {
    config.openTelemetry = normalized;
  }
  saveConfig(config);
}
