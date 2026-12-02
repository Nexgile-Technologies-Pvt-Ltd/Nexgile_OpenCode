/**
 * Reading and changing LLM connections, the default connection and the default thinking level.
 *
 * Split out of storage.ts (issue #90); storage.ts re-exports the public names.
 */

import { getCredentialManager, registerLlmCredentialSlugResolver } from '../../credentials/index.ts';
import type { CredentialType } from '../../credentials/types.ts';
import { loadWorkspaceConfig, saveWorkspaceConfig } from '../../workspaces/storage.ts';
import { debug } from '../../utils/debug.ts';
import type { ThinkingLevel } from '../../agent/thinking-levels.ts';
import { normalizeThinkingLevel } from '../../agent/thinking-levels.ts';
import type { LlmConnection } from '../llm-connections.ts';
import { isOrgConnectionSlug } from '../org-ai-connections.ts';
import { loadConfigDefaults, loadStoredConfig, saveConfig } from './config-file.ts';
import { getWorkspaces } from './workspaces.ts';
import { modelSetEquals, ensureDefaultLlmConnection } from './llm-connection-migrations.ts';
import {
  ProfileError,
  canDeleteProfile,
  normalizeProfileModelSettings,
  uniqueProfileSlug,
  validateProfileName,
  type ProfileErrorCode,
} from '../profile-settings.ts';

/**
 * The slug whose credentials a connection uses: the profile it shares a sign-in
 * with (`credentialsFrom`, PRV-03) while that profile exists, else its own.
 */
export function resolveLlmCredentialSlug(slug: string): string {
  const connections = getLlmConnections();
  const connection = connections.find(c => c.slug === slug);
  const owner = connection?.credentialsFrom;
  if (!owner || owner === slug) return slug;
  return connections.some(c => c.slug === owner) ? owner : slug;
}

registerLlmCredentialSlugResolver(resolveLlmCredentialSlug);

/**
 * Get all LLM connections.
 * Returns only user-added connections (no auto-populated built-ins).
 *
 * Note: This function is read-only and never modifies config.
 * Call migrateLegacyLlmConnectionsConfig() on app startup to handle migration.
 */
export function getLlmConnections(): LlmConnection[] {
  const config = loadStoredConfig();
  if (!config) return [];

  // Return empty array if not migrated yet - caller should call migration on startup
  return config.llmConnections || [];
}

/**
 * Get a specific LLM connection by slug.
 * @param slug - Connection slug
 * @returns Connection or null if not found
 */
export function getLlmConnection(slug: string): LlmConnection | null {
  const connections = getLlmConnections();
  return connections.find(c => c.slug === slug) || null;
}

/**
 * Add a new LLM connection.
 * @param connection - Connection to add (slug must be unique)
 * @returns true if added, false if slug already exists
 */
export function addLlmConnection(connection: LlmConnection): boolean {
  const config = loadStoredConfig();
  if (!config) return false;

  // Initialize array if not yet migrated (safe default for write operations)
  if (!config.llmConnections) {
    config.llmConnections = [];
  }

  // Check for duplicate slug
  if (config.llmConnections.some(c => c.slug === connection.slug)) {
    return false;
  }

  // Add connection with timestamp. Model settings are stored only when valid (PRV-03).
  const { modelSettings, ...rest } = connection;
  const normalizedSettings = normalizeProfileModelSettings(modelSettings);
  config.llmConnections.push({
    ...rest,
    ...(normalizedSettings ? { modelSettings: normalizedSettings } : {}),
    createdAt: connection.createdAt || Date.now(),
  });

  // Ensure default is set after adding first connection
  ensureDefaultLlmConnection(config);

  saveConfig(config);
  return true;
}

/**
 * Update an existing LLM connection.
 * @param slug - Connection slug to update
 * @param updates - Partial updates to apply (slug is ignored)
 * @returns true if updated, false if not found
 */
