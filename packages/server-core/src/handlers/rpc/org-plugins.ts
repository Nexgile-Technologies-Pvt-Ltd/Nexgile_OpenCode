/** CTL-14: the rules of organisations for plugins, held in the workspaces of this computer (`cloud/desktop-org-plugins.ts`). The runner of the cloud has a part of its own. */
import { join } from 'node:path'
import { getWorkspaces } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { setPluginRuleSource } from '@nexgile/shared/plugins'
import { ORG_PLUGINS_DIR } from '@nexgile/shared/plugins/paths'
import { expandPath } from '@nexgile/shared/utils'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { DesktopOrgPlugins, type OrgPluginsAccount, type SpaceHere } from '../../cloud/desktop-org-plugins'
import type { HandlerDeps } from '../handler-deps'

/** The workspaces of this computer, each with its own folder and those of its chats. One that is opened from the cloud is looked after there. */
export function spacesHere(chats: Pick<HandlerDeps['sessionManager'], 'getSessions'>): SpaceHere[] {
  const ofChats = new Map<string, Set<string>>()
  for (const { workspaceId, workingDirectory, isArchived } of chats.getSessions()) {
    if (!workingDirectory || isArchived) continue
    const folders = ofChats.get(workspaceId) ?? ofChats.set(workspaceId, new Set()).get(workspaceId)!
    folders.add(workingDirectory)
  }
  return getWorkspaces().filter(({ cloud }) => !cloud).map(({ id, rootPath }) => {
    const own = loadWorkspaceConfig(rootPath)?.defaults?.workingDirectory
    return { root: rootPath, folders: [...new Set([...(own ? [expandPath(own)] : []), ...(ofChats.get(id) ?? [])])] }
  })
}

export function startOrgPlugins({ sessionManager, platform: { logger } }: Pick<HandlerDeps, 'sessionManager' | 'platform'>, account: OrgPluginsAccount): DesktopOrgPlugins {
  const plugins = new DesktopOrgPlugins({
    account,
    dir: join(CONFIG_DIR, ORG_PLUGINS_DIR),
    spaces: () => spacesHere(sessionManager),
    changed: (roots) => sessionManager.pluginsChanged?.(roots),
    log: { info: (message) => logger.info(message), warn: (message) => logger.warn(message) },
  })
  // What was heard the last time holds before the first chat is open
  setPluginRuleSource(plugins.source)
  void sessionManager.waitForSessionsLoaded().then(() => plugins.start()).catch((error: unknown) => logger.warn(`[org-plugins] ${error instanceof Error ? error.name : 'error'}`))
  return plugins
}
