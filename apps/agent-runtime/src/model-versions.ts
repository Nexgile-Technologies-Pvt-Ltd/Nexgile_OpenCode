/** Tells the operators that another model answers behind the same name, and whose tests ran with the one before (docs/agents/models.md#another-model-behind-the-same-name). */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { canMove, everyModel, type ModelChoice, type ModelVersions, namesOfVersions, type NewVersion, versionsIn, versionsInStore } from '@nexgile/agent-runtime/models'
import type { StoredReleases, TestsForModels } from '@nexgile/agent-runtime/releases'
import { changesAround, type JudgeOfSetting, type ModelChange, rolesAround } from '@nexgile/agent-runtime/quality'
import { addTrouble, getArea, listModelVersions, type ModelVersionRow, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { errorWords, type Log } from './log.ts'

/** A message names so many releases, and counts the others. */
const MOST_NAMED = 5

interface VersionsBase {
  areaSettings: AreaSettingsNow
  store: Store
  clock: Clock
  releases: Pick<StoredReleases, 'activeReleases' | 'testsForModels'>
  log: Log
}

/** What answers here now behind a name of a role. Empty: nobody knows it. */
export type AnswersHere = (model: string) => string[]
export const answersHere = (rows: readonly ModelVersionRow[], choice: ModelChoice | null | undefined): AnswersHere => (model) =>
  choice ? everyModel(choice).filter((one) => one.model === model).flatMap((one) => namesOfVersions(versionsIn(rows, one))) : []

/** The tests of a role ran with a version of its model that gives no answers here now. Null: they did not, or nobody knows it. */
export function otherVersion(tested: TestsForModels['versions'], role: string, here: AnswersHere): string | null {
  const other = tested.find((one) => {
    const now = one.role === role ? here(one.name) : []
    return now.length > 0 && !now.includes(one.version)
  })
  return other?.version ?? null
}

export const createModelVersions = (base: VersionsBase): ModelVersions => {
  const { store, clock, log } = base
  return versionsInStore({
    store, clock,
    say: (error) => log.warn('model_versions_failed', { ...errorWords(error), says: 'Which version of a model has answered could not be written down. The next answer writes it.' }),
    async tell(news) {
      const { areaId, place, now, before } = news
      log.info('model_other_version', { area: areaId, ...place, version: now.version, before: before.version })
      const message = await sentenceOf(base, news)
      await store.inArea(areaId, (tx) => addTrouble(tx, { code: 'model.other_version', about: { ...place }, message, at: clock.now() }), 'models.other_version')
    },
  })
}

async function sentenceOf({ areaSettings, releases, store }: VersionsBase, { areaId, place: { connection, model }, now, before }: NewVersion): Promise<string> {
  const roles = Object.entries(areaSettings.of(areaId, 'models')).filter(([, choice]) => everyModel(choice).some((one) => one.connection === connection && one.model === model))
  const rows = await store.inArea(areaId, listModelVersions, 'models.versions')
  const others: string[] = []
  for (const { digest, pkg } of roles.length === 0 ? [] : await releases.activeReleases(areaId)) {
    const tests = await releases.testsForModels(areaId, digest)
    const ofThis = tests?.versions.filter(({ name }) => name === model) ?? []
    if (roles.some(([role, choice]) => otherVersion(ofThis, role, answersHere(rows, choice)) !== null)) others.push(`${pkg.manifest.name} ${pkg.manifest.version}`)
  }
  const of = areaSettings.of(areaId, 'modelConnections')[connection]
  const stays = of ? (canMove(of, model, before.version)?.stays ?? null) : null
  return [
    `The model "${model}" of the connection "${connection}" answers as "${now.version}" since ${now.since.toISOString().slice(0, 16).replace('T', ' ')} UTC, and it answered as "${before.version}" before. Nobody here has changed that: another model stands behind the same name now, and its answers can be different.`,
    others.length === 0 ? '' : `The tests of ${others.length === 1 ? 'this active release' : 'these active releases'} ran with another one: ${others.toSorted().slice(0, MOST_NAMED).join(', ')}${others.length > MOST_NAMED ? ` and ${others.length - MOST_NAMED} more` : ''}. Run them again on the page "Models".`,
    stays === null ? '' : `With the name "${stays}" in the settings you get the one before, as long as its maker has it.`,
  ].filter((words) => words !== '').join(' ')
}

type ChangesBase = Pick<VersionsBase, 'areaSettings' | 'store'> & { releases: Pick<StoredReleases, 'activeReleases'> }
/** On which days another model began to answer for an agent of an active release, or for these judges. What the area knows is read once, for all that are asked after. */
export async function modelChangesIn({ areaSettings, store, releases }: ChangesBase, area: string): Promise<(of: { package: string; agent: string }, judges: readonly JudgeOfSetting[]) => ModelChange[]> {
  const { versions, timeZone } = await store.inArea(area, async (tx) => ({ versions: await listModelVersions(tx), timeZone: (await getArea(tx))!.timeZone }), 'models.changes')
  // mostly no maker has changed anything
  const active = versions.length < 2 ? [] : await releases.activeReleases(area)
  return (of, judges) => {
    const pkg = active.find(({ pkg }) => pkg.manifest.name === of.package)?.pkg
    return pkg ? changesAround({ versions, models: areaSettings.of(area, 'models'), roles: rolesAround(pkg, of.agent, judges), timeZone }) : []
  }
}
