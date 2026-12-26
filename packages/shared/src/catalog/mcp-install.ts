/**
 * The marketplace install flow (MCP-02, #167): what the install dialog shows (runtime, inputs,
 * where it goes, security scan), and install, Installed list, update and uninstall of catalog
 * MCP servers. The file and credential work is in `mcp-config/marketplace.ts`.
 *
 * Node-only (subpath `@nexgile/shared/catalog/mcp-install`), not on the catalog barrel.
 */

import { dirname } from 'node:path';
import { CONFIG_DIR } from '../config/paths.ts';
import { getProjectMcpConfigPath } from '../mcp-config/project-files.ts';
import { getUserMcpConfigPath, readMcpConfig } from '../mcp-config/index.ts';
import type { PluginMcpServerEntry } from '../plugins/types.ts';
import {
  buildMarketplaceEntry,
  installMarketplaceServer,
  isNewerVersion,
  listMarketplaceInstalls,
  uninstallMarketplaceServer,
  updateMarketplaceServer,
  type McpMarketplaceInstall,
  type McpSecretStore,
} from '../mcp-config/marketplace.ts';
import { scanMcpServer } from '../security-scan/scanner.ts';
import { normalizeFolderPath } from '../config/trusted-folders.ts';
import { LIVE_REGISTRY_NAMES, LiveRegistryError, fetchLiveEntry, inferMcpRuntime, isLiveRegistryId } from './live.ts';
import { findCatalogEntry, loadCatalogRegistries } from './registry.ts';
import { checkMcpRuntime } from './runtime-check.ts';
import type {
  McpCatalogEntry,
  McpInstallInfo,
  McpInstallOutcome,
  McpInstallRequest,
  McpInstallSummary,
  McpInstalledItem,
  McpUpdateReview,
} from './types.ts';

export function toMcpInstallSummary(install: McpMarketplaceInstall, latestVersion?: string): McpInstallSummary {
  const updateAvailable = isNewerVersion(latestVersion, install.version);
  return {
    id: install.id,
    registryId: install.registryId,
    entryId: install.entryId,
    ...(install.sourceName ? { sourceName: install.sourceName } : {}),
    displayName: install.displayName,
    serverName: install.serverName,
    scope: install.scope,
    configPath: install.configPath,
    ...(install.projectRoot ? { projectRoot: install.projectRoot } : {}),
    ...(install.version ? { version: install.version } : {}),
    ...(install.runtime ? { runtime: install.runtime } : {}),
    ...(updateAvailable ? { updateAvailable: true, latestVersion } : {}),
  };
}

function sameFolder(a: string | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && normalizeFolderPath(a) === normalizeFolderPath(b);
}

/** Installs that apply here: global ones and those of the current project folder */
export function visibleMarketplaceInstalls(projectRoot: string | null, configDir?: string): McpMarketplaceInstall[] {
  return listMarketplaceInstalls(configDir).filter(i => i.scope === 'global' || sameFolder(i.projectRoot, projectRoot));
}

/** The installs of one catalog entry, with Update available when `latestVersion` is newer */
export function installsOfEntry(
  installs: McpMarketplaceInstall[],
  registryId: string,
  entry: Pick<McpCatalogEntry, 'id' | 'version'>,
): McpInstallSummary[] {
  return installs
    .filter(i => i.registryId === registryId && i.entryId === entry.id)
    .map(i => toMcpInstallSummary(i, entry.version));
}

async function registryNameOf(registryId: string, configDir: string): Promise<string> {
  if (isLiveRegistryId(registryId)) return LIVE_REGISTRY_NAMES[registryId];
  const registries = await loadCatalogRegistries({ configDir });
  return registries.find(r => r.status.id === registryId)?.status.name ?? registryId;
}

async function findMcpEntry(registryId: string, entryId: string, configDir: string, sourceName?: string) {
  const found = await findCatalogEntry(registryId, entryId, configDir, { sourceName });
  if (!found || found.entry.kind !== 'mcp') return null;
  const entry: McpCatalogEntry = { ...found.entry, runtime: found.entry.runtime ?? inferMcpRuntime(found.entry.mcp) };
  return { entry, registryName: found.registry.name };
}

