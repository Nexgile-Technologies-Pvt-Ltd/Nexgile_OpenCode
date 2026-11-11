/**
 * Catalog (#63): list plugins, MCP servers and APIs from the registries,
 * install an entry into a workspace, and manage registries. Plugin
 * marketplaces from Git repositories (#64) are managed here too: their
 * plugins appear in the catalog.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  addCatalogRegistry,
  addMarketplace,
  invalidateCatalogCache,
  listMarketplaces,
  refreshMarketplaces,
  removeMarketplace,
  setMarketplaceEnabled,
  type MarketplacesView,
  buildCatalogListing,
  findCatalogEntry,
  getCatalogSettingsView,
  installCatalogEntry,
  loadCatalogRegistries,
  removeCatalogRegistry,
  setCatalogRegistryEnabled,
  searchMcpMarketplace,
  MCP_MARKETPLACE_CATEGORIES,
  type CatalogInstallResult,
  type McpMarketplacePage,
  type McpMarketplaceQuery,
  type CatalogListing,
  type CatalogSettingsView,
} from '@nexgile/shared/catalog'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { broadcastPluginChanges } from './plugins'
import { projectRootFor } from './mcp-config'
import { installsOfEntry, visibleMarketplaceInstalls } from '@nexgile/shared/catalog/mcp-install'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.catalog.LIST,
  RPC_CHANNELS.catalog.INSTALL,
  RPC_CHANNELS.catalog.SEARCH_MCP,
  RPC_CHANNELS.catalog.GET_SETTINGS,
  RPC_CHANNELS.catalog.ADD_REGISTRY,
  RPC_CHANNELS.catalog.REMOVE_REGISTRY,
  RPC_CHANNELS.catalog.SET_REGISTRY_ENABLED,
  RPC_CHANNELS.marketplaces.LIST,
  RPC_CHANNELS.marketplaces.ADD,
  RPC_CHANNELS.marketplaces.REMOVE,
  RPC_CHANNELS.marketplaces.SET_ENABLED,
  RPC_CHANNELS.marketplaces.REFRESH,
] as const

export function registerCatalogHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.catalog.LIST, async (_ctx, workspaceId: string, options?: { refresh?: boolean }): Promise<CatalogListing> => {
    const registries = await loadCatalogRegistries({ refresh: !!options?.refresh })
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { entries: [], registries: registries.map(r => r.status) }
    return buildCatalogListing(workspace.rootPath, registries)
  })

  server.handle(RPC_CHANNELS.catalog.INSTALL, async (_ctx, workspaceId: string, registryId: string, entryId: string, options?: { acceptScan?: string; sourceName?: string }): Promise<CatalogInstallResult> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return { success: false, error: 'Workspace not found' }
    // A live MCP registry entry (MCP-01) is looked up by its registry name when no recent search listed it
    const sourceName = typeof options?.sourceName === 'string' && options.sourceName.trim() ? options.sourceName.trim() : undefined
    const found = await findCatalogEntry(String(registryId), String(entryId), undefined, { sourceName })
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

  // The MCP marketplace (MCP-01): live registries merged with the catalog's MCP servers
  server.handle(RPC_CHANNELS.catalog.SEARCH_MCP, async (_ctx, workspaceId: string, query?: McpMarketplaceQuery): Promise<McpMarketplacePage> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    const category = typeof query?.category === 'string' && (MCP_MARKETPLACE_CATEGORIES as readonly string[]).includes(query.category) ? query.category : undefined
    // Installed / Update available from the marketplace installs of here (MCP-02)
    const installs = visibleMarketplaceInstalls(workspace ? projectRootFor(deps, workspace.rootPath, query?.sessionId) : null)
    const page = await searchMcpMarketplace(workspace?.rootPath ?? null, {
      query: typeof query?.query === 'string' ? query.query.slice(0, 200) : undefined,
      category,
      cursor: typeof query?.cursor === 'string' ? query.cursor : undefined,
      refresh: !!query?.refresh,
      installsOf: (registryId, entry) => installsOfEntry(installs, registryId, entry),
    })
    const failed = page.sources.filter(s => s.state !== 'ok')
    if (failed.length > 0) deps.platform.logger?.info(`CATALOG_MCP_SEARCH: ${page.status}: ${failed.map(s => `${s.id} ${s.state}${s.error ? ` (${s.error})` : ''}`).join('; ')}`)
    return page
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

  // Marketplaces (#64): every change also drops the cached catalog so the Directory shows it at once
  const marketplaceChange = async (label: string, action: () => MarketplacesView | Promise<MarketplacesView>): Promise<MarketplacesView> => {
    try {
      const view = await action()
      deps.platform.logger?.info(`MARKETPLACES: ${label}${view.changedId ? ` → ${view.changedId}` : ''}`)
      return view
    } catch (error) {
      deps.platform.logger?.info(`MARKETPLACES: ${label} failed: ${error instanceof Error ? error.message : String(error)}`)
      throw error
    } finally {
      invalidateCatalogCache()
    }
  }

  server.handle(RPC_CHANNELS.marketplaces.LIST, async (): Promise<MarketplacesView> => listMarketplaces())

  server.handle(RPC_CHANNELS.marketplaces.ADD, async (_ctx, input: string, options?: { ref?: string }): Promise<MarketplacesView> => {
    if (typeof input !== 'string' || !input.trim()) throw new Error('Enter a GitHub repository (owner/repo), a Git URL or a local folder')
    const ref = typeof options?.ref === 'string' && options.ref.trim() ? options.ref.trim() : undefined
    return marketplaceChange('add', () => addMarketplace(input, { ref }))
  })

  server.handle(RPC_CHANNELS.marketplaces.REMOVE, async (_ctx, marketplaceId: string): Promise<MarketplacesView> =>
    marketplaceChange(`remove ${String(marketplaceId)}`, () => removeMarketplace(String(marketplaceId))))

  server.handle(RPC_CHANNELS.marketplaces.SET_ENABLED, async (_ctx, marketplaceId: string, enabled: boolean): Promise<MarketplacesView> =>
    marketplaceChange(`${enabled ? 'enable' : 'disable'} ${String(marketplaceId)}`, () => setMarketplaceEnabled(String(marketplaceId), !!enabled)))

  server.handle(RPC_CHANNELS.marketplaces.REFRESH, async (_ctx, marketplaceId?: string): Promise<MarketplacesView> =>
    marketplaceChange(`refresh ${marketplaceId ? String(marketplaceId) : 'all'}`, () => refreshMarketplaces(typeof marketplaceId === 'string' && marketplaceId ? marketplaceId : undefined)))
}
