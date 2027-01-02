/** The installed releases in the program: whose keys are trusted, what became of their tests, and the folders whose releases are installed by themselves. */
import { eachOf, pause } from '@nexgile/agent-runtime/clock'
import type { CodeDesk } from '@nexgile/agent-runtime/code'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { dollarsFor, lacksInRole, reportValuesOf, withoutTools } from '@nexgile/agent-runtime/models'
import { FILE_LINKS, ReleaseFolder, type ReleasesOptions, StoredReleases } from '@nexgile/agent-runtime/releases'
import { listModelTests, type Store } from '@nexgile/agent-runtime/store'
import type { StudioTrust } from '@nexgile/agent-runtime/studio-trust'
import { choicesNow } from './area-settings/connection-choices.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { AREAS_AT_ONCE, type Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** An exception ends with a day, tests get old after some days, and the time of a key is over one day: an hour later is soon enough. */
const LOOK_MS = 3_600_000
/** The database did not answer when a key was taken back: until then, the runs of its releases go on. */
const FOLLOW_AGAIN_MS = 2_000

export function createReleases({ settings, areaSettings, store, clock, pageKeys, inTest, onChange, accounts, code }: { code: Pick<CodeDesk, 'whyOff'>; settings: Settings; areaSettings: AreaSettingsNow; store: Store; clock: Clock; pageKeys: ReleasesOptions['pageKeys'] & {}; inTest: ReleasesOptions['inTest'] } & Pick<ReleasesOptions, 'onChange' | 'accounts'>, closing: AbortSignal): StoredReleases {
  const areas = new Map(settings.areas.map((area) => [area.id, area]))
  return new StoredReleases({
    store,
    clock,
    closing,
    keys: settings.releases.keys,
    pageKeys,
    // the values of a model count where the area can change them. Elsewhere the reports from before go on as they are
    models: (area) => Object.fromEntries(Object.entries(areaSettings.of(area, 'models')).map(([role, choice]) => [role, hasFeature(settings, area, 'models') ? { name: choice.model, values: reportValuesOf(choice) } : choice.model])),
    lacksLabels: (area, role, labels) => {
      const choice = areaSettings.of(area, 'models')[role]
      return choice ? lacksInRole(areaSettings.of(area, 'modelConnections'), choice, labels) : []
    },
    withoutTools: async (tx, role) => {
      const choice = areaSettings.of(tx.area, 'models')[role]
      return choice && hasFeature(settings, tx.area, 'models') ? withoutTools(await listModelTests(tx), areaSettings.of(tx.area, 'modelConnections'), choice) : []
    },
    dollarsFor: dollarsFor(settings.models),
    isForTests: (area) => areas.get(area)?.forTests ?? false,
    choices: choicesNow(settings, areaSettings),
    leftOut: (area) => areas.get(area)?.connectionsLeftOut ?? [],
    hasKey: (area, name, purpose) => {
      const all = areaSettings.of(area, 'secrets')
      return settings.development !== null || (Object.hasOwn(all, name) && all[name]!.purposes?.includes(purpose) === true)
    },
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
export function releasesPart({ settings, areaSettings, releases, studioTrust, clock, log }: { settings: Settings; areaSettings: AreaSettingsNow; releases: StoredReleases; studioTrust: Pick<StudioTrust, 'onChange'>; clock: Clock; log: Log }): Part {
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
        if (over.signal.aborted) break
        await lookAtTests(area)
        await releases.lookAtKeyEnds(area).catch((err: unknown) => log.warn('release_keys_not_looked_at', { area, ...errorWords(err) }))
      }
      await pause(clock, LOOK_MS, over.signal).catch(() => {})
    }
  }

  const lookAtNeeds = async (area: string, isAgain = false): Promise<void> => {
    for (const { release, missing } of await releases.lookAtNeeds(area, { isAgain })) {
      log.warn('release_lacks', { area, release: release.id, package: release.package, version: release.version, connections: missing.connections.join(', '), models: missing.models.join(', '), ...(missing.labels.length > 0 && { labels: missing.labels.map(({ role, labels }) => `${role}: ${labels.join(' ')}`).join(', ') }), ...(missing.tools.length > 0 && { withoutTools: [...new Set(missing.tools.map(({ role, model }) => `${role}: ${model}`))].join(', ') }), rates: missing.rates.join(', '), ...(missing.features.length > 0 && { features: missing.features.join(', ') }) })
    }
  }

  // the tests of a release say nothing about another model: whoever changes one in the Console sees at once which releases it concerns
  let looking: Promise<void> = Promise.resolve()
  const heard = areaSettings.onChange(({ areaId, names }) => {
    if (names.some((name) => name.startsWith('models.'))) looking = looking.then(() => lookAtTests(areaId))
    // whoever turned off what a release in use needs, or turned it on again, reads that among the troubles too
    if (names.some((name) => name.startsWith('parts.'))) looking = looking.then(() => lookAtNeeds(areaId, true)).catch((err: unknown) => log.warn('release_needs_not_looked_at', { area: areaId, ...errorWords(err) }))
  })

  const followKeys = async (area: string): Promise<void> => {
    const { takenBack, trustedAgain } = await releases.followKeys(area)
    for (const release of takenBack) log.warn('release_revoked', { area, release: release.id, package: release.package, version: release.version })
    for (const release of trustedAgain) log.info('release_trusted_again', { area, release: release.id, package: release.package, version: release.version })
  }
  // a key was trusted or taken back on a page: what that means for the releases of an area is not lost when the database is away for a moment
  let following: Promise<void> = Promise.resolve()
  const heardOfKeys = studioTrust.onChange(() => {
    following = following.then(async () => {
      for (const { id: area } of settings.areas) {
        while (!over.signal.aborted) {
          const isDone = await followKeys(area).then(() => true, (err: unknown) => {
            log.warn('release_keys_not_followed', { area, ...errorWords(err) })
            return false
          })
          if (isDone) break
          await pause(clock, FOLLOW_AGAIN_MS, over.signal).catch(() => {})
        }
      }
    })
  })

  return {
    name: 'releases',
    async start() {
      await eachOf(settings.areas, AREAS_AT_ONCE, async ({ id: area }) => {
        await followKeys(area)
        for (const release of await releases.followStarts(area)) log.warn('release_not_read', { area, release })
        await lookAtNeeds(area)
      })
      const folders = settings.areas.flatMap(({ id: areaId, releasesFolder: folder }) => (folder === null ? [] : [new ReleaseFolder({ areaId, folder, releases, clock, log })]))
      watching = Promise.all([look(), ...folders.map((folder) => folder.run(over.signal))])
    },
    async stop() {
      heard()
      heardOfKeys()
      over.abort()
      await Promise.all([watching, looking, following])
    },
  }
}