export function updateLlmConnection(slug: string, updates: Partial<Omit<LlmConnection, 'slug'>>): boolean {
  const config = loadStoredConfig();
  if (!config) return false;

  // No connections means nothing to update
  if (!config.llmConnections || config.llmConnections.length === 0) {
    return false;
  }

  const connections = config.llmConnections;
  const index = connections.findIndex(c => c.slug === slug);
  if (index === -1) return false;

  const existing = connections[index]!;
  const toModelIds = (models?: Array<{ id: string } | string>): string[] =>
    (models ?? []).map(m => typeof m === 'string' ? m : m.id);

  connections[index] = {
    // Preserve required fields from existing
    slug: existing.slug,
    name: updates.name ?? existing.name,
    providerType: updates.providerType ?? existing.providerType,
    type: updates.type ?? existing.type, // Legacy field
    authType: updates.authType ?? existing.authType,
    createdAt: updates.createdAt ?? existing.createdAt,
    // Optional fields from updates or existing
    baseUrl: updates.baseUrl !== undefined ? updates.baseUrl : existing.baseUrl,
    models: updates.models !== undefined ? updates.models : existing.models,
    defaultModel: updates.defaultModel !== undefined ? updates.defaultModel : existing.defaultModel,
    modelSelectionMode: updates.modelSelectionMode !== undefined ? updates.modelSelectionMode : existing.modelSelectionMode,
    // Pi auth provider
    piAuthProvider: updates.piAuthProvider !== undefined ? updates.piAuthProvider : existing.piAuthProvider,
    // Custom endpoint protocol (Anthropic/OpenAI compatible)
    customEndpoint: updates.customEndpoint !== undefined ? updates.customEndpoint : existing.customEndpoint,
    // Mid-stream send behavior (steer vs queue) — read via resolveMidStreamBehavior()
    midStreamBehavior: updates.midStreamBehavior !== undefined ? updates.midStreamBehavior : existing.midStreamBehavior,
    // Configuration profile (PRV-03). `in` so a caller can clear them; a missing key keeps them.
    modelSettings: 'modelSettings' in updates ? normalizeProfileModelSettings(updates.modelSettings) : existing.modelSettings,
    credentialsFrom: 'credentialsFrom' in updates ? (updates.credentialsFrom || undefined) : existing.credentialsFrom,
    // Provider preset (PRV-01) and its settings. `in` so switching provider can clear them.
    providerPreset: 'providerPreset' in updates ? (updates.providerPreset || undefined) : existing.providerPreset,
    vertex: 'vertex' in updates ? updates.vertex : existing.vertex,
    foundry: 'foundry' in updates ? updates.foundry : existing.foundry,
    // Provider-specific options (PRV-02). `in` so a save can clear them.
    providerOptions: 'providerOptions' in updates ? updates.providerOptions : existing.providerOptions,
    credentialsPath: 'credentialsPath' in updates ? (updates.credentialsPath || undefined) : existing.credentialsPath,
    // Resolved Anthropic OAuth identity (issue #838) — preserved across unrelated saves
    oauthAccountUuid: updates.oauthAccountUuid !== undefined ? updates.oauthAccountUuid : existing.oauthAccountUuid,
    oauthAccountEmail: updates.oauthAccountEmail !== undefined ? updates.oauthAccountEmail : existing.oauthAccountEmail,
    oauthOrganizationUuid: updates.oauthOrganizationUuid !== undefined ? updates.oauthOrganizationUuid : existing.oauthOrganizationUuid,
    oauthOrganizationName: updates.oauthOrganizationName !== undefined ? updates.oauthOrganizationName : existing.oauthOrganizationName,
    oauthProfileVerifiedAt: updates.oauthProfileVerifiedAt !== undefined ? updates.oauthProfileVerifiedAt : existing.oauthProfileVerifiedAt,
    // Timestamps
    lastUsedAt: updates.lastUsedAt !== undefined ? updates.lastUsedAt : existing.lastUsedAt,
  };

  const updated = connections[index]!;
  // Optional keys left undefined by the allowlist above are dropped, so a save
  // never adds `"modelSettings": undefined`-style noise or changes old files.
  for (const key of Object.keys(updated) as Array<keyof LlmConnection>) {
    if (updated[key] === undefined) delete updated[key];
  }
  if (updated.providerType === 'pi') {
    const beforeModelIds = toModelIds(existing.models);
    const afterModelIds = toModelIds(updated.models);
    const changed =
      existing.defaultModel !== updated.defaultModel ||
      existing.modelSelectionMode !== updated.modelSelectionMode ||
      !modelSetEquals(beforeModelIds, afterModelIds);

    if (changed) {
      const stack = (new Error().stack ?? '').split('\n').slice(2, 7).map(s => s.trim());
      debug('[storage] updateLlmConnection(pi) changed', {
        slug,
        before: {
          mode: existing.modelSelectionMode,
          defaultModel: existing.defaultModel,
          modelCount: beforeModelIds.length,
          modelsFirst5: beforeModelIds.slice(0, 5),
        },
        after: {
          mode: updated.modelSelectionMode,
          defaultModel: updated.defaultModel,
          modelCount: afterModelIds.length,
          modelsFirst5: afterModelIds.slice(0, 5),
        },
        updates: {
          keys: Object.keys(updates),
          defaultModel: updates.defaultModel,
          modelSelectionMode: updates.modelSelectionMode,
          modelsCount: Array.isArray(updates.models) ? updates.models.length : undefined,
        },
        stack,
      });
    }
  }

  saveConfig(config);
  return true;
}

