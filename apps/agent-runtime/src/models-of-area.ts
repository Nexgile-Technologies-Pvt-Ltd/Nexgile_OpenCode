/** The models of an area by their roles, with all that says whether and for whom each one can work (MDL-2). `routes/models.ts` gives it out. */
import type { PartSince } from '@nexgile/agent-runtime/area-settings'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import type { ConnectionSettings, LevelModel, ModelChoice, ModelPrices, ModelSettings } from '@nexgile/agent-runtime/models'
import { ASKED_WITHIN_MS, canMove, type CanMove, DRAFT_ROLE, EMBEDDING_ROLE, isRoleOfSearch, knownLeftOut, lacksLabels, makesPictures, modelsInOrder, mostTemperature, PICTURE_ROLE, type PriceSource, pricesFor, reportValuesOf, SLOW_AFTER_SECONDS, SORTING_ROLE, type StepInReason, testedAs, toolsIn, toolsInList, versionsIn, type VersionsOfModel, writesTexts } from '@nexgile/agent-runtime/models'
import { type HeldRules, type NotAllowed, notAllowed } from '@nexgile/agent-runtime/organization-rules'
import { agentsWithTools, labelsMissing, modelsOf } from '@nexgile/agent-runtime/releases'
import { pricesOfSearch, type SearchPrices } from '@nexgile/agent-runtime/search'
import type { OpenStop } from '@nexgile/agent-runtime/stops'
import { getArea, type LevelsOfMonth, levelsSince, type KnownModelRow, listModelVersions, type ModelVersionRow, listModelTroubles, listSettingProposals, type ModelTestRow, type ModelTestState } from '@nexgile/agent-runtime/store'
import { firstDayOf, monthOf } from '@nexgile/agent-runtime/usage'
import { type AgentPackage, modelLabelsOf, PICTURE_KIND } from '@nexgile/agent-spec/schema'
import { type LevelsRefusal, type ReportNumbers, rolesAtWork } from '@nexgile/agent-spec/test-report'
import { answersHere } from './model-versions.ts'
import { asPromised } from './models-part.ts'
import { hasName } from './area-settings/names.ts'
import { hasFeature } from './features.ts'
import type { Runtime } from './runtime.ts'
import { type LastTests, lastTestsOf, type TestsAgain, whyAgain } from './tests-again.ts'

/** Of the models of one connection that were tested, the page shows so many. */
const MOST_TESTED = 20
/** Of the agents that a model does not work for, the page shows so many. */
export const MOST_NOT_FOR = 50
/** Of the agents of a role, the page can choose among so many. */
const MOST_AGENTS = 200

export interface NotFor {
  package: string
  /** Null: all agents of the package that have this role. */
  agent: string | null
  why: 'labels' | 'tests' | 'tools'
  labels: string[]
}

/** In US dollars for one million tokens. */
interface Amounts {
  input: string
  output: string
  /** For a thousand searches: of a model that sorts, and is paid for each. */
  searches?: string
  /** For a million letters: of a model that makes vectors, and whose vendor counts these in place of tokens. */
  letters?: string
}

