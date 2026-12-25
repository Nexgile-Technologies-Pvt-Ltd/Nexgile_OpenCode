/** The installed releases in the program: whose keys are trusted, and the folders whose releases are installed by themselves. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { ReleaseFolder, StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

export function createReleases({ settings, store, clock }: { settings: Settings; store: Store; clock: Clock }, closing: AbortSignal): StoredReleases {
  const areas = new Map(settings.areas.map((area) => [area.id, area]))
  return new StoredReleases({
    store,
    clock,
    closing,
    keys: settings.releases.keys,
    modelRoles: (area) => new Set(Object.keys(settings.models.areas[area] ?? {})),
    isForTests: (area) => areas.get(area)?.forTests ?? false,
  })
}

/** Its start is over when each release is compared with the keys: before that, no run may go on. */
export function releasesPart({ settings, releases, clock, log }: { settings: Settings; releases: StoredReleases; clock: Clock; log: Log }): Part {
  const over = new AbortController()
  let watching: Promise<unknown> = Promise.resolve()
  return {
    name: 'releases',
    async start() {
      for (const { id: area } of settings.areas) {
        const { takenBack, trustedAgain } = await releases.followKeys(area)
        for (const release of takenBack) log.warn('release_revoked', { area, release: release.id, package: release.package, version: release.version })
        for (const release of trustedAgain) log.info('release_trusted_again', { area, release: release.id, package: release.package, version: release.version })
      }
      const folders = settings.areas.flatMap(({ id: areaId, releasesFolder: folder }) => (folder === null ? [] : [new ReleaseFolder({ areaId, folder, releases, clock, log })]))
      watching = Promise.all(folders.map((folder) => folder.run(over.signal)))
    },
    async stop() {
      over.abort()
      await watching
    },
  }
}