/**
 * Delete an LLM connection.
 * The only connection is never deleted ("Cannot delete the only profile", PRV-03):
 * use {@link deleteLlmProfile} to learn why a delete was refused and to keep
 * profiles that share this connection's sign-in working.
 * @param slug - Connection slug to delete
 * @returns true if deleted, false if not found or it is the only one
 */
export function deleteLlmConnection(slug: string): boolean {
  const config = loadStoredConfig();
  if (!config) return false;

  // No connections means nothing to delete
  if (!config.llmConnections || config.llmConnections.length === 0) {
    return false;
  }

  const connections = config.llmConnections;
  const index = connections.findIndex(c => c.slug === slug);
  if (index === -1) return false;
  if (!canDeleteProfile(connections)) return false;

  connections.splice(index, 1);
  if (config.lastSessionChoice?.llmConnection === slug) config.lastSessionChoice = undefined;

  // If deleted connection was the default, reset to first remaining or clear
  if (config.defaultLlmConnection === slug) {
    config.defaultLlmConnection = connections.length > 0 ? connections[0]!.slug : undefined;
  }

  saveConfig(config);

  // Clean up workspace references to the deleted connection (non-blocking)
  try {
    const workspaces = getWorkspaces();
    for (const ws of workspaces) {
      const wsConfig = loadWorkspaceConfig(ws.rootPath);
      if (wsConfig?.defaults?.defaultLlmConnection === slug) {
        wsConfig.defaults.defaultLlmConnection = undefined;
        wsConfig.defaults.model = undefined;
        saveWorkspaceConfig(ws.rootPath, wsConfig);
      }
    }
  } catch (error) {
    console.error('Failed to clean up workspace references:', error);
  }

  // Clean up stored credentials for this connection (API keys, OAuth tokens)
  // This is fire-and-forget but we log errors for debugging
  const credentialManager = getCredentialManager();
  credentialManager.delete({ type: 'llm_api_key', connectionSlug: slug }).catch((error) => {
    console.error(`[storage] Failed to delete API key credential for connection '${slug}':`, error);
  });
  credentialManager.delete({ type: 'llm_oauth', connectionSlug: slug }).catch((error) => {
    console.error(`[storage] Failed to delete OAuth credential for connection '${slug}':`, error);
  });

  return true;
}

/**
 * Add or replace an organisation's shared connection in this workspace (WEB-17, the cloud runner only). The stored
 * entry is replaced whole, so a field the organisation took away (a base URL, a custom endpoint) goes too, which
 * {@link updateLlmConnection}'s "undefined keeps it" cannot do; the workspace's own facts of it (`createdAt`,
 * `lastUsedAt`) stay. A first connection becomes the default, as {@link addLlmConnection} makes it. Only `org-` slugs.
 */
export function upsertManagedLlmConnection(connection: LlmConnection): 'added' | 'updated' {
  if (!isOrgConnectionSlug(connection.slug)) throw new Error('only an organisation connection (org-) is set this way');
  const config = loadStoredConfig();
  if (!config) throw new Error('the config cannot be read');
  config.llmConnections ??= [];
  const { modelSettings, ...rest } = connection;
  const normalizedSettings = normalizeProfileModelSettings(modelSettings);
  const index = config.llmConnections.findIndex(c => c.slug === connection.slug);
  const existing = index === -1 ? undefined : config.llmConnections[index]!;
  const next: LlmConnection = {
    ...rest,
    ...(normalizedSettings ? { modelSettings: normalizedSettings } : {}),
    createdAt: existing?.createdAt ?? connection.createdAt ?? Date.now(),
    ...(existing?.lastUsedAt !== undefined ? { lastUsedAt: existing.lastUsedAt } : {}),
  };
  for (const key of Object.keys(next) as Array<keyof LlmConnection>) {
    if (next[key] === undefined) delete next[key];
  }
  if (existing) config.llmConnections[index] = next;
  else config.llmConnections.push(next);
  ensureDefaultLlmConnection(config);
  saveConfig(config);
  return existing ? 'updated' : 'added';
}

