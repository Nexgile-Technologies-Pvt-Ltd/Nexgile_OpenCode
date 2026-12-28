/** The way to the outside and to the models, with the connections and the keys that the settings name. */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Clock, ModelClient, Stops } from '@nexgile/agent-runtime/contracts'
import { NetworkProblem, openNetwork, type Network } from '@nexgile/agent-runtime/http'
import { createModelClient, localSecrets, SecretMissing, tellOperators, type KeyPlace, type SecretSource } from '@nexgile/agent-runtime/models'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Log } from './log.ts'
import { SettingsError, type Settings } from './settings.ts'

export type Environment = Record<string, string | undefined>

/** Before anything of the program calls the outside: it sets the proxy and the certificates for the whole process. */
export async function openOutside({ network, folder }: Pick<Settings, 'network' | 'folder'>, env: Environment): Promise<Network> {
  const secrets = localSecrets(env, folder)
  try {
    return await openNetwork({ settings: network, secret: (place) => secrets.read(place), readFile: (path) => readFile(resolve(folder, path), 'utf8'), env })
  } catch (err) {
    if (err instanceof NetworkProblem) throw new SettingsError([{ field: err.field, message: err.message }])
    // Only the login of the proxy is a secret here
    if (err instanceof SecretMissing) throw new SettingsError([{ field: 'network.proxyLogin', message: err.message }])
    throw err
  }
}

/** Each place of a key, with the name of its field. */
function keysOf(value: unknown, field: string): Array<{ field: string; place: KeyPlace }> {
  if (typeof value !== 'object' || value === null) return []
  if ('env' in value || 'file' in value) return [{ field, place: value as KeyPlace }]
  return Object.entries(value).flatMap(([name, inside]) => keysOf(inside, `${field}.${name}`))
}

/**
 * A key that is not there stops one connection and not the program: people still decide, stop and read. So the start only warns, and the
 * first call that needs the key makes an entry for the operators.
 */
async function warnOfMissing(settings: Settings, secrets: SecretSource, log: Log): Promise<void> {
  for (const { field, place } of keysOf(settings.models.connections, 'models.connections')) {
    try {
      await secrets.read(place)
    } catch (err) {
      if (!(err instanceof SecretMissing)) throw err
      log.warn('model_key_missing', { field, why: err.message })
    }
  }
}

export async function createModels(base: { settings: Settings; areaSettings: AreaSettingsNow; env: Environment; network: Network; store: Store; stops: Stops; releases: Pick<StoredReleases, 'reserveTested'>; clock: Clock; /** For the signatures that a vendor checks. */ machineClock: Clock; log: Log }): Promise<ModelClient> {
  const { settings, areaSettings, env, network, store, stops, releases, clock, machineClock, log } = base
  const secrets = localSecrets(env, settings.folder)
  await warnOfMissing(settings, secrets, log)
  return createModelClient({
    settings: async ({ areaId, runId }) => ({ ...settings.models, areas: { [areaId]: await areaSettings.ofRun(areaId, runId, 'models') } }),
    secrets,
    network,
    reserveTested: (question) => releases.reserveTested(question),
    stops,
    tell: tellOperators({ store, clock }),
    clock: machineClock,
  })
}
