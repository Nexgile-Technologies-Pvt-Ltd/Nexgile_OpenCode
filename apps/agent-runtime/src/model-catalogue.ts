/**
 * Every model that an area can choose (MDL-4): what each one costs, reads, can and when it ends, what the tests of the area say about it, and which roles have it
 * now. `routes/models.ts` gives it out. The price is the one with which a run and the page of the costs count: they all ask `pricesFor`.
 */
import type { PartSince } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import {
  endFor, factsOf, lacksLabels, listedModels, type LevelModel, type ModelChoice, type ModelFacts, type ModelOfList, modelsInOrder, type PriceSource, pricesFor, profileOf, stateOfEnd, type StateOfEnd, testedAs,
  type TestedAs, toolsIn,
} from '@nexgile/agent-runtime/models'
import { type NotAllowed, notAllowed } from '@nexgile/agent-runtime/organization-rules'
import { agentsWithTools, labelsMissing, type ReleaseTests } from '@nexgile/agent-runtime/releases'
import { type EndedTestsRow, getArea, listSettingProposals, type ModelTestState } from '@nexgile/agent-runtime/store'
import { type ModelInTests, type NumbersOfModel, rolesAtWork } from '@nexgile/agent-spec/test-report'
import { hasName } from './area-settings/names.ts'
import { hasFeature } from './features.ts'
import { placeOf } from './models-of-area.ts'
import type { ModelBefore } from './models-before.ts'
import { asPromised } from './models-part.ts'
import type { Runtime } from './runtime.ts'

/** One answer has so many models: first those that somebody uses, then those that the area says something about, then those with tests. */
export const MOST_MODELS = 5_000
/** Of the results of one model, the newest ones. */
const MOST_RESULTS = 20
const MOST_PACKAGES = 200
/** Of the agents that somebody can choose for. */
const MOST_AGENTS = 500
const MOST_BEFORE = 20

type Said = { at: Date; by: string }
export interface PriceNow {
  input: string
  output: string
  from: 'settings' | 'list'
  /** Since when a price that somebody saved on a page counts. */
  changed: Pick<PartSince, 'at' | 'by'> | null
}
/** `test`: the last test of this model by this area. `settings`: the area has written it down. `list`: the list that comes with the program. */
export interface Known {
  yes: boolean
  from: 'test' | 'settings' | 'list'
}
/** What the model does for a role. `next`: it steps in. */
export type PlaceInRole = 'first' | 'next' | LevelModel
export interface UsedIn {
  role: string
  as: PlaceInRole
  /** What a call of this role costs with it. */
  price: PriceNow | null
}
export interface ModelToChoose {
  connection: string
  model: string
  knownAs: string | null
  title: string | null
  writes: TestedAs
  /** What it costs in a role that says no price of its own. Null: nobody has said one, or it runs on this machine. */
  price: PriceNow | null
  listed: { input: string; output: string } | null
  /** Who says what the list has, and when somebody read it. Null: the list that comes with the program. */
  source: PriceSource | null
  /** Its maker says that it is there for tries, and can go without a word. */
  onlyTries: boolean
  /** What one picture costs at most in US dollars. Null: it makes none. */
  perPicture: string | null
  reads: number | null
  answers: number | null
  tools: Known | null
  /** Its maker holds an answer to a JSON Schema. A test says whether an answer has fitted. */
  shape: Known | null
  pictures: Known | null
  streams: Known | null
  /** The part of the world in which Amazon Bedrock may answer, such as `eu`. */
  profile: string | null
  ends: { day: string; isFixed: boolean; instead: string | null; from: 'settings' | 'list'; state: StateOfEnd } | null
  usedIn: UsedIn[]
  /** Of a model that no role has now: where it worked before, and what its last role said of it that the area does not say itself, such as its price. */
  before: { roles: string[]; said: Json } | null
  notAllowed: NotAllowed | null
  /** The labels that the area asks of every model and that the connection does not have. */
  lacks: string[]
  /** What the area says of it. `change`: the number that a new change names. `isLocked`: only the settings file changes it. */
  facts: { key: string; value: Json; isOfFile: boolean; isLocked: boolean; change: number | null; waits: Said | null } | null
  headline: Headline | null
  results: ResultOfModel[]
}
type Numbers = Omit<NumbersOfModel, 'runs'> & { /** Null: nobody has said it. */ runs: number | null }
export interface ResultOfModel extends Pick<ModelInTests, 'version' | 'role' | 'as' | 'at'>, Pick<ReleaseTests, 'package' | 'title' | 'isActive'> {
  /** Null: tests that somebody started from the page, of a version that no release here has. */
  release: string | null
  /** Of the release. `version` is the one that the vendor named. */
  releaseVersion: string
  numbers: Numbers
  agents: Array<{ id: string; title: string; numbers: Numbers }>
}
/** The newest tests of each package together. `isPart`: another model answered a part of the requests in all of them. */
export interface Headline {
  tests: number
  right: number
  packages: number
  isPart: boolean
}
/** An agent of an active release, and what its model has to have. */
export interface AgentToChooseFor {
  package: string
  packageTitle: string
  id: string
  title: string
  role: string
  labels: string[]
  tools: boolean
  /** Somebody may write to it, so it answers in the chat of Studio too. */
  talks: boolean
}