export interface ModelOfRole {
  connection: string
  model: string
  knownAs: string | null
  when: StepInReason[] | null
  /** `changed`: since when a price that somebody saved on a page counts. Null: it stands in the settings file, or in the list. */
  price: (Amounts & { from: 'settings' | 'list'; changed: Pick<PartSince, 'at' | 'by'> | null }) | null
  /** What the list that comes with the program says. */
  listed: Amounts | null
  /** The most tokens that it reads and writes at once. Null: neither the settings nor the list say it. `listed`: what the list that comes with the program says. */
  limits: { reads: number | null; writes: number | null; listed: { reads: number | null; writes: number | null } | null }
  /** Who says what the list has, and when somebody read it. Null: it is the list that comes with the program (`PRICE_LIST`), or it does not have the model. */
  source: PriceSource | null
  /** Its maker says that it is there for tries, and can go without a word. */
  onlyTries: boolean
  sees: { pictures: boolean; from: 'settings' | 'list' } | null
  doesNotTake: Array<'temperature' | 'top_p'>
  /** What its maker calls the one that answers behind this name. Null: only the name itself, or nobody has asked it yet. */
  version: VersionsOfModel | null
  /** Another model can come behind this name without a change here. Null: it cannot, or nobody knows it. */
  moves: CanMove | null
  test: ModelTestRow | null
  isTesting: boolean
  /** `nextTryAt` null: nobody holds the next call back, so whoever needs it asks. */
  away: (Pick<KnownModelRow, 'reason' | 'since' | 'message'> & { nextTryAt: Date | null }) | null
  stopped: { by: string | null; reason: string; allowsReserve: boolean } | null
  staysOut: 'not_tested' | 'test_failed' | 'no_price' | null
  /** The rules of the organisation keep it from every agent. `labels`: those that its connection lacks; empty: its name is not allowed. */
  notAllowed: NotAllowed | null
  notFor: NotFor[]
}

/** One of the models that answer easy or hard requests, or that say how hard one is. */
export interface ModelOfLevel {
  connection: string
  model: string
  knownAs: string | null
  price: ModelOfRole['price']
  listed: ModelOfRole['listed']
  source: ModelOfRole['source']
  onlyTries: boolean
  version: ModelOfRole['version']
  moves: ModelOfRole['moves']
  test: ModelTestRow | null
  isTesting: boolean
  stopped: ModelOfRole['stopped']
  /** Why no request goes to it. Then all of them stay with the model of the role. */
  staysOut: 'no_price' | 'not_allowed' | null
  /** The agents that ask for labels that its connection lacks. */
  notFor: NotFor[]
}
export type ShortNumbers = Pick<ReportNumbers, 'tests' | 'right' | 'runs' | 'costUsd' | 'ms'>
/** What the tests of an active release say about them. */
export interface LevelsOfRelease {
  package: string
  version: string
  /** Null: its easy requests go to the model for them. */
  why: LevelsRefusal | null
  message: string | null
  /** The same tests with the model of the role alone, and with the levels. Null: they did not run. */
  compared: { without: ShortNumbers; with: ShortNumbers; steps: LevelsOfMonth['steps'] } | null
}
export interface LevelsOfArea {
  on: boolean
  easy: ModelOfLevel
  hard: ModelOfLevel | null
  decides: ModelOfLevel | null
  sureFrom: number
  mayFall: number
  notFor: string[]
  month: LevelsOfMonth
  /** An area for tests needs none: there it works at once. */
  needsTests: boolean
  releases: LevelsOfRelease[]
}

/** An active release whose agents or steps ask this role. */
export interface UserOfRole {
  package: string
  title: string
  version: string
  /** The agents with this role. Empty: steps of its workflows ask the model by themselves. */
  agents: Array<{ id: string; title: string }>
  /** Null: this is an area for tests, where a release needs no test report. */
  tests: { at: Date | null; again: TestsAgain | null; last: LastTests | null } | null
}

/** The role that most agents have comes first, and those without agents at the end. */
const LAST_ROLES = ['reserve', 'judge', EMBEDDING_ROLE, SORTING_ROLE, DRAFT_ROLE, PICTURE_ROLE]
/** The agents of a package whose answers come from this role, and for the role of the pictures those that can have one made. */
const agentsWith = (pkg: AgentPackage, role: string, choice: ModelChoice | null) =>
  Object.values(pkg.agents).filter((agent) => agent.model === role || (role === PICTURE_ROLE && (choice === null || makesPictures(role, choice)) && agent.write_files?.kinds?.includes(PICTURE_KIND) === true))
const placeInList = (role: string): number => (role === 'main' ? -1 : LAST_ROLES.indexOf(role) + 1)

