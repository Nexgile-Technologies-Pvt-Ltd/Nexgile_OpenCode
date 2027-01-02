/** What this program knows of each setting that a page of the Console may change (BAS-2, #1981). The names stand in names.ts. */
import { type AreaChecks, joinChecks, looserChecks, NO_CHECKS, writeChecks } from '@nexgile/agent-runtime/company-checks'
import { type KeyedKind, keyedKind, oneKind, type LiveSettings, type OneKind, type SettingKind } from '@nexgile/agent-runtime/area-settings'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { type Budget, BUDGET_ID, budgetSchema } from '@nexgile/agent-runtime/budgets'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, joinPolicies, looserPlaces, withAtLeast, writeContentPolicy } from '@nexgile/agent-runtime/content-checks'
import { connectionsIn, EMBEDDING_ROLE, FACTS_ID, type FactsOfArea, factsOf, isSameReserve, type ModelChoice, modelChoice, type ModelFacts, modelFacts, type ModelSettings, MOST_FACTS, partOfRole, SAME_RESERVE, withFacts } from '@nexgile/agent-runtime/models'
import { NOT_SAID_HOW, type WrittenInArea } from '@nexgile/agent-runtime/gateway'
import { DEFAULT_OBSERVATION_DAYS } from '@nexgile/agent-runtime/observations'
import { TELLS_USE, type TellsUse } from '@nexgile/agent-spec/studio-link'
import type { StudioRules } from '@nexgile/agent-runtime/studio-link'
import { lotsOf, type Quality, QUALITY_ID, type QualityRounds, qualitySchema, USUAL_QUALITY_ROUNDS } from '@nexgile/agent-runtime/quality'
import { type PageReading, pageServiceKind, READS_HERE, USUAL_PAGE_READING } from '@nexgile/agent-runtime/recognition'
import { type TranslationsSetting, USUAL_TRANSLATIONS } from '@nexgile/agent-runtime/translations'
import { type RunQuestionsSetting, USUAL_RUN_QUESTIONS } from '@nexgile/agent-runtime/run-questions'
import { type UsageRules, USUAL_USAGE } from '@nexgile/agent-runtime/usage'
import { ASKS_NOBODY, type FilePasswords } from '@nexgile/agent-runtime/locked-files'
import { NO_NIGHT_REST, type NightRest } from '@nexgile/agent-runtime/night-rest'
import { NO_TELEPHONES, type TelephonesRule } from '@nexgile/agent-runtime/telephones'
import { NOBODY_OUTSIDE, type TestsReach } from '@nexgile/agent-spec/tests-reach'
import { NOTHING_SAID, type WorkingTime } from '@nexgile/agent-runtime/work-time'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import { tellProblems } from '../alert-problems.ts'
import { DOOR_REQUESTS_PER_MINUTE } from '../door-limit.ts'
import { AREA_VALUES, type AreaSettings, CALL_MAKERS, CONFIRM_WITHIN_DAYS, contentSchema, judgeMissing, NEEDS_A_JUDGE, NEEDS_ANSWER_SOURCES, QUESTIONS_NEED_ANSWER_SOURCES, WORK_NEEDS_ANSWER_SOURCES, NEEDS_TOPICS_SORTED, problemOfImproving, problemsOfChecks, readValue, type Settings, TAKE_BACK_SECONDS, waitingRules, withoutPlaces } from '../settings.ts'
import { type FileSizesInMb, largerSizes, lessOf, USUAL_SIZES_IN_MB } from '../files-settings.ts'
import { alertsKind } from './alerts.ts'
import { guardsKind } from './guards.ts'
import { channelsKind } from './channels.ts'
import { type AroundChoices, connectionChoicesKind } from './connection-choices.ts'
import { type AroundConnections, connectionsKind, serverRules, type ServerRules } from './connections.ts'
import { linkPlacesKind } from './link-places.ts'
import { memoryServicesKind, type OrganizationRulesAbove } from './memory-services.ts'
import { outsidePlacesKind } from './outside-places.ts'
import { pageServicesKind, readsPages } from './page-services.ts'
import { modelConnectionsKind, NO_CONNECTION, problemsWith } from './model-connections.ts'
import { modelUsers } from './model-users.ts'
import { type AroundAddresses, eventAddressesKind } from './event-addresses.ts'
import { notAllowedNow } from './not-allowed.ts'
import { reportsKind } from './reports.ts'
import { type AroundSchedules, schedulesKind } from './schedules.ts'
import { SecretUses, SETTINGS_WITH_SECRETS, type SettingWithSecrets } from './secret-uses.ts'
import { secretsKind } from './secrets.ts'
import { type AroundParts, partsKind } from '../new-parts/kind.ts'
import { partsNow, type PartsNow } from '../new-parts/now.ts'
import type { WorkLook } from '../work-look.ts'
import type { SettingOfPages } from './names.ts'