type Base = Pick<Runtime, 'clock' | 'settings' | 'areaSettings' | 'settingsDesk' | 'releases' | 'modelTests' | 'store' | 'organizationRules' | 'priceDates' | 'modelsBefore' | 'wantedTests'>
const idOf = ({ connection, model }: Pick<ModelChoice, 'connection' | 'model'>): string => JSON.stringify([connection, model])

/** Each model that a call with this role can reach, and what it does there. */
function placesIn(choice: ModelChoice): Array<{ as: PlaceInRole; one: ModelChoice }> {
  const { thinking, levels } = choice
  const inOrder = modelsInOrder(choice).map((one, index) => ({ as: index === 0 ? ('first' as const) : ('next' as const), one }))
  const ofLevels = (['easy', 'hard', 'decides'] as const).flatMap((as) => (levels?.[as] ? [{ as, one: { ...levels[as], thinking } }] : []))
  return [...inOrder, ...ofLevels]
}

export async function catalogueOf(runtime: Base, area: string) {
  const { clock, settings, areaSettings, settingsDesk, releases, modelTests, store, organizationRules, priceDates, modelsBefore, wantedTests } = runtime
  const [connections, choices, facts] = [areaSettings.of(area, 'modelConnections'), areaSettings.of(area, 'models'), areaSettings.of(area, 'modelFacts')]
  const ofFile = settings.areas.find(({ id }) => id === area)
  const canChange = hasFeature(settings, area, 'settings') && !hasName(ofFile?.locked ?? [], 'modelFacts')
  const [active, tested, tests, asked, priceSince, had, { timeZone, proposals }, lists] = await Promise.all([
    releases.activeReleases(area),
    modelTests.known(area),
    releases.testedModels(area),
    wantedTests.reported(area),
    priceDates.of(area),
    modelsBefore.of(area),
    store.inArea(area, async (tx) => ({ timeZone: (await getArea(tx))!.timeZone, proposals: canChange ? await listSettingProposals(tx) : [] }), 'models.catalogue'),
    Promise.all(Object.entries(connections).map(async ([name, connection]) => [name, await listedModels(connection)] as const)),
  ])
  const today = dayOf(clock.now(), timeZone)
  const allowed = organizationRules.held?.models ?? null

  // one entry for each name at each connection, whoever says it: a role, the area, or the list
  const found = new Map<string, { connection: string; model: string; listed: ModelOfList | null; used: Array<{ role: string; as: PlaceInRole; one: ModelChoice }>; facts: { key: string; value: ModelFacts } | null; before: ModelBefore[] }>()
  const entry = (connection: string, model: string) => {
    const id = idOf({ connection, model })
    const known = found.get(id) ?? { connection, model, listed: null, used: [], facts: null, before: [] }
    found.set(id, known)
    return known
  }
  for (const [role, choice] of Object.entries(choices)) for (const { as, one } of placesIn(choice)) entry(one.connection, one.model).used.push({ role, as, one })
  for (const [key, value] of Object.entries(facts)) if (Object.hasOwn(connections, value.connection)) entry(value.connection, value.model).facts = { key, value }
  // whoever has chosen another one finds the old one again, with its tests
  for (const one of had) entry(one.one.connection, one.one.model).before.push(one)
  for (const [connection, list] of lists) for (const one of list) entry(connection, one.model).listed = one

  const results = resultsByModel(tests, asked, active)
  const testsOf = Map.groupBy([...tested.values()].filter(({ test }) => test !== null), idOf)
  const all = [...found.values()].filter(({ connection }) => Object.hasOwn(connections, connection))
  const order = ({ used, facts, before, model }: (typeof all)[number]): number => (used.length > 0 ? 0 : facts ? 1 : before.length > 0 || results.has(model) ? 2 : 3)
  const shown = all.map((one) => ({ one, at: order(one) })).toSorted((a, b) => a.at - b.at || (a.one.model < b.one.model ? -1 : a.one.model > b.one.model ? 1 : a.one.connection < b.one.connection ? -1 : 1)).map(({ one }) => one)

  const models = await Promise.all(shown.slice(0, MOST_MODELS).map(async ({ connection: name, model, listed, used, facts: own, before }): Promise<ModelToChoose> => {
    const connection = connections[name]!
    // what a role says counts. Of a model that no role has any more, what the last one said
    const inRoles = used.length > 0 ? used : before
    const old = used.length > 0 ? undefined : before[0]?.one
    const knownAs = inRoles.find(({ one }) => one.knownAs !== undefined)?.one.knownAs ?? null
    const alone: ModelChoice = { connection: name, model, thinking: 'off', ...(knownAs !== null && { knownAs }), ...((own?.value.prices ?? old?.prices) && { prices: own?.value.prices ?? old?.prices }) }
    const ofList = listed ?? (await pricesFor(connection, alone)).listed
    const priceIn = async (role: string | null, one: ModelChoice): Promise<PriceNow | null> => {
      const { prices } = await pricesFor(connection, one)
      return prices && { input: prices.input, output: prices.output, from: prices.from, changed: prices.from === 'settings' ? priceSince(role, one) : null }
    }
    const said = <Name extends 'contextTokens' | 'maxOutputTokens'>(what: Name): number | null => used.find(({ one }) => one[what] !== undefined)?.one[what] ?? own?.value[what] ?? old?.[what] ?? ofList?.[what] ?? null
    const known = newestLines(testsOf.get(idOf({ connection: name, model })) ?? [])
    const sees = used.find(({ one }) => one.sees !== undefined)?.one.sees ?? own?.value.sees ?? old?.sees
    const end = endFor(connection, { connection: name, model, knownAs: knownAs ?? undefined }, facts)
    const state = stateOfEnd(end, today)
    const ofModel = results.get(model) ?? []
    const stored = own ? areaSettings.stored(area).get(`modelFacts.${own.key}`) : undefined
    const setting = own && canChange ? settingsDesk.one(area, `modelFacts.${own.key}`) : null
    const waiting = own ? proposals.find((proposal) => proposal.name === `modelFacts.${own.key}`) : undefined
    return {
      connection: name, model, knownAs, title: listed?.title ?? null,
      writes: inRoles.map(({ role, one }) => testedAs(role, one)).find((as) => as !== 'writes') ?? 'writes',
      price: await priceIn(null, alone),
      perPicture: inRoles.find(({ one }) => one.pictures)?.one.pictures?.price ?? null,
      listed: ofList?.prices ? { input: ofList.prices.input, output: ofList.prices.output } : null,
      source: ofList?.source ?? null, onlyTries: ofList?.onlyTries === true,
      reads: said('contextTokens'), answers: said('maxOutputTokens'),
      // what a test of this area has seen comes first: a list can be wrong about a deployment
      tools: firstKnown(known.tool, own?.value.tools, ofList?.tools ?? null),
      shape: firstKnown(known.shape, undefined, ofList?.shape ?? null),
      pictures: sees !== undefined ? { yes: sees, from: 'settings' } : firstKnown(known.picture, undefined, ofList?.sees ?? null),
      streams: firstKnown(known.stream, own?.value.streams, ofList ? true : null),
      profile: connection.kind === 'amazon-bedrock' ? profileOf(model) : null,
      ends: end && state && { ...end, state },
      usedIn: await Promise.all(used.map(async ({ role, as, one }) => ({ role, as, price: await priceIn(role, one) }))),
      before: old ? { roles: [...new Set(before.map(({ role }) => role))].slice(0, MOST_BEFORE), said: saidBefore(old, own?.value ?? null) } : null,
      notAllowed: notAllowed(allowed, { model, knownAs }, asPromised(settings, area, name, connection)),
      lacks: lacksLabels(connection, ofFile?.modelLabels ?? []),
      facts: own && {
        key: own.key, value: own.value as unknown as Json, isOfFile: !stored || stored.not !== null || stored.row.value === null, isLocked: setting?.isLocked ?? true, change: setting?.change?.row.number ?? null,
        waits: waiting ? { at: waiting.at, by: waiting.by } : null,
      },
      headline: headlineOf(ofModel),
      results: shortened(ofModel),
    }
  }))
  return {
    timeZone, today, canChange, more: Math.max(0, all.length - MOST_MODELS),
    connections: Object.entries(connections).map(([name, connection]) => ({ name, kind: connection.kind, labels: [...connection.labels], at: connection.kind === 'on-this-machine' ? null : placeOf(connection) })),
    agents: agentsOf(active).slice(0, MOST_AGENTS),
    reports: tests.length,
    models,
  }
}