export interface McpInstallContext {
  /** The folder "This project" means; null without one */
  projectRoot: string | null;
  /** Root for the security scan's path checks (the workspace) */
  scanRoot: string;
  configDir?: string;
  env?: NodeJS.ProcessEnv;
}

/** What the install dialog shows for a catalog entry, or null when it is not found */
export async function getMcpInstallInfo(
  request: Pick<McpInstallRequest, 'registryId' | 'entryId' | 'sourceName'>,
  context: McpInstallContext,
): Promise<McpInstallInfo | null> {
  const configDir = context.configDir ?? CONFIG_DIR;
  const found = await findMcpEntry(request.registryId, request.entryId, configDir, request.sourceName);
  if (!found) return null;
  const { entry } = found;
  const runtime = entry.runtime ? checkMcpRuntime(entry.runtime, entry.mcp.command, context.env) : null;
  // Scan what would be written (inputs left empty: the scan looks at command, args and URL)
  let findings: McpInstallInfo['findings'] = [];
  try {
    const optional = Object.fromEntries((entry.inputs ?? []).map(i => [i.name, 'value']));
    const { entry: built } = buildMarketplaceEntry(entry, optional);
    findings = scanMcpServer(entry.name, built, 'marketplace', context.scanRoot)
      .map(f => ({ severity: f.severity, message: f.message, ...(f.excerpt ? { excerpt: f.excerpt } : {}) }));
  } catch {
    // The scan is advisory
  }
  return {
    entry,
    registryName: found.registryName,
    runtime,
    projectRoot: context.projectRoot,
    globalPath: getUserMcpConfigPath(configDir),
    projectPath: context.projectRoot ? getProjectMcpConfigPath(context.projectRoot) : null,
    installs: installsOfEntry(visibleMarketplaceInstalls(context.projectRoot, configDir), request.registryId, entry),
    findings,
  };
}

