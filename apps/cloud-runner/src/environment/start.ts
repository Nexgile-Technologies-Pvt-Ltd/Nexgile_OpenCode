/**
 * What the start of a runner does for environments (MCH-3), so that `index.ts` only calls it:
 * - `volumeFrom`: a new disk that began as the copy of a build's is made this workspace's (volume.ts `from`);
 * - `environmentOf`: the variables and folders that the description of its environment gives to every command, and the
 *   checkouts that the build made, which follow the newest commit once (github/checkouts.ts `prepared`);
 * - `buildHost`: what a build needs of the runner that was started for it.
 *
 * It loads nothing of the engine: the volume is claimed before the engine's folder is known.
 */
import { delimiter, join } from 'node:path'
import type { RunnerConfig } from '../config.ts'
import type { GitHubAccessHandle } from '../github/access.ts'
import type { CheckoutsOptions } from '../github/checkouts.ts'
import { logEvent } from '../log.ts'
import { servicesDataFolder } from '../side-services/folder.ts'
import type { SideServices } from '../side-services/service.ts'
import { VOLUME_IDENTITY_FILE, VOLUME_LEASE_FILE, type ClaimVolumeOptions } from '../volume.ts'
import type { BuildHost } from './build.ts'
import { ENVIRONMENT_MARKER, clearForCopy, readMarker, takeOver, writeMarker } from './marker.ts'

/** The kind of a workspace that the platform makes for one build. */
export const BUILD_WORKSPACE_KIND = 'environment_build'
/** The workspaces that people open, and the machine of a thread in one of them: these can begin from an environment. */
export const PEOPLES_WORKSPACES: ReadonlySet<string> = new Set(['interactive', 'thread'])

/** Read by `commands.sh` of the image: folders for the front and for the end of the PATH. */
export const PATH_BEFORE_ENV = 'NEXGILE_ENV_PATH_BEFORE'
export const PATH_AFTER_ENV = 'NEXGILE_ENV_PATH_AFTER'

type Dirs = Pick<RunnerConfig, 'dataDir' | 'configDir' | 'homeDir' | 'workspaceRoot'>

export function volumeFrom(cfg: Dirs & Pick<RunnerConfig, 'volumeFrom'>): ClaimVolumeOptions['from'] {
  const from = cfg.volumeFrom
  if (!from) return undefined
  return {
    workspaceId: from.workspaceId,
    takeOver() {
      const started = performance.now()
      const marker = takeOver(cfg, from.buildId, [VOLUME_IDENTITY_FILE, VOLUME_LEASE_FILE])
      logEvent('environment.disk', { result: marker ? 'taken_over' : 'unusable', build_id: from.buildId, ms: Math.round(performance.now() - started), ...(marker ? { number: marker.number } : { effect: 'the disk is empty now, and the repositories are cloned' }) }, marker ? 'info' : 'warn')
    },
  }
}

export interface EnvironmentAtStart {
  /** No secrets: `setPlainCommandEnv`. */
  variables: Record<string, string>
  prepared: NonNullable<CheckoutsOptions['prepared']>
}

/** Null for a workspace whose disk did not begin as a build's, and for the machine of a build itself. */
export function environmentOf(cfg: Dirs, o: { newDisk: boolean }): EnvironmentAtStart | null {
  const marker = readMarker(cfg.dataDir)
  if (!marker) return null
  const home = (folder: string) => (folder.startsWith('~/') ? join(cfg.homeDir, folder.slice(2)) : folder)
  const followed = new Set(marker.followed ?? [])
  return {
    variables: {
      ...marker.variables,
      ...(marker.pathBefore.length > 0 ? { [PATH_BEFORE_ENV]: marker.pathBefore.map(home).join(delimiter) } : {}),
      ...(marker.pathAfter.length > 0 ? { [PATH_AFTER_ENV]: marker.pathAfter.map(home).join(delimiter) } : {}),
    },
    prepared: {
      newDisk: o.newDisk,
      commitOf: (path) => (followed.has(path) ? null : marker.repositories.find((r) => r.path === path)?.commit ?? null),
      nameOf: (id, path) => marker.repositories.find((r) => r.id === id && r.path === path)?.fullName ?? null,
      done(path) {
        followed.add(path)
        const { formatVersion: _version, ...rest } = marker
        try {
          writeMarker(cfg.dataDir, { ...rest, followed: [...followed] })
        } catch (error) {
          // A full disk: at the next start the checkout is looked at again, and one with somebody's work stays as it is
          logEvent('environment.disk', { result: 'not_noted', file: ENVIRONMENT_MARKER, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
        }
      },
    },
  }
}

export function buildHost(cfg: Dirs & Pick<RunnerConfig, 'timeScale'>, o: {
  github: Pick<GitHubAccessHandle, 'checkouts' | 'broker' | 'hostTokens' | 'onSynced'>
  secrets: () => Readonly<Record<string, string>>
  diskUsed: () => number | null
  machine: () => BuildHost['machine'] | null
  services: () => SideServices | null
  /** MCH-12: resolves when the systems of the company's network that are open for the repositories are known. */
  systemsKnown: () => Promise<void>
}): BuildHost {
  return {
    dataDir: cfg.dataDir,
    configDir: cfg.configDir,
    homeDir: cfg.homeDir,
    workspaceRoot: cfg.workspaceRoot,
    synced: async () => { await Promise.all([new Promise<void>((done) => { o.github.onSynced(done) }), o.systemsKnown()]) },
    checkouts: () => {
      const states = new Map(o.github.checkouts.status().repositories.map((r) => [r.path, r]))
      return o.github.checkouts.connected('synced').map((c) => {
        const error = states.get(c.path)?.error
        return { id: c.id, fullName: c.nameWithOwner, path: c.path, defaultBranch: c.defaultBranch, missing: c.failed === true, ...(error ? { error } : {}) }
      })
    },
    env: () => Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)),
    secrets: o.secrets,
    gitTokens: () => {
      const access = o.github.broker.current()
      return [...(access ? [access.token, ...access.installations.map((i) => i.token)] : []), ...o.github.hostTokens.current().map((e) => e.token)]
    },
    diskUsed: o.diskUsed,
    get machine() { return o.machine() ?? undefined },
    get services(): BuildHost['services'] {
      const services = o.services()
      return services ? {
        whyNot: () => services.whyNot(),
        have: (wanted, say, signal) => services.have(wanted, say, signal),
        end: async () => {
          await services.shutdown()
          return servicesDataFolder(cfg.dataDir)
        },
      } : undefined
    },
    log: (event, fields, level) => logEvent(event, fields, level),
    timeScale: cfg.timeScale,
  }
}

/** The last thing before the lease of a finished build is released: what belongs to its machine goes from the disk. */
export function leaveForCopy(cfg: Dirs): void {
  const started = performance.now()
  clearForCopy(cfg, VOLUME_IDENTITY_FILE)
  logEvent('environment.disk', { result: 'ready_to_copy', ms: Math.round(performance.now() - started) })
}
