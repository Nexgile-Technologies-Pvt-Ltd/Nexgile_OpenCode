/**
 * The approved list for `${VAR}` expansion in MCP source config (issue #17), stored in config.json
 * as `mcpApprovedEnvVars: string[]`. When the key is absent the default list applies, so a fresh
 * install and an install that never touched the setting both get DEFAULT_MCP_APPROVED_ENV_VARS.
 */

import {
  DEFAULT_MCP_APPROVED_ENV_VARS,
  findInvalidApprovedEnvVars,
  normalizeApprovedEnvVarList,
  type McpApprovedEnvVarSettings,
} from '../mcp-env-expansion.ts';
import { loadStoredConfig, saveConfig } from './config-file.ts';

export type { McpApprovedEnvVarSettings };

/** The approved list in effect. */
export function getMcpApprovedEnvVars(): string[] {
  const stored = loadStoredConfig()?.mcpApprovedEnvVars;
  if (!Array.isArray(stored)) return [...DEFAULT_MCP_APPROVED_ENV_VARS];
  return normalizeApprovedEnvVarList(stored).filter((entry) => findInvalidApprovedEnvVars([entry]).length === 0);
}

export function getMcpApprovedEnvVarSettings(): McpApprovedEnvVarSettings {
  const stored = loadStoredConfig()?.mcpApprovedEnvVars;
  return {
    variables: getMcpApprovedEnvVars(),
    isDefault: !Array.isArray(stored),
    defaults: [...DEFAULT_MCP_APPROVED_ENV_VARS],
  };
}

/**
 * Save the approved list. `null` goes back to the default list. Throws (and saves nothing) when an
 * entry is invalid, naming each one. An empty list is allowed: nothing expands.
 */
export function setMcpApprovedEnvVars(variables: readonly string[] | null): McpApprovedEnvVarSettings {
  const config = loadStoredConfig();
  if (!config) throw new Error('App config is not initialized');

  if (variables === null) {
    delete config.mcpApprovedEnvVars;
  } else {
    if (!Array.isArray(variables)) throw new Error('The approved list must be an array of variable names');
    const normalized = normalizeApprovedEnvVarList(variables);
    const invalid = findInvalidApprovedEnvVars(normalized);
    if (invalid.length > 0) {
      const details = invalid.map((e) => `"${e.entry}": ${e.error}`).join('; ');
      throw new Error(`Invalid variable name${invalid.length > 1 ? 's' : ''}: ${details}`);
    }
    config.mcpApprovedEnvVars = normalized;
  }
  saveConfig(config);
  return getMcpApprovedEnvVarSettings();
}