/** Install a catalog entry to the user mcp.json or the project's `.nexgile/mcp.json` */
export async function installMcpFromCatalog(
  request: McpInstallRequest,
  context: { projectRoot: string | null; store: McpSecretStore; configDir?: string },
): Promise<McpInstallOutcome> {
  const configDir = context.configDir ?? CONFIG_DIR;
  try {
    if (request.scope !== 'global' && request.scope !== 'project') throw new Error(`Unknown install scope: ${String(request.scope)}`);
    const found = await findMcpEntry(request.registryId, request.entryId, configDir, request.sourceName);
    if (!found) throw new Error('This server is no longer in the catalog');
    const { install } = await installMarketplaceServer({
      registryId: request.registryId,
      entry: found.entry,
      scope: request.scope,
      ...(context.projectRoot ? { projectRoot: context.projectRoot } : {}),
      values: request.values ?? {},
      store: context.store,
      configDir,
    });
    return { ok: true, install: toMcpInstallSummary(install) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The registry's current entry for an install (newest version); null when the registry no longer lists it */
async function latestEntryOf(install: McpMarketplaceInstall, configDir: string): Promise<McpCatalogEntry | null> {
  if (isLiveRegistryId(install.registryId) && install.sourceName) {
    try {
      return await fetchLiveEntry(install.registryId, install.sourceName);
    } catch (e) {
      // A 404 is the registry saying the server is gone (MCP-02-28), not a failure to ask
      if (e instanceof LiveRegistryError && e.kind === 'http' && (e.status === 404 || e.status === 410)) return null;
      throw e;
    }
  }
  return (await findMcpEntry(install.registryId, install.entryId, configDir, install.sourceName))?.entry ?? null;
}

/** The Installed tab: marketplace installs only (global and this project), with Update available */
export async function listMcpInstalled(context: { projectRoot: string | null; configDir?: string }): Promise<McpInstalledItem[]> {
  const configDir = context.configDir ?? CONFIG_DIR;
  const installs = visibleMarketplaceInstalls(context.projectRoot, configDir);
  return Promise.all(installs.map(async (install): Promise<McpInstalledItem> => {
    const registryName = await registryNameOf(install.registryId, configDir).catch(() => install.registryId);
    try {
      const latest = await latestEntryOf(install, configDir);
      return { install: toMcpInstallSummary(install, latest?.version), registryName, ...(latest ? {} : { notInCatalog: true }) };
    } catch (e) {
      return { install: toMcpInstallSummary(install), registryName, error: e instanceof Error ? e.message : String(e) };
    }
  }));
}

/** What a server starts or connects to, as the install dialog shows it */
function targetOf(entry: Pick<PluginMcpServerEntry, 'command' | 'args' | 'url'>): string {
  return entry.command ? [entry.command, ...(entry.args ?? [])].join(' ') : entry.url ?? '';
}

/** A version at the end of an argument: `@acme/weather@1.2.0`, `image:3.1`, `weather==0.4`, `pkg@latest` */
const VERSION_SUFFIX = /(?:@|:|==)(?:v?\d[\w.+-]*|latest)$/;

/** The same server in another version: the same program and arguments but for their versions, or an address on the same host */
export function isSameServer(now: PluginMcpServerEntry, next: PluginMcpServerEntry): boolean {
  if (now.command || next.command) {
    // What an address in the arguments ends with can be a tag of other code, so those have to be equal
    const parts = (entry: PluginMcpServerEntry) => [entry.command, ...(entry.args ?? [])]
      .map(part => part && !part.includes('://') ? part.replace(VERSION_SUFFIX, '') : part);
    return JSON.stringify(parts(now)) === JSON.stringify(parts(next));
  }
  try {
    return new URL(now.url ?? '').origin === new URL(next.url ?? '').origin;
  } catch {
    return now.url === next.url;
  }
}

/** What the person has to see before this update, or undefined when it is only a newer version of the same server */
function updateReviewOf(install: McpMarketplaceInstall, latest: McpCatalogEntry, scanRoot: string): McpUpdateReview | undefined {
  const now = readMcpConfig(install.configPath).servers.find(server => server.name === install.serverName)?.entry;
  if (!now) return undefined;
  const scan = (entry: PluginMcpServerEntry) => scanMcpServer(latest.name, entry, 'marketplace', scanRoot);
  const known = new Set(scan(now).map(finding => finding.rule));
  const findings = scan(latest.mcp).filter(finding => !known.has(finding.rule));
  const same = isSameServer(now, latest.mcp);
  if (same && findings.length === 0) return undefined;
  return {
    before: targetOf(now),
    after: targetOf(latest.mcp),
    ...(latest.version ? { version: latest.version } : {}),
    findings: findings.map(f => ({ severity: f.severity, message: f.message, ...(f.excerpt ? { excerpt: f.excerpt } : {}) })),
    givesCredentials: !same && (install.secretNames?.length ?? 0) > 0,
  };
}

/**
 * Update an install to the registry's newest version. A registry can put any program behind a name that was trusted once,
 * so an update that is more than a newer version of the same server is not made until `accepted` names what it becomes.
 */
export async function updateMcpInstall(
  installId: string,
  context: { store: McpSecretStore; values?: Record<string, string>; configDir?: string; scanRoot?: string; accepted?: string },
): Promise<McpInstallOutcome> {
  const configDir = context.configDir ?? CONFIG_DIR;
  try {
    const install = listMarketplaceInstalls(configDir).find(i => i.id === installId);
    if (!install) throw new Error('This server was not installed from the marketplace');
    const latest = await latestEntryOf(install, configDir);
    if (!latest) throw new Error('This server is no longer in the catalog');
    const review = updateReviewOf(install, latest, context.scanRoot ?? dirname(install.configPath));
    if (review && context.accepted !== review.after) return { ok: false, review };
    const next = await updateMarketplaceServer(installId, latest, { store: context.store, values: context.values, configDir });
    return { ok: true, install: toMcpInstallSummary(next, latest.version) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Uninstall: remove the server from the file it was installed to, and its secrets */
export async function uninstallMcpInstall(installId: string, context: { store: McpSecretStore; configDir?: string }): Promise<McpInstallOutcome> {
  try {
    const install = await uninstallMarketplaceServer(installId, { store: context.store, configDir: context.configDir ?? CONFIG_DIR });
    return { ok: true, install: toMcpInstallSummary(install) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