/**
 * Remove an organisation's shared connection from this workspace (WEB-17, the cloud runner only): unlike
 * {@link deleteLlmConnection} it also removes the only connection, so a workspace whose only connection was
 * unshared is left with none ("Add an AI connection"), and it awaits the removal of the connection's credentials
 * (`deleteLlmCredentials`), so the organisation's key is gone from the store when it returns. Never
 * {@link deleteLlmProfile}'s hand-over: a profile that shares the connection's sign-in (`credentialsFrom`) would
 * keep the organisation's key. Only `org-` slugs; returns false when there is none of that slug.
 */
export async function removeManagedLlmConnection(slug: string): Promise<boolean> {
  if (!isOrgConnectionSlug(slug)) throw new Error('only an organisation connection (org-) is removed this way');
  const config = loadStoredConfig();
  if (!config?.llmConnections) return false;
  const connections = config.llmConnections;
  const index = connections.findIndex(c => c.slug === slug);
  if (index === -1) {
    // A key left by an earlier removal that stopped half way goes too
    await getCredentialManager().deleteLlmCredentials(slug);
    return false;
  }
  connections.splice(index, 1);
  if (config.lastSessionChoice?.llmConnection === slug) config.lastSessionChoice = undefined;
  if (config.defaultLlmConnection === slug) {
    config.defaultLlmConnection = connections.length > 0 ? connections[0]!.slug : undefined;
  }
  // A profile that used its sign-in has its own credentials no more: it is left without, never given the key
  for (const other of connections) {
    if (other.credentialsFrom === slug) other.credentialsFrom = undefined;
  }
  saveConfig(config);

  for (const ws of getWorkspaces()) {
    try {
      const wsConfig = loadWorkspaceConfig(ws.rootPath);
      if (wsConfig?.defaults?.defaultLlmConnection === slug) {
        wsConfig.defaults.defaultLlmConnection = undefined;
        wsConfig.defaults.model = undefined;
        saveWorkspaceConfig(ws.rootPath, wsConfig);
      }
    } catch (error) {
      console.error('Failed to clean up workspace references:', error);
    }
  }
  await getCredentialManager().deleteLlmCredentials(slug);
  return true;
}

const LLM_CREDENTIAL_TYPES: CredentialType[] = ['llm_api_key', 'llm_oauth', 'llm_iam', 'llm_service_account'];

/**
 * Add a profile (PRV-03 "Add Profile"): a copy of `sourceSlug` with the given
 * name, the same provider, models and model settings, using the source's sign-in
 * (no secret is copied; see `LlmConnection.credentialsFrom`).
 * @throws ProfileError nameEmpty / nameExists / profileNotFound
 */
export function duplicateLlmConnection(sourceSlug: string, name: string): LlmConnection {
  const connections = getLlmConnections();
  const source = connections.find(c => c.slug === sourceSlug);
  if (!source) throw new ProfileError('profileNotFound');
  const nameError = validateProfileName(name, connections);
  if (nameError) throw new ProfileError(nameError);

  const {
    slug: _slug,
    name: _name,
    createdAt: _createdAt,
    lastUsedAt: _lastUsedAt,
    // The account identity belongs to the sign-in, which stays with the owner.
    oauthAccountUuid: _accountUuid,
    oauthAccountEmail: _accountEmail,
    oauthOrganizationUuid: _orgUuid,
    oauthOrganizationName: _orgName,
    oauthProfileVerifiedAt: _verifiedAt,
    ...copied
  } = source;
  const trimmedName = name.trim();
  const profile: LlmConnection = {
    ...structuredClone(copied),
    slug: uniqueProfileSlug(trimmedName, new Set(connections.map(c => c.slug))),
    name: trimmedName,
    credentialsFrom: resolveLlmCredentialSlug(source.slug),
    createdAt: Date.now(),
  };
  if (!addLlmConnection(profile)) throw new ProfileError('nameExists');
  return getLlmConnection(profile.slug) ?? profile;
}

/**
 * Rename a profile (PRV-03). Names must be non-empty and unique.
 * @throws ProfileError nameEmpty / nameExists / profileNotFound
 */
export function renameLlmConnection(slug: string, name: string): void {
  const connections = getLlmConnections();
  if (!connections.some(c => c.slug === slug)) throw new ProfileError('profileNotFound');
  const nameError = validateProfileName(name, connections, slug);
  if (nameError) throw new ProfileError(nameError);
  if (!updateLlmConnection(slug, { name: name.trim() })) throw new ProfileError('profileNotFound');
}

/**
 * Delete a profile (PRV-03). Refuses the only profile. When other profiles use
 * this one's sign-in, the first of them takes the credentials over and the rest
 * are pointed at it, so they keep working.
 */
