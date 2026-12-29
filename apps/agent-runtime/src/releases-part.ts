/** The installed releases in the program: whose keys are trusted, what became of their tests, and the folders whose releases are installed by themselves. */
import { pause } from '@nexgile/agent-runtime/clock'
import type { CodeDesk } from '@nexgile/agent-runtime/code'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { dollarsFor, lacksInRole, reportValuesOf } from '@nexgile/agent-runtime/models'
import { FILE_LINKS, ReleaseFolder, type ReleasesOptions, StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** An exception ends with a day, tests get old after some days, and the time of a key is over one day: an hour later is soon enough. */
const LOOK_MS = 3_600_000

export function createReleases({ settings, areaSettings, store, clock, inTest, onChange, accounts, code }: { code: Pick<CodeDesk, 'whyOff'>; settings: Settings; areaSettings: AreaSettingsNow; store: Store; clock: Clock; inTest: ReleasesOptions['inTest'] } & Pick<ReleasesOptions, 'onChange' | 'accounts'>, closing: AbortSignal): StoredReleases {
  const areas = new Map(settings.areas.map((area) => [area.id, area]))
  return new StoredReleases({
    store,
    clock,
    closing,
    keys: settings.releases.keys,
    // the values of a model count where the area can change them. Elsewhere the reports from before go on as they are
    models: (area) => Object.fromEntries(Object.entries(areaSettings.of(area, 'models')).map(([role, choice]) => [role, hasFeature(settings, area, 'models') ? { name: choice.model, values: reportValuesOf(choice) } : choice.model])),
    lacksLabels: (area, role, labels) => {
      const choice = areaSettings.of(area, 'models')[role]
      return choice ? lacksInRole(areaSettings.of(area, 'modelConnections'), choice, labels) : []
    },
    dollarsFor: dollarsFor(settings.models),
    isForTests: (area) => areas.get(area)?.forTests ?? false,
    leftOut: (area) => areas.get(area)?.connectionsLeftOut ?? [],
    features: (area) => {
      const own = areas.get(area)
      return own ? [...own.features, ...(own.files.linkMinutes === null ? [] : [FILE_LINKS])] : []
    },
    ...(accounts && { accounts }),
    ...(!inTest && { whyNoCode: async (area) => {
      const off = await code.whyOff(area)
      return off && `${off.message}${off.code === 'not_allowed' ? ' One of them can do it on the page "Sealed box".' : ''}`
    } }),
    ...(onChange && { onChange }),
    ...(inTest && { inTest }),
  })
}

/** Its start is over when each release is compared with the keys, and the area has the starts of the active ones: before that, no run may go on or begin. */
export function releasesPart({ settings, areaSettings, releases, clock, log }: { settings: Settings; areaSettings: AreaSettingsNow; releases: StoredReleases; clock: Clock; log: Log }): Part {
  const over = new AbortController()
  let watching: Promise<unknown> = Promise.resolve()

  const lookAtTests = async (area: string): Promise<void> => {
    try {
      for (const { release, reasons } of await releases.lookAtTests(area)) log.warn('release_tests', { area, release: release.id, package: release.package, version: release.version, why: reasons.map(({ code }) => code).join(', ') })
    } catch (err) {
      log.error('release_tests_failed', { area, ...errorWords(err) })
    }
  }
  const look = async (): Promise<void> => {
    while (!over.signal.aborted) {
      for (const { id: area } of settings.areas) {
        await lookAtTests(area)
        await releases.lookAtKeyEnds(area).catch((err: unknown) => log.warn('release_keys_not_looked_at', { area, ...errorWords(err) }))
      }
      await pause(clock, LOOK_MS, over.signal).catch(() => {})
    }
  }

  // the tests of a release say nothing about another model: whoever changes one in the Console sees at once which releases it concerns
  let looking: Promise<void> = Promise.resolve()
  const heard = areaSettings.onChange(({ areaId, names }) => {
    if (names.some((name) => name.startsWith('models.'))) looking = looking.then(() => lookAtTests(areaId))
  })

  return {
    name: 'releases',
    async start() {
      for (const { id: area } of settings.areas) {
        const { takenBack, trustedAgain } = await releases.followKeys(area)
        for (const release of takenBack) log.warn('release_revoked', { area, release: release.id, package: release.package, version: release.version })
        for (const release of trustedAgain) log.info('release_trusted_again', { area, release: release.id, package: release.package, version: release.version })
        for (const release of await releases.followStarts(area)) log.warn('release_not_read', { area, release })
        for (const { release, missing } of await releases.lookAtNeeds(area)) {
          log.warn('release_lacks', { area, release: release.id, package: release.package, version: release.version, connections: missing.connections.join(', '), models: missing.models.join(', '), ...(missing.labels.length > 0 && { labels: missing.labels.map(({ role, labels }) => `${role}: ${labels.join(' ')}`).join(', ') }), rates: missing.rates.join(', '), ...(missing.features.length > 0 && { features: missing.features.join(', ') }) })
        }
      }
      const folders = settings.areas.flatMap(({ id: areaId, releasesFolder: folder }) => (folder === null ? [] : [new ReleaseFolder({ areaId, folder, releases, clock, log })]))
      watching = Promise.all([look(), ...folders.map((folder) => folder.run(over.signal))])
    },
    async stop() {
      heard()
      over.abort()
      await Promise.all([watching, looking])
    },
  }
}
