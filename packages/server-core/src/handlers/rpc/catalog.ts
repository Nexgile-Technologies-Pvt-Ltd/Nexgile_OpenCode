/**
 * Catalog (#63): list plugins, MCP servers and APIs from the registries,
 * install an entry into a workspace, and manage registries.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  addCatalogRegistry,
  buildCatalogListing,
  findCatalogEntry,
  getCatalogSettingsView,
  installCatalogEntry,
  loadCatalogRegistries,
  removeCatalogRegistry,
  setCatalogRegistryEnabled,
  type CatalogInstallResult,
  type CatalogListing,
  type CatalogSettingsView,
} from '@nexgile/shared/catalog'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { broadcastPluginChanges } from './plugins'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.catalog.LIST,
  RPC_CHANNELS.catalog.INSTALL,
  RPC_CHANNELS.catalog.GET_SETTINGS,
  RPC_CHANNELS.catalog.ADD_REGISTRY,
  RPC_CHANNELS.catalog.REMOVE_REGISTRY,
  RPC_CHANNELS.catalog.SET_REGISTRY_ENABLED,
] as const

export function registerCatalogHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.catalog.LIST, async (_ctx, workspaceId: string, options?: { refresh?: boolean }): Promise<CatalogListing> => {
    const registries = await loadCatalogRegistries({ refresh: !!options?.refresh })
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { entries: [], registries: registries.map(r => r.status) }
    return buildCatalogListing(workspace.rootPath, registries)
  })

  server.handle(RPC_CHANNELS.catalog.INSTALL, async (_ctx, workspaceId: string, registryId: string, entryId: string, options?: { acceptScan?: string }): Promise<CatalogInstallResult> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { success: false, error: 'Workspace not found' }
    const found = await findCatalogEntry(String(registryId), String(entryId))
    if (!found) return { success: false, error: 'Catalog entry not found' }
    const acceptScan = typeof options?.acceptScan === 'string' && options.acceptScan ? options.acceptScan : undefined
    const result = await installCatalogEntry(workspace.rootPath, found.registry.id, found.entry, { acceptScan })
    deps.platform.logger?.info(`CATALOG_INSTALL: ${registryId}/${entryId} → ${result.success ? (result.pluginName ?? result.sourceSlug) : result.needsReview ? 'needs review' : result.error}`)
    if (result.success) {
      if (result.kind === 'plugin') {
        broadcastPluginChanges(server, workspace.id, workspace.rootPath)
      } else {
        pushTyped(server, RPC_CHANNELS.sources.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id, loadWorkspaceSources(workspace.rootPath))
      }
    }
    return result
  })

  server.handle(RPC_CHANNELS.catalog.GET_SETTINGS, async (): Promise<CatalogSettingsView> => getCatalogSettingsView())

  server.handle(RPC_CHANNELS.catalog.ADD_REGISTRY, async (_ctx, name: string, url: string): Promise<CatalogSettingsView> => {
    if (typeof url !== 'string' || !url.trim()) throw new Error('No registry URL given')
    addCatalogRegistry(typeof name === 'string' ? name : '', url)
    return getCatalogSettingsView()
  })

  server.handle(RPC_CHANNELS.catalog.REMOVE_REGISTRY, async (_ctx, registryId: string): Promise<CatalogSettingsView> => {
    removeCatalogRegistry(String(registryId))
    return getCatalogSettingsView()
  })

  server.handle(RPC_CHANNELS.catalog.SET_REGISTRY_ENABLED, async (_ctx, registryId: string, enabled: boolean): Promise<CatalogSettingsView> => {
    setCatalogRegistryEnabled(String(registryId), !!enabled)
    return getCatalogSettingsView()
  })
}
