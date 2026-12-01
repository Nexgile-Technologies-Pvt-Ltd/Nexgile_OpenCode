/**
 * WEB-16 step 9: `cloud-workspace:list-sources`, the runner's one engine workspace's sources for SAG-04's
 * `allowedSourceSlugs` picker (through platform-api's `source-oauth` service) and for any member (viewer).
 *
 * Read with `loadWorkspaceSources` as `sources:get` does; each source answers only its slug, name, type, whether it
 * is enabled and its connection state, never a URL, header, command or credential. A source whose slug or type does
 * not fit the schema is left out (a folder a person made by hand), so the answer always parses.
 */
import { CloudWorkspaceSource, type CloudWorkspaceSources } from '@nexgile/platform-client/internal'
import type { FolderSourceConfig } from '@nexgile/shared/sources'

/** What the handler reads: the sources of a workspace root (`loadWorkspaceSources`). */
export type LoadSources = (workspaceRoot: string) => Array<{ config: FolderSourceConfig }>

export function listedSources(loaded: Array<{ config: FolderSourceConfig }>): CloudWorkspaceSources {
  const sources: CloudWorkspaceSource[] = []
  for (const { config } of loaded) {
    const entry = CloudWorkspaceSource.safeParse({
      slug: config.slug,
      name: typeof config.name === 'string' ? config.name : config.slug,
      type: config.type,
      enabled: config.enabled !== false,
      ...(config.connectionStatus ? { connectionStatus: config.connectionStatus } : {}),
    })
    if (entry.success) sources.push(entry.data)
  }
  return { sources }
}

export function listSourcesHandler(options: { workspaceRoot: () => string | null; load: LoadSources }) {
  return async (): Promise<CloudWorkspaceSources> => {
    const root = options.workspaceRoot()
    return root ? listedSources(options.load(root)) : { sources: [] }
  }
}