/** What goes with a model from its last role into the next one, because nothing else keeps it. */
function saidBefore(one: ModelChoice, facts: ModelFacts | null): Json {
  const names = ['prices', 'contextTokens', 'maxOutputTokens', 'sees'] as const
  return Object.fromEntries(names.flatMap((name) => (one[name] === undefined || facts?.[name] !== undefined ? [] : [[name, one[name]]]))) as Json
}

/** What the tests say, by the exact name of the model, the newest first. A report names the model and not the connection. */
function resultsByModel(tests: readonly ReleaseTests[], asked: readonly EndedTestsRow[], active: Awaited<ReturnType<Base['releases']['activeReleases']>>): Map<string, ResultOfModel[]> {
  const ofReleases = tests.flatMap(({ models, version: releaseVersion, release, package: name, title, isActive }) => models.map(({ name: model, values: _, ...one }) => ({ model, result: { ...one, release, releaseVersion, package: name, title, isActive } satisfies ResultOfModel })))
  // whoever has given a role another model and let the tests run again reads here how they went, before a release has their report
  const ofPage = asked.flatMap(({ package: name, testedDigest, testedVersion: releaseVersion, askedAt, endedAt, tests: count, testsRight: right, models, byModel }) => {
    const pkg = active.find((one) => one.pkg.manifest.name === name)?.pkg
    const roles = pkg && new Set(rolesAtWork(pkg))
    // those that ended before the numbers of each model were written down have only the ones of all
    const worked = byModel ?? Object.entries((models ?? {}) as Record<string, { name: string; version: string | null }>).flatMap(([role, { name: model, version }]) =>
      (roles && !roles.has(role) ? [] : [{ name: model, version, role, as: 'role' as const, at: endedAt.toISOString(), numbers: { tests: count, right, runs: null, costUsd: null, ms: null }, agents: [] }]))
    return worked.flatMap(({ name: model, version, role, as, at, numbers, agents }) => {
      const isKnown = tests.some((one) => one.digest === testedDigest && one.at >= askedAt.toISOString() && one.models.some((there) => there.name === model && there.role === role && there.as === as))
      return isKnown ? [] : [{ model, result: { version, role, as, at, numbers, agents, release: null, releaseVersion, package: name, title: pkg?.manifest.title ?? name, isActive: false } satisfies ResultOfModel }]
    })
  })
  const all = [...ofReleases, ...ofPage].toSorted((a, b) => (a.result.at < b.result.at ? 1 : a.result.at > b.result.at ? -1 : 0))
  return new Map([...Map.groupBy(all, ({ model }) => model)].map(([model, some]) => [model, some.map(({ result }) => result)]))
}