type Known = ReadonlyMap<string, ModelTestState>
type Release = { digest: string; pkg: AgentPackage }
type AreaBase = Pick<Runtime, 'clock' | 'settings' | 'areaSettings' | 'settingsDesk' | 'releases' | 'modelConnections' | 'modelTests' | 'store' | 'switches' | 'organizationRules' | 'wantedTests' | 'priceDates'>

/** Where the data goes, without the rest of the address: a path can say more than others need to know. */
export function placeOf(connection: Exclude<ConnectionSettings, { kind: 'on-this-machine' }>): string {
  const { address } = connection
  if (connection.kind === 'amazon-bedrock' && address === undefined) return connection.region
  if (connection.kind === 'google-vertex' && address === undefined) return connection.location
  return new URL(address!).host
}

export async function rolesOfArea(runtime: AreaBase, area: string) {
  const { clock, settings, areaSettings, releases, modelConnections, modelTests, store, switches, settingsDesk, organizationRules, wantedTests, priceDates } = runtime
  const connections = areaSettings.of(area, 'modelConnections')
  const choices = areaSettings.of(area, 'models')
  const canChange = hasFeature(settings, area, 'settings')
  const ofFile = settings.areas.find(({ id }) => id === area)
  const [active, asked, known, stops, priceSince, { timeZone, states, versions, proposals, months }] = await Promise.all([
    releases.activeReleases(area),
    wantedTests.of(area),
    modelTests.known(area),
    switches.list(area),
    priceDates.of(area),
    store.inArea(area, async (tx) => {
      const { timeZone } = (await getArea(tx))!
      const months = Object.values(choices).some(({ levels }) => levels) ? await levelsSince(tx, { from: firstDayOf(monthOf(dayOf(clock.now(), timeZone))), timeZone }) : new Map<string, LevelsOfMonth>()
      return { timeZone, months, states: await listModelTroubles(tx, new Date(0)), versions: await listModelVersions(tx), proposals: canChange ? await listSettingProposals(tx) : [] }
    }, 'models.of_area'),
  ])
  const standing = await modelConnections.states(area, known)
  const reports = new Map(await Promise.all(active.map(async ({ digest }) => [digest, await releases.testsForModels(area, digest)] as const)))
  // each package has the role main, so the page has it too before there is a model or a package
  const names = [...new Set(['main', ...Object.keys(choices), ...active.flatMap(({ pkg }) => [...modelsOf(pkg).needed, ...(agentsWith(pkg, PICTURE_ROLE, null).length > 0 ? [PICTURE_ROLE] : [])])])].toSorted((a, b) => placeInList(a) - placeInList(b) || (a < b ? -1 : 1))
  return {
    timeZone,
    labels: [...(ofFile?.modelLabels ?? [])],
    connections: Object.entries(connections).flatMap(([name, one]) => {
      if (one.kind === 'on-this-machine') return []
      const { tested, ...state } = standing.get(name)!
      const setting = canChange && state.from === 'page' ? settingsDesk.one(area, `modelConnections.${name}`) : null
      const newest = setting?.change?.row
      const waiting = proposals.find((proposal) => proposal.name === `modelConnections.${name}`)
      return [{
        name, kind: one.kind, labels: [...one.labels], at: placeOf(one), mostTemperature: mostTemperature(one, ''), ...state,
        // those that need somebody come first
        tested: tested.toSorted((a, b) => Number(a.problem === null) - Number(b.problem === null)).slice(0, MOST_TESTED),
        good: tested.filter(({ problem }) => problem === null).length,
        change: newest ? { number: newest.number, by: newest.by, at: newest.at, reason: newest.reason } : null,
        waits: waiting ? { by: waiting.by, at: waiting.at, reason: waiting.reason } : null,
      }]
    }),
    canAdd: canChange && !hasName(ofFile?.locked ?? [], 'modelConnections'),
    newOnes: proposals.flatMap(({ name, value, by, at, reason }) => {
      const [kind, connection] = name.split('.')
      return kind === 'modelConnections' && value !== null && !Object.hasOwn(connections, connection!) ? [{ name: connection!, by, at, reason }] : []
    }),
    roles: await Promise.all(
      names.map(async (role) => {
        const choice = Object.hasOwn(choices, role) ? choices[role]! : null
        const users = active.flatMap(({ digest, pkg }) => {
          const agents = agentsWith(pkg, role, choice)
          return agents.length === 0 ? [] : [{ digest, pkg, agents }]
        })
        const setting = canChange ? settingsDesk.one(area, `models.${role}`) : null
        const newest = setting?.change?.row
        const waiting = proposals.find(({ name }) => name === setting?.name)
        const writes = writesTexts(role, choice)
        const inOrder = choice ? modelsInOrder(choice) : []
        const here = answersHere(versions, choice)
        const { thinking = 'off', temperature, topP, agentsMaySet, slowAfter = SLOW_AFTER_SECONDS } = choice ?? {}
        const parts: Omit<RoleParts, 'inOrder' | 'next'> = { role, priceSince, users, connections, known, states, versions, stops, modelTests, releases, area, allowed: organizationRules.held?.models ?? null, promised: (name, connection) => asPromised(settings, area, name, connection) }
        const levels = choice?.levels ? await levelsOfRole(parts, choice, months.get(role) ?? NOTHING_YET, ofFile?.forTests !== true) : null
        const whyNoLevels = new Map(levels?.on ? levels.releases.map((one) => [one.package, one.why]) : [])
        const levelsSince = levels?.on ? (settingsDesk.one(area, `models.${role}`)?.change?.row.at ?? null) : null
        return {
          role, writes, thinking, slowAfter,
          keepsThinking: choice?.keepsThinking === true,
          pictures: choice?.pictures ? { price: choice.pictures.price, quality: choice.pictures.quality ?? null, mostAtOnce: choice.pictures.mostAtOnce } : null,
          agents: users.reduce((sum, { agents }) => sum + agents.length, 0),
          agentIds: [...new Set(users.flatMap(({ agents }) => agents.map(({ id }) => id)))].toSorted().slice(0, MOST_AGENTS),
          packages: users.map(({ pkg }) => pkg.manifest.name),
          usedBy: active.flatMap(({ digest, pkg }): UserOfRole[] => {
            const agents = agentsWith(pkg, role, choice)
            if (agents.length === 0 && !rolesAtWork(pkg).includes(role)) return []
            const { name, title, version } = pkg.manifest
            const [tests, last] = [reports.get(digest) ?? null, asked.get(name)]
            return [{
              package: name, title, version,
              agents: agents.map(({ id, title }) => ({ id, title })),
              // its tests ask no provider for a picture, so another model for them changes nothing in a report
              tests: tests && !makesPictures(role, choice) ? { at: tests.at, again: whyAgain(tests, role, whyNoLevels.get(name), here), last: last ? lastTestsOf(last, { digest, version }, role, (tested) => releases.otherModels(area, pkg, tested), levelsSince, here) : null } : null,
            }]
          }),
          labels: modelLabelsOf(users.flatMap(({ agents }) => agents)),
          temperature: temperature ?? null,
          topP: topP ?? null,
          mostTemperature: Math.min(2, ...inOrder.map(({ connection, model }) => mostTemperature(connections[connection]!, model))),
          agentsMaySet: { temperature: agentsMaySet?.temperature ?? null, topP: agentsMaySet?.topP ?? null },
          models: await modelsOfRole({ ...parts, inOrder, next: choice?.next ?? [] }),
          levels,
          setting: setting && { value: setting.value, may: setting.isLocked ? ('locked' as const) : ('free' as const), change: newest ? { number: newest.number, by: newest.by, at: newest.at, reason: newest.reason } : null, waits: waiting ? { by: waiting.by, at: waiting.at, reason: waiting.reason } : null },
        }
      }),
    ),
  }
}