const JUDGE = 'judge'
/** The same one each time, so that nobody takes it for a new value. */
const NO_FACTS: FactsOfArea = {}
const NO_MODELS: Readonly<Record<string, ModelChoice>> = {}
type OfArea = Pick<AreaSettings, 'callMakers' | 'checks' | 'confirmWithinDays' | 'content' | 'doorRequestsPerMinute' | 'fileDays' | 'filePasswords' | 'fileSizes' | 'improvesIn' | 'nightRest' | 'observationDays' | 'pageOwners' | 'pageReading' | 'qualityRounds' | 'runQuestions' | 'takeBackSeconds' | 'telephones' | 'tellsUse' | 'tellsSources' | 'tellsWhoChanged' | 'testsFromCases' | 'testsReach' | 'translations' | 'usage' | 'work' | 'workingTime' | 'writing'>
const WITHOUT_AREA: OfArea = {
  callMakers: [...CALL_MAKERS], checks: NO_CHECKS, confirmWithinDays: CONFIRM_WITHIN_DAYS, content: DEFAULT_CONTENT_POLICY, doorRequestsPerMinute: DOOR_REQUESTS_PER_MINUTE, fileDays: false, filePasswords: ASKS_NOBODY, fileSizes: USUAL_SIZES_IN_MB, improvesIn: false, nightRest: NO_NIGHT_REST, observationDays: DEFAULT_OBSERVATION_DAYS, pageOwners: [], pageReading: USUAL_PAGE_READING, qualityRounds: USUAL_QUALITY_ROUNDS, runQuestions: USUAL_RUN_QUESTIONS, takeBackSeconds: TAKE_BACK_SECONDS, telephones: NO_TELEPHONES, tellsUse: 'no', tellsSources: false, tellsWhoChanged: false, testsFromCases: false, testsReach: NOBODY_OUTSIDE, translations: USUAL_TRANSLATIONS, usage: USUAL_USAGE, work: {}, workingTime: NOTHING_SAID, writing: NOT_SAID_HOW,
}
const withoutMissing = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, inner]) => inner !== undefined)) as T