export async function deleteLlmProfile(slug: string): Promise<{ success: true } | { success: false; code: ProfileErrorCode }> {
  const connections = getLlmConnections();
  if (!connections.some(c => c.slug === slug)) return { success: false, code: 'profileNotFound' };
  if (!canDeleteProfile(connections)) return { success: false, code: 'cannotDeleteOnlyProfile' };

  const sharing = connections.filter(c => c.slug !== slug && c.credentialsFrom === slug);
  const heir = sharing[0];
  if (heir) {
    const manager = getCredentialManager();
    // Read before re-pointing: the heir resolves to `slug` until its link is cleared.
    const owned = await Promise.all(LLM_CREDENTIAL_TYPES.map(async type => ({
      type,
      credential: await manager.get({ type, connectionSlug: slug }),
    })));
    updateLlmConnection(heir.slug, { credentialsFrom: undefined });
    for (const other of sharing.slice(1)) {
      updateLlmConnection(other.slug, { credentialsFrom: heir.slug });
    }
    for (const { type, credential } of owned) {
      if (credential) await manager.set({ type, connectionSlug: heir.slug }, credential);
    }
  }

  return deleteLlmConnection(slug) ? { success: true } : { success: false, code: 'profileNotFound' };
}

/**
 * Give a profile its own copy of the sign-in it shares (before it gets new
 * credentials of its own, e.g. when its provider or API key is edited), so the
 * write does not change the profile it was copied from.
 */
export async function detachLlmProfileCredentials(slug: string): Promise<void> {
  const connection = getLlmConnection(slug);
  if (!connection?.credentialsFrom) return;
  const owner = resolveLlmCredentialSlug(slug);
  const manager = getCredentialManager();
  const owned = owner === slug
    ? []
    : await Promise.all(LLM_CREDENTIAL_TYPES.map(async type => ({
        type,
        credential: await manager.get({ type, connectionSlug: owner }),
      })));
  updateLlmConnection(slug, { credentialsFrom: undefined });
  for (const { type, credential } of owned) {
    if (credential) await manager.set({ type, connectionSlug: slug }, credential);
  }
}

/**
 * Get the default LLM connection slug.
 * @returns Default connection slug, or null if no connections exist
 */
export function getDefaultLlmConnection(): string | null {
  const config = loadStoredConfig();
  if (!config) return null;

  // If no connections, return null
  if (!config.llmConnections || config.llmConnections.length === 0) {
    return null;
  }

  return config.defaultLlmConnection || config.llmConnections[0]?.slug || null;
}

/**
 * Set the default LLM connection.
 * @param slug - Connection slug to set as default
 * @returns true if set, false if connection not found
 */
export function setDefaultLlmConnection(slug: string): boolean {
  const config = loadStoredConfig();
  if (!config) return false;

  // No connections means nothing to set as default
  if (!config.llmConnections || config.llmConnections.length === 0) {
    return false;
  }

  // Verify connection exists
  if (!config.llmConnections.some(c => c.slug === slug)) {
    return false;
  }

  config.defaultLlmConnection = slug;
  saveConfig(config);
  return true;
}

/**
 * Get the app-level default thinking level for new sessions.
 * Falls back to bundled config-defaults when unset.
 */
export function getDefaultThinkingLevel(): ThinkingLevel {
  const config = loadStoredConfig();
  if (config?.defaultThinkingLevel) {
    const normalized = normalizeThinkingLevel(config.defaultThinkingLevel);
    if (normalized) return normalized;
  }
  const defaults = loadConfigDefaults();
  return normalizeThinkingLevel(defaults.workspaceDefaults.thinkingLevel) ?? 'medium';
}

/**
 * Set the app-level default thinking level for new sessions.
 * @returns true if persisted, false if config could not be loaded
 */
export function setDefaultThinkingLevel(level: ThinkingLevel): boolean {
  const config = loadStoredConfig();
  if (!config) return false;

  config.defaultThinkingLevel = level;
  saveConfig(config);
  return true;
}

/**
 * Update the lastUsedAt timestamp for a connection.
 * @param slug - Connection slug
 */
export function touchLlmConnection(slug: string): void {
  const config = loadStoredConfig();
  if (!config) return;

  // No connections means nothing to touch
  if (!config.llmConnections) return;

  const connection = config.llmConnections.find(c => c.slug === slug);
  if (connection) {
    connection.lastUsedAt = Date.now();
    saveConfig(config);
  }
}