interface RoleParts extends Pick<Runtime, 'modelTests' | 'releases'> {
  area: string
  role: string
  inOrder: readonly ModelChoice[]
  next: NonNullable<ModelChoice['next']>
  users: readonly Release[]
  connections: ModelSettings['connections']
  known: Known
  states: readonly KnownModelRow[]
  versions: readonly ModelVersionRow[]
  stops: readonly OpenStop[]
  allowed: HeldRules['models']
  /** Since when a price that somebody saved counts. */
  priceSince: Awaited<ReturnType<Runtime['priceDates']['of']>>
  /** The connection as it counts for `allowed`. */
  promised(name: string, connection: ConnectionSettings): ConnectionSettings
}

const amountsOf = (prices: Pick<ModelPrices, 'input' | 'output'> | SearchPrices): Amounts => ({
  input: prices.input, output: 'output' in prices ? prices.output : '0',
  ...('searches' in prices && prices.searches !== null && { searches: prices.searches }), ...('letters' in prices && prices.letters !== undefined && { letters: prices.letters }),
})

async function modelsOfRole({ area, role, inOrder, next, users, connections, known, states, versions, stops, modelTests, releases, allowed, promised, priceSince }: RoleParts): Promise<ModelOfRole[]> {
  const others = inOrder.slice(1)
  const questions = others.map((one) => ({ role, model: one.model, values: reportValuesOf(one), isInList: true }))
  const tested = questions.length === 0 ? [] : await Promise.all(users.map(async ({ digest, pkg }) => ({ package: pkg.manifest.name, with: await releases.testedWith(area, digest, questions) })))
  const isOfSearch = isRoleOfSearch(role)
  const facts = await Promise.all(inOrder.map((one) => pricesFor(connections[one.connection]!, one)))
  return inOrder.map((one, index) => {
    const { connection: name, model } = one
    const connection = connections[name]!
    const { listed, prices: ofWriting } = facts[index]!
    const ofSearch = isOfSearch ? pricesOfSearch(connection, one) : null
    const prices = ofSearch ? ofSearch.prices : ofWriting
    const inList = ofSearch ? ofSearch.listed : listed?.prices
    const state = known.get(modelTests.digestOf(one, connections, testedAs(role, one))!) ?? null
    const test = state?.test ?? null
    const version = versionsIn(versions, one)
    const stop = stops.find(({ covers, id }) => (covers === 'model' && id === model) || (covers === 'connection' && id === name))
    // only the list of a role waits between two calls. Without one, what was found out long ago says nothing about now
    const isHeldBack = (reason: KnownModelRow['reason']): boolean => next.length > 0 && reason !== 'refused' && reason !== 'gone'
    const away = states.find((row) => row.connection === name && row.model === model && (isHeldBack(row.reason) || Date.now() - row.triedAt.getTime() < ASKED_WITHIN_MS)) ?? null
    const lacking = users.flatMap(({ pkg }) => labelsMissing(pkg, (asks, labels) => (asks === role ? lacksLabels(connection, labels) : [])).map(({ agent, labels }) => ({ package: pkg.manifest.name, agent, why: 'labels' as const, labels })))
    return {
      connection: name, model,
      knownAs: one.knownAs ?? null,
      when: index === 0 ? null : [...next[index - 1]!.when],
      price: prices && { ...amountsOf(prices), from: prices.from, changed: prices.from === 'settings' ? priceSince(role, one) : null },
      listed: inList ? amountsOf(inList) : null,
      limits: {
        reads: one.contextTokens ?? listed?.contextTokens ?? null,
        writes: one.maxOutputTokens ?? listed?.maxOutputTokens ?? null,
        listed: listed && { reads: listed.contextTokens, writes: listed.maxOutputTokens },
      },
      source: (ofSearch ?? listed)?.source ?? null,
      onlyTries: listed?.onlyTries === true,
      sees: one.sees !== undefined ? { pictures: one.sees, from: 'settings' } : listed && { pictures: listed.sees, from: 'list' },
      doesNotTake: connection.kind === 'on-this-machine' ? [] : [...new Set([...knownLeftOut(connection, one, listed), ...((test?.leftOut ?? []) as Array<'temperature' | 'top_p'>)])],
      version,
      moves: connection.kind === 'on-this-machine' ? null : canMove(connection, model, version?.name ?? null),
      test,
      isTesting: state !== null && modelTests.isTesting(state),
      away: away && { reason: away.reason, since: away.since, nextTryAt: isHeldBack(away.reason) ? away.nextTryAt : null, message: away.message },
      stopped: stop ? { by: stop.byName, reason: stop.reason, allowsReserve: stop.allowsReserve } : null,
      // each agent has a limit for its money, so a first one without a price does the work of nobody
      staysOut: index === 0 ? (prices || isOfSearch || one.pictures ? null : 'no_price') : test === null ? 'not_tested' : test.problem ? 'test_failed' : facts[0]!.prices && !prices ? 'no_price' : null,
      notAllowed: notAllowed(allowed, one, promised(name, connection)),
      notFor: [...lacking, ...(index === 0 && ((test && toolsIn(test)) ?? toolsInList(listed))?.calls === false ? users.flatMap(({ pkg }) => agentsWithTools(pkg, role).map((agent) => ({ package: pkg.manifest.name, agent, why: 'tools' as const, labels: [] }))) : []), ...tested.flatMap((release) => (index === 0 || release.with[index - 1] ? [] : [{ package: release.package, agent: null, why: 'tests' as const, labels: [] }]))],
    }
  })
}