const isWhole = ({ as }: Pick<ResultOfModel, 'as'>): boolean => as === 'role' || as === 'reserve'

/** The newest of each package with which the headline counts, whatever there is, and the others as long as there are few. */
export function shortened(results: readonly ResultOfModel[]): ResultOfModel[] {
  const newest = new Set([...Map.groupBy(results, (one) => JSON.stringify([one.package, isWhole(one)])).values()].map(([first]) => first!))
  return results.filter((one, index) => index < MOST_RESULTS || newest.has(one)).slice(0, MOST_PACKAGES)
}

/** The newest result of each package: tests with the model alone, and only without any of them those in which it answered the easy or the hard requests. */
export function headlineOf(results: readonly ResultOfModel[]): Headline | null {
  const whole = results.filter(isWhole)
  const some = whole.length > 0 ? whole : results
  const newest = [...Map.groupBy(some, (one) => one.package).values()].map(([first]) => first!)
  if (newest.length === 0) return null
  return { tests: newest.reduce((sum, { numbers }) => sum + numbers.tests, 0), right: newest.reduce((sum, { numbers }) => sum + numbers.right, 0), packages: newest.length, isPart: whole.length === 0 }
}

type Lines = Record<'tool' | 'picture' | 'stream' | 'shape', boolean | undefined>
/** What the newest test with an answer says, whatever values it had: another temperature does not teach a model to see. */
function newestLines(states: readonly ModelTestState[]): Lines {
  const tests = states.flatMap(({ test }) => test ?? []).toSorted((a, b) => b.at.getTime() - a.at.getTime())
  const line = (name: 'picture' | 'stream' | 'shape'): boolean | undefined => tests.map(({ lines }) => lines[name]?.state).find((state) => state === 'yes' || state === 'no')?.startsWith('yes')
  return { tool: tests.map((test) => toolsIn(test)?.calls).find((calls) => calls !== undefined), picture: line('picture'), stream: line('stream'), shape: line('shape') }
}

/** `listed` null: the list does not say it. */
function firstKnown(tested: boolean | undefined, own: boolean | undefined, listed: boolean | null): Known | null {
  if (tested !== undefined) return { yes: tested, from: 'test' }
  if (own !== undefined) return { yes: own, from: 'settings' }
  return listed === null ? null : { yes: listed, from: 'list' }
}

/** The agents of the active releases with what their model has to have. A helper needs the labels of those that ask it too. */
function agentsOf(active: Awaited<ReturnType<Base['releases']['activeReleases']>>): AgentToChooseFor[] {
  return active.flatMap(({ pkg }) => {
    const { name, title: packageTitle } = pkg.manifest
    const asked = labelsMissing(pkg, (_, labels) => labels)
    const withTools = new Set(Object.values(pkg.agents).flatMap(({ model }) => agentsWithTools(pkg, model)))
    return Object.values(pkg.agents).map(({ id, title, model: role, chat }) => ({ package: name, packageTitle, id, title, role, labels: asked.find((one) => one.agent === id && one.role === role)?.labels ?? [], tools: withTools.has(id), talks: chat !== undefined }))
  }).toSorted((a, b) => a.title.localeCompare(b.title, 'en') || (a.id < b.id ? -1 : 1))
}

