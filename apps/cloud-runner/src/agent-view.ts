/**
 * What an agent's own program does not see of this runner, and what of it is its chat's (#2305; `@nexgile/shared/sandbox/agent-view` says why). Hidden is what the
 * commands do not see either (`runnerHiddenPaths`), and the profiles of the browser, but for what the program itself has to do with:
 *
 * - `/run/nexgile` has the sockets that its commands get, and the settings that an organisation gives the Claude program;
 * - the folder of the systems in the company's network has the bubblewrap that the Claude program finds first;
 * - the Git shim is the image's, and the Claude program's own folder is in the home folder.
 *
 * What of these could be changed stands still. Of the volume and of the runner's settings only the folders are there: a file at the top of them is the runner's own,
 * such as the one that says to which addresses the keys of the models go.
 */
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { changedSecretsFolder, engineTempFolder, OTHER_COMMANDS, sessionGitName, WORK_FOLDERS, workFolder } from '@nexgile/shared/sandbox'
import type { AgentView } from '@nexgile/shared/sandbox/agent-view'
import { ownChatPorts } from '@nexgile/shared/sandbox/chat-ports'
import { runnerHiddenPaths, type RunnerSandboxPaths } from './sandbox-launcher.ts'

const foldersIn = (folder: string): string[] => {
  try {
    return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => posix.join(folder, entry.name)).sort()
  } catch {
    return [] // not there
  }
}

const BIN = join(import.meta.dir, '..', 'bin')
/** In the image they belong to root, as all of the runner's code does. */
export const AGENT_VIEW = join(BIN, 'agent-view')
export const AGENT_SEARCH = join(BIN, 'search')

export function agentView(paths: RunnerSandboxPaths): AgentView {
  const itsOwn = new Set(['/run/nexgile', '/opt/nexgile/git-sandbox', posix.join(paths.homeDir, '.claude'), posix.join(paths.homeDir, '.nexgile'), ...(paths.systemsFolder ? [paths.systemsFolder] : [])])
  // Each has a folder for each chat in it
  const ofChats = [paths.sessionGitDir, paths.sessionIdentityDir, paths.ownSecretsDir].filter((folder): folder is string => !!folder)
  const tops = [paths.dataDir, paths.configDir]
  const hidden = [...new Set([
    ...tops, ...runnerHiddenPaths(paths).filter(path => !itsOwn.has(path)), ...ofChats, ...(paths.chatsPortsFolder ? [paths.chatsPortsFolder] : []), WORK_FOLDERS, posix.join(paths.configDir, 'browser'), ...(paths.tokenFiles ?? []),
  ])]
  // The part of the containers, the phones and the databases that every command has
  const ofAll = [paths.dockerFolder, paths.phonesFolder, paths.servicesFolder].filter((folder): folder is string => !!folder)
  return {
    program: AGENT_VIEW,
    search: AGENT_SEARCH,
    hidden,
    fixed: ['/run/nexgile', ...(paths.systemsFolder ? [paths.systemsFolder] : [])],
    shown: (sessionId) => {
      const own = [
        ...ofChats.map(root => posix.join(root, sessionGitName(sessionId))),
        ...(paths.sessionGitDir ? [posix.join(paths.sessionGitDir, sessionGitName(OTHER_COMMANDS))] : []),
        ...(paths.ownSecretsDir ? [changedSecretsFolder(paths.ownSecretsDir, sessionId)] : []),
      ]
      // A folder that is made later would not be in the view of a program that runs for hours
      for (const folder of own) mkdirSync(folder, { recursive: true, mode: 0o700 })
      const engineTemp = engineTempFolder(sessionId)
      // Where its commands find the chat's servers: the Claude program hands the folder to them
      const ports = ownChatPorts({ chat: sessionId }, paths.chatsPortsFolder)
      return [...tops.flatMap(foldersIn), ...ofAll, ...own, ...(ports ? [ports] : []), workFolder(sessionId), ...(engineTemp ? [engineTemp] : [])].filter(folder => existsSync(folder))
    },
  }
}