const NOTHING_YET: LevelsOfMonth = { steps: { easy: 0, normal: 0, hard: 0 }, usd: '0', decidesUsd: '0', normalUsd: '0', savedUsd: '0' }
const short = ({ tests, right, runs, costUsd, ms }: ReportNumbers): ShortNumbers => ({ tests, right, runs, costUsd, ms })

/** The models for the easy and the hard requests of a role, what they saved in this month, and for which releases their tests say that they may work (MDL-3). */
async function levelsOfRole(parts: Omit<RoleParts, 'inOrder' | 'next'>, choice: ModelChoice, month: LevelsOfMonth, needsTests: boolean): Promise<LevelsOfArea> {
  const { area, role, users, releases } = parts
  const levels = choice.levels!
  const { thinking, temperature, topP, agentsMaySet } = choice
  const modelOf = async (level: LevelModel): Promise<ModelOfLevel | null> => {
    const given = levels[level]
    if (!given) return null
    const [one] = await modelsOfRole({ ...parts, inOrder: [{ ...given, thinking, temperature, topP, agentsMaySet }], next: [] })
    const { connection, model, knownAs, price, listed, source, onlyTries, version, moves, test, isTesting, stopped, staysOut, notAllowed: isNotAllowed, notFor } = one!
    return { connection, model, knownAs, price, listed, source, onlyTries, version, moves, test, isTesting, stopped, staysOut: isNotAllowed ? 'not_allowed' : staysOut === null ? null : 'no_price', notFor }
  }
  const [easy, hard, decides, ofReleases] = await Promise.all([
    modelOf('easy'), modelOf('hard'), modelOf('decides'),
    Promise.all(users.map(async ({ digest, pkg }): Promise<LevelsOfRelease> => {
      const answer = await releases.levelsOf(area, digest, role, choice)
      const { compared } = answer
      return {
        package: pkg.manifest.name, version: pkg.manifest.version, why: answer.ok ? null : answer.why, message: answer.ok ? null : answer.message,
        compared: compared && { without: short(compared.without), with: short(compared.with), steps: compared.requests },
      }
    })),
  ])
  return { on: levels.on, easy: easy!, hard, decides, sureFrom: levels.sureFrom, mayFall: levels.mayFall, notFor: [...(levels.notFor ?? [])], month, needsTests, releases: ofReleases }
}
