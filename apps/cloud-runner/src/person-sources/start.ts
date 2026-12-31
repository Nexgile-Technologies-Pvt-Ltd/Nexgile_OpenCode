/** CTL-7, wired up for the runner (`index.ts`). */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getSourceCredentialManager, loadAllSources, type LoadedSource } from '@nexgile/shared/sources'
import type { RunnerConfig } from '../config.ts'
import type { PlatformApi } from '../platform-api.ts'
import { createPersonSourcesConnection, PATIENCE_MS } from './connection.ts'
import { PersonSources } from './index.ts'

export interface PersonSourcesParts {
  cfg: RunnerConfig
  api: PlatformApi
  token: () => string
  /** The workspace as the engine knows it; null: not yet. */
  workspaceId: () => string | null
}

const MADE_UP = ['localhost', '127.0.0.1', 'host.docker.internal']

async function signOutForAll(source: LoadedSource): Promise<boolean> {
  const credentials = getSourceCredentialManager()
  if (!(await credentials.load(source))) return false
  await credentials.revokeAtServer(source)
  await credentials.delete(source)
  credentials.markSourceNeedsReauth(source)
  return true
}

export function createPersonSources({ cfg, api, token, workspaceId }: PersonSourcesParts): PersonSources {
  const isMadeUpHere = cfg.environment === 'development' || cfg.environment === 'test'
  return new PersonSources({
    connection: createPersonSourcesConnection({ api, token, patienceMs: PATIENCE_MS * cfg.timeScale }),
    sources() {
      const id = workspaceId()
      const root = id && getWorkspaceByNameOrId(id)?.rootPath
      return root ? loadAllSources(root) : []
    },
    isDevelopment: (url) => isMadeUpHere && url.protocol === 'http:' && MADE_UP.includes(url.hostname),
    configDir: cfg.configDir,
    signOutForAll,
    timeScale: cfg.timeScale,
  })
}