export function areaSettingKinds({ areas, checks, models, development, signIn, folder, network, clientCertificateHeader }: Pick<Settings, 'areas' | 'checks' | 'models' | 'development' | 'signIn' | 'folder' | 'network' | 'clientCertificateHeader'>, clock: Pick<Clock, 'now'> = systemClock, rules: ServerRules = serverRules({ areas, development }), studio?: Pick<StudioRules, 'contentOf'>, around?: AroundConnections & AroundChoices, aroundSchedules?: AroundSchedules, aroundAddresses?: AroundAddresses, { memory: memoryAbove, outside: outsideAbove, cloud: cloudAbove }: OrganizationRulesAbove = {}, parts: { now: PartsNow; around?: AroundParts } = { now: partsNow({ areas }) }) {
  const kindOfCheck = (id: string): string | null => checks.find((server) => server.id === id)?.kind ?? null
  const byId = new Map(areas.map((area) => [area.id, area]))
  /** An area that the settings do not name any more is closed: for what is still read of it, the values without any setting hold. */
  const ofFile = <Name extends keyof OfArea>(name: Name) => (id: string): OfArea[Name] => byId.get(id)?.[name] ?? WITHOUT_AREA[name]
  const isInFile = (name: string) => (id: string): boolean => byId.get(id)?.written.includes(name) ?? false

  /** What the units say in Studio stands beside the file: a page can be stricter than both, and looser than none of them. */
  const joined = new Map<string, { rules: ReturnType<StudioRules['contentOf']>; content: ContentPolicy }>()
  const contentOf = (id: string): ContentPolicy => {
    const [file, rules] = [ofFile('content')(id), studio?.contentOf(id) ?? []]
    if (rules.length === 0) return file
    const known = joined.get(id)
    if (known?.rules === rules) return known.content
    const content = withAtLeast(file, rules)
    joined.set(id, { rules, content })
    return content
  }

  /** A number where less is stricter: what the file says is the most that a page can set. */
  const most = (name: 'doorRequestsPerMinute' | 'observationDays'): OneKind<number> =>
    oneKind({
      console: { how: 'stricter', than: 'written', join: Math.min },
      looser: (from, to) => (to > from ? [{ path: [], message: `is more than ${from}` }] : []),
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile(name),
      isInFile: isInFile(name),
      read: (_id, value) => readValue(AREA_VALUES[name], value),
      write: (value) => value,
    })

  const uses: SecretUses = new SecretUses({ areas, checks, models }, (): Readonly<Record<SettingWithSecrets, SettingKind>> => kinds)
  const kinds = {
    alerts: alertsKind({ areas, development, network }, clock),
    // nobody has to ask for more or less: a budget gives no right, and whoever changes one says why
    budgets: keyedKind<Budget>({
      key: BUDGET_ID,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: (id) => byId.get(id)?.budgets ?? {},
      read: (_id, value) => readValue<Budget>(budgetSchema, value),
      write: (value) => withoutMissing(value),
      // asked when somebody writes it down, and not each time it is read: a limit goes on holding when the alerts are turned off after it, only nobody is told
      look: async (id, value) => tellProblems(value, byId.get(id)?.features ?? []),
    }),
    // it says who may let the Runtime change something in a system without a workflow that somebody has signed: nobody gives that right alone
    callMakers: oneKind<string[]>({
      isThere: (id) => byId.get(id)?.features.includes('schedules') ?? false,
      console: { how: 'free' },
      second: 'always',
      forRuns: 'at_once',
      ofFile: ofFile('callMakers'),
      isInFile: isInFile('callMakers'),
      read: (_id, value) => readValue(AREA_VALUES.callMakers, value),
      write: (value) => [...value],
    }),
    channels: channelsKind({ areas, signIn }, clock),
    checks: oneKind<AreaChecks>({
      console: { how: 'stricter', than: 'always', join: joinChecks },
      looser: looserChecks,
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile('checks'),
      isInFile: isInFile('checks'),
      // a server that the file does not have any more is not asked, and the others of the value still are
      read(_id, value) {
        const problems = withoutPlaces(value, kindOfCheck)
        return problems.length > 0 ? { ok: false, problems } : readValue(AREA_VALUES.checks, value)
      },
      // one that is on already may stay in the value: nothing goes to it, and with another version of the rules it is asked again
      fits: (_id, value, now) => Object.keys(value).flatMap((id) => {
        const rule = Object.hasOwn(now('checks') as object, id) ? null : (cloudAbove?.(id) ?? null)
        return rule === null ? [] : [{ path: [id], message: rule }]
      }),
      write: (value) => writeChecks(value, kindOfCheck),
      needs: (_id, would) => problemsOfChecks(writeChecks(would, kindOfCheck), kindOfCheck),
    }),
    confirmWithinDays: oneKind<number>({
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('confirmWithinDays'),
      isInFile: isInFile('confirmWithinDays'),
      read: (_id, value) => readValue(AREA_VALUES.confirmWithinDays, value),
      write: (value) => value,
    }),
    connectionChoices: connectionChoicesKind({ areas }, around),
    connections: connectionsKind({ areas, development, folder }, clock, rules, around),
    content: oneKind<ContentPolicy>({
      console: { how: 'stricter', than: 'always', join: joinPolicies },
      looser: looserPlaces,
      second: 'looser',
      forRuns: 'at_once',
      ofFile: contentOf,
      isInFile: isInFile('content'),
      read: (_id, value) => readValue(contentSchema, value),
      write: writeContentPolicy,
      isNoSecret: (path) => path.length === 3 && path[0] === 'places' && path[2] === 'secret',
      needs: (id, would, now) => [
        ...(would.topics.length > 0 && !(JUDGE in (now('models') as object)) ? [{ path: ['topics'], message: 'needs a model that says whether a text is about them: "models.judge"' }] : []),
        ...(would.sources && !byId.get(id)?.features.includes('answer_sources') ? [{ path: ['sources'], message: NEEDS_ANSWER_SOURCES }] : []),
        ...(would.whatWasDone && !byId.get(id)?.features.includes('answer_sources') ? [{ path: ['whatWasDone'], message: WORK_NEEDS_ANSWER_SOURCES }] : []),
        ...(would.everyQuestion && !byId.get(id)?.features.includes('answer_sources') ? [{ path: ['everyQuestion'], message: QUESTIONS_NEED_ANSWER_SOURCES }] : []),
        ...(byId.get(id)?.features.includes('organization_rules') ? [] : waitingRules(would)),
        ...(judgeMissing(would, now('models') as object) === null ? [] : [{ path: ['judged'], message: `${NEEDS_A_JUDGE}: "models.${judgeMissing(would, now('models') as object)}"` }]),
        ...(would.onlyTopics.length > 0 && ![JUDGE, EMBEDDING_ROLE].some((role) => role in (now('models') as object)) ? [{ path: ['onlyTopics'], message: NEEDS_TOPICS_SORTED }] : []),
      ],
    }),
    doorRequestsPerMinute: most('doorRequestsPerMinute'),
    eventAddresses: eventAddressesKind({ areas, clientCertificateHeader }, aroundAddresses),
    // less is stricter, and "with the record" is the longest. The page Files says when a new time holds
    fileDays: oneKind<number | false>({
      isThere: (id) => byId.get(id)?.features.includes('files') ?? false,
      console: { how: 'stricter', than: 'written', join: (file, own) => (file === false ? own : own === false ? file : Math.min(file, own)) },
      looser: (from, to) => (from === false || (to !== false && to <= from) ? [] : [{ path: [], message: to === false ? `keeps files as long as the record, and not for ${from} days` : `is more than ${from}` }]),
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile('fileDays'),
      isInFile: isInFile('fileDays'),
      read: (_id, value) => readValue(AREA_VALUES.fileDays, value),
      write: (value) => value,
    }),
    // larger files give nobody a right: they take room, for which the area has a limit of its own, and reading them takes no more memory
    fileSizes: oneKind<FileSizesInMb>({
      isThere: (id) => byId.get(id)?.features.includes('files') ?? false,
      console: { how: 'stricter', than: 'written', join: lessOf },
      looser: largerSizes,
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('fileSizes'),
      isInFile: isInFile('fileSizes'),
      read: (_id, value) => readValue(AREA_VALUES.fileSizes, value),
      write: ({ file, start }) => ({ file, start }),
    }),
    guards: guardsKind({ areas }),
    // cases of this area work in another one then, with made-up data, and the names of what went wrong go to Studio
    improvesIn: oneKind<string | false>({
      // in development every area is one for tests, those with work of their own too
      isThere: (id) => (byId.get(id)?.features.includes('quality') ?? false) && (Boolean(development) || !byId.get(id)?.forTests),
      console: { how: 'free' },
      looser: (from, to) => (to !== false && to !== from ? [{ path: [], message: `lets a change be tried in the area "${to}" with what went wrong here` }] : []),
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile('improvesIn'),
      isInFile: isInFile('improvesIn'),
      read(id, value) {
        const reading = readValue(AREA_VALUES.improvesIn, value)
        const wrong = reading.ok ? problemOfImproving(areas, id, reading.value) : null
        return wrong ? { ok: false, problems: [{ path: [], message: wrong }] } : reading
      },
      write: (value) => value,
      needs: (_id, would, now) => (would !== false && !(JUDGE in (now('models') as object)) ? [{ path: [], message: 'needs a model that says what cases have in common: "models.judge"' }] : []),
    }),
    linkPlaces: linkPlacesKind({ areas }),
    memoryServices: memoryServicesKind({ areas, development }, clock, rules, memoryAbove),
    modelConnections: modelConnectionsKind({ areas, models, development }, clock, rules, around?.placeRules),
    // it gives no right and says nothing about where data goes: a price, a size, or the day on which a model ends
    modelFacts: keyedKind<ModelFacts>({
      isThere: (id) => byId.get(id)?.features.includes('models') ?? false,
      key: FACTS_ID,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'kept',
      ofFile: (id) => byId.get(id)?.modelFacts ?? NO_FACTS,
      read: (_id, value) => readValue(modelFacts, value),
      fits: (_id, { connection }, now) => (Object.hasOwn(now('modelConnections') as object, connection) ? [] : [{ path: ['connection'], message: NO_CONNECTION }]),
      write: (value) => withoutMissing(value),
      needs(_id, would, _now, key) {
        const { [key]: own, ...others } = would
        const same = own && Object.keys(others).find((other) => factsOf({ [other]: others[other]! }, own))
        return [
          ...(same ? [{ path: ['model'], message: `has an entry already: "modelFacts.${same}"` }] : []),
          ...(own && Object.keys(would).length > MOST_FACTS ? [{ path: [], message: `would be entry ${MOST_FACTS + 1} of this area, and an area has at most ${MOST_FACTS}` }] : []),
        ]
      },
    }),
    models: keyedKind<ModelChoice>({
      key: /^[a-z0-9][a-z0-9-]{0,63}$/,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'kept',
      ofFile: (id) => models.areas[id] ?? NO_MODELS,
      filled: { from: 'modelFacts', with: (choices: Readonly<Record<string, ModelChoice>>, facts: FactsOfArea) => withFacts(choices, facts) },
      read(id, value) {
        const reading = readValue(modelChoice, value)
        if (!reading.ok) return reading
        // an area without the part has the connections of the file alone
        const part = byId.get(id)?.features.includes('models') ? null : partOfRole(connectionsIn(models, id), reading.value)
        return part ? { ok: false, problems: [{ path: part.path, message: `${part.message}, which is off in this area. ${howToTurnOn(['models'])}` }] } : reading
      },
      fits: (id, value, now, key) => problemsWith(now('modelConnections') as ModelSettings['connections'], key!, value, byId.get(id)?.modelLabels ?? []),
      write: (value) => withoutMissing(value),
      ...(around?.activeReleases && { users: modelUsers(around.activeReleases) }),
      needs(id, would, now, key) {
        if (isSameReserve(would)) return [{ path: [], message: key === 'main' ? 'is the same model on the same connection as the reserve, so both would be down at the same time' : SAME_RESERVE }]
        const notAllowed = around?.modelRules ? notAllowedNow(id, would[key], (now('models') as Readonly<Record<string, ModelChoice>>)[key], now('modelConnections') as ModelSettings['connections'], around.modelRules) : []
        if (notAllowed.length > 0) return notAllowed
        return key === JUDGE && !would.judge && (now('content') as ContentPolicy).topics.length > 0 ? [{ path: [], message: 'is needed by the subjects of "content", which it looks for in texts' }] : []
      },
    }),
    observationDays: most('observationDays'),
    outsidePlaces: outsidePlacesKind({ areas }, rules, outsideAbove),
    pageOwners: oneKind<string[]>({
      console: { how: 'free' },
      // it says who may decide which documents agents work with: nobody gives that right alone
      second: 'always',
      forRuns: 'at_once',
      ofFile: ofFile('pageOwners'),
      isInFile: isInFile('pageOwners'),
      read: (_id, value) => readValue(AREA_VALUES.pageOwners, value),
      write: (value) => [...value],
    }),
    // pictures of pages, on which anything can stand, go to a model or a service then: two administrators agree
    pageReading: oneKind<PageReading>({
      isThere: (id) => readsPages(byId.get(id)),
      console: { how: 'free' },
      looser: (from, to) => {
        if (to.by === READS_HERE) return []
        return [
          ...(to.by === from.by ? [] : [{ path: ['by'], message: pageServiceKind(to.by) === null ? `lets pictures of pages go to the model with the role "${to.by}"` : `lets pictures of pages go to ${pageServiceKind(to.by)!.title}` }]),
          ...(to.sends === 'all' && (from.sends !== 'all' || from.by === READS_HERE) ? [{ path: ['sends'], message: 'lets pages go to it on which something stands that nobody could read, though this area hides values from its models' }] : []),
        ]
      },
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile('pageReading'),
      isInFile: isInFile('pageReading'),
      read: (_id, value) => readValue(AREA_VALUES.pageReading, value),
      write: (value) => ({ ...value }),
      needs(id, { level, by }, now) {
        if (pageServiceKind(by) !== null) return Object.hasOwn(now('pageServices') as object, by) ? [] : [{ path: ['by'], message: `needs this service: "pageServices.${by}"` }]
        if (by !== READS_HERE) return Object.hasOwn(now('models') as object, by) ? [] : [{ path: ['by'], message: `needs a model with this role: "models.${by}"` }]
        return level === 'text' || byId.get(id)?.files.pictures.readerFolder ? [] : [{ path: ['by'], message: 'needs the small models that read a page on this machine: whoever runs it names their folder as "files.pictures.readerFolder" in the settings file' }]
      },
    }),
    pageServices: pageServicesKind({ areas, development }, rules),
    parts: partsKind(parts.now, clock, parts.around),
    // a judge decides about nothing. What it reads goes to a model that the settings file names, and what it may cost stands in the setting
    quality: keyedKind<Quality>({
      key: QUALITY_ID,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: (id) => byId.get(id)?.quality ?? {},
      read: (_id, value) => readValue(qualitySchema, value),
      write: (value) => withoutMissing(value),
      needs(_id, would, now, key) {
        const own = Object.hasOwn(would, key) ? would[key]! : undefined
        const same = own && Object.keys(would).find((other) => other !== key && would[other]!.package === own.package && would[other]!.agent === own.agent)
        return [
          ...(same === undefined ? [] : [{ path: ['agent'], message: `has judges already, in the setting "quality.${same}"` }]),
          ...(own && lotsOf(own).some(({ judges }) => judges.some(({ ready }) => ready !== undefined)) && !(JUDGE in (now('models') as object)) ? [{ path: ['judges'], message: 'needs a model that judges: "models.judge"' }] : []),
        ]
      },
    }),
    // it says only what the judges that people ask for may cost on a day
    qualityRounds: oneKind<QualityRounds>({
      isThere: (id) => byId.get(id)?.features.includes('quality') ?? false,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('qualityRounds'),
      isInFile: isInFile('qualityRounds'),
      read: (_id, value) => readValue(AREA_VALUES.qualityRounds, value),
      write: (value) => ({ ...value }),
    }),
    reports: reportsKind({ areas, development, network }, around?.peopleFor),
    // a file that says no is meant for good: no page lets a case out then
    // a model that the area has already reads numbers that a person may see: it gives no right, and what it may cost is an amount
    runQuestions: oneKind<RunQuestionsSetting>({
      isThere: (id) => byId.get(id)?.features.includes('run_questions') ?? false,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('runQuestions'),
      isInFile: isInFile('runQuestions'),
      read: (_id, value) => readValue(AREA_VALUES.runQuestions, value),
      write: (value) => ({ ...value }),
      needs: (_id, { model }, now) => (model in (now('models') as object) ? [] : [{ path: ['model'], message: `needs a model with this role: "models.${model}"` }]),
    }),
    schedules: schedulesKind({ areas }, aroundSchedules),
    secrets: secretsKind({ areas, folder }, clock, uses, around),
    takeBackSeconds: oneKind<number>({
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('takeBackSeconds'),
      isInFile: isInFile('takeBackSeconds'),
      read: (_id, value) => readValue(AREA_VALUES.takeBackSeconds, value),
      write: (value) => value,
    }),
    // the names of tables and columns leave the network then: two administrators agree, and a file that says no is meant for good
    tellsSources: oneKind<boolean>({
      console: { how: 'stricter', than: 'written', join: (file, own) => file && own },
      looser: (from, to) => (to && !from ? [{ path: [], message: 'lets Studio know the databases of the area, with the names of their tables and columns' }] : []),
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile('tellsSources'),
      isInFile: isInFile('tellsSources'),
      read: (_id, value) => readValue(AREA_VALUES.tellsSources, value),
      write: (value) => value,
    }),
    // new numbers leave the network then, and with `people` the names of colleagues: two administrators agree, and what the file says is the most that a page can allow
    tellsUse: oneKind<TellsUse>({
      isThere: (id) => byId.get(id)?.features.includes('usage') ?? false,
      console: { how: 'stricter', than: 'written', join: (file, own) => TELLS_USE[Math.min(TELLS_USE.indexOf(file), TELLS_USE.indexOf(own))]! },
      looser: (from, to) => (TELLS_USE.indexOf(to) > TELLS_USE.indexOf(from) ? [{ path: [], message: to === 'people' ? 'lets Studio know what each person has used' : 'lets Studio know how much agents are used, how fast they are and what they cost' }] : []),
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile('tellsUse'),
      isInFile: isInFile('tellsUse'),
      read: (_id, value) => readValue(AREA_VALUES.tellsUse, value),
      write: (value) => value,
    }),
    // the name of a colleague leaves the network then: two administrators agree, and a file that says no is meant for good
    tellsWhoChanged: oneKind<boolean>({
      console: { how: 'stricter', than: 'written', join: (file, own) => file && own },
      looser: (from, to) => (to && !from ? [{ path: [], message: 'lets Studio know the names of those who change settings' }] : []),
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile('tellsWhoChanged'),
      isInFile: isInFile('tellsWhoChanged'),
      read: (_id, value) => readValue(AREA_VALUES.tellsWhoChanged, value),
      write: (value) => value,
    }),
    testsFromCases: oneKind<boolean>({
      console: { how: 'stricter', than: 'written', join: (file, own) => file && own },
      looser: (from, to) => (to && !from ? [{ path: [], message: 'lets tests of real cases go to Studio' }] : []),
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile('testsFromCases'),
      isInFile: isInFile('testsFromCases'),
      read: (_id, value) => readValue(AREA_VALUES.testsFromCases, value),
      write: (value) => value,
    }),
    // like `runQuestions`: the model is one that the area has, and gets no text that an agent would not get
    translations: oneKind<TranslationsSetting>({
      isThere: (id) => byId.get(id)?.features.includes('translations') ?? false,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('translations'),
      isInFile: isInFile('translations'),
      read: (_id, value) => readValue(AREA_VALUES.translations, value),
      write: (value) => ({ ...value }),
      needs: (_id, { model }, now) => (model in (now('models') as object) ? [] : [{ path: ['model'], message: `needs a model with this role: "models.${model}"` }]),
    }),
    // a file that says no is meant for good, for example because of the works council: no page names people then
    usage: oneKind<UsageRules>({
      isThere: (id) => byId.get(id)?.features.includes('usage') ?? false,
      console: { how: 'stricter', than: 'written', join: (file, own) => ({ ...own, byPerson: file.byPerson && own.byPerson }) },
      looser: (from, to) => (to.byPerson && !from.byPerson ? [{ path: ['byPerson'], message: 'shows and keeps what each person has used' }] : []),
      second: 'looser',
      forRuns: 'at_once',
      ofFile: ofFile('usage'),
      isInFile: isInFile('usage'),
      read: (_id, value) => readValue(AREA_VALUES.usage, value),
      // a Runtime from before the time that something saves goes on to read this, as long as nobody names any
      write: ({ saves, ...value }) => withoutMissing({ ...value, costCentres: value.costCentres.map((centre) => withoutMissing({ ...centre })), ...(saves.length > 0 && { saves: saves.map((one) => withoutMissing({ ...one })) }) }),
    }),
    // a name, a colour and some words: it gives no right and changes no rule
    work: oneKind<WorkLook>({
      isThere: (id) => byId.get(id)?.features.includes('chat') ?? false,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('work'),
      isInFile: isInFile('work'),
      read: (_id, value) => readValue(AREA_VALUES.work, value),
      write: (value) => ({ ...withoutMissing(value) }),
    }),
    // it gives no right, and nothing is decided by it: it says how long people have for an answer, and a package alone says whether it counts
    workingTime: oneKind<WorkingTime>({
      isThere: (id) => byId.get(id)?.features.includes('flows') ?? false,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('workingTime'),
      isInFile: isInFile('workingTime'),
      read: (_id, value) => readValue(AREA_VALUES.workingTime, value),
      write: (value) => ({ ...withoutMissing(value) }),
    }),
    // it gives no right, and holds back what a package would do at once
    nightRest: oneKind<NightRest>({
      isThere: (id) => byId.get(id)?.features.includes('flows') ?? false,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('nightRest'),
      isInFile: isInFile('nightRest'),
      read: (_id, value) => readValue(AREA_VALUES.nightRest, value),
      write: (value) => ({ ...withoutMissing(value) }),
    }),
    // it gives no right either: without it every country is reached already
    telephones: oneKind<TelephonesRule>({
      isThere: (id) => byId.get(id)?.features.includes('flows') ?? false,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('telephones'),
      isInFile: isInFile('telephones'),
      read: (_id, value) => readValue(AREA_VALUES.telephones, value),
      write: (value) => ({ ...withoutMissing(value) }),
    }),
    // it gives no right: what a package may do is the same, and only nobody is asked again about these
    testsReach: oneKind<TestsReach>({
      isThere: (id) => byId.get(id)?.forTests ?? false,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('testsReach'),
      isInFile: isInFile('testsReach'),
      read: (_id, value) => readValue(AREA_VALUES.testsReach, value),
      write: (value) => ({ people: [...value.people], connections: [...value.connections] }),
    }),
    // whoever is asked types a password in, and reads nothing of the file by that
    filePasswords: oneKind<FilePasswords>({
      isThere: (id) => byId.get(id)?.features.includes('files') ?? false,
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('filePasswords'),
      isInFile: isInFile('filePasswords'),
      read: (_id, value) => readValue(AREA_VALUES.filePasswords, value),
      write: (value) => ({ ...withoutMissing(value) }),
    }),
    // it gives no right either: it says when a person is asked once more than the package wants
    writing: oneKind<WrittenInArea>({
      console: { how: 'free' },
      second: 'never',
      forRuns: 'at_once',
      ofFile: ofFile('writing'),
      isInFile: isInFile('writing'),
      read: (_id, value) => readValue(AREA_VALUES.writing, value),
      write: (value) => ({ ...withoutMissing(value) }),
    }),
  } satisfies Record<SettingOfPages, SettingKind>
  // whatever can name a secret of the area is asked whether it is there, and whether it may go where this change takes it
  for (const id of SETTINGS_WITH_SECRETS) {
    const kind = kinds[id] as KeyedKind<any>
    ;(kinds as Record<string, SettingKind>)[id] = { ...kind, users: uses.around<any>(id, kind.users) }
  }
  return kinds
}

export type AreaSettingKinds = ReturnType<typeof areaSettingKinds>
/** Where every part of the program asks for one of them: `settings.of(area, 'content')`. */
export type AreaSettingsNow = LiveSettings<AreaSettingKinds>
