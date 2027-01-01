/**
 * Tries a value of a named secret in every place that uses it (TOL-1, docs/agents/named-secrets.md): a new one before any call signs in with it, and the one
 * that holds whenever somebody asks. Each place is asked in the way in which its own page tests it, only with this value in the place of the secret.
 * Nothing that is found out here is told to the operators, and no message holds the value.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { type Connectors, lookAtSecret, SETTINGS_AWAY } from '@nexgile/agent-runtime/connectors'
import { ChannelProblem } from '@nexgile/agent-runtime/channels'
import type { Clock, ConnectionTest, ModelFailure } from '@nexgile/agent-runtime/contracts'
import type { CompanyChecks } from '@nexgile/agent-runtime/company-checks'
import { type EventAddress, secretOfForm, wrongSecret } from '@nexgile/agent-runtime/event-addresses'
import { areaSignInOf, personSignInOf } from '@nexgile/agent-runtime/connectors'
import { type AzureTokens, EMBEDDING_ROLE, everyModel, makesPictures, type ModelChoice, type ModelTestsParts, SORTING_ROLE, tryOne, writesTexts } from '@nexgile/agent-runtime/models'
import { isPlaceName, type OutsidePlaces } from '@nexgile/agent-runtime/outside-places'
import { type SearchModelTried, tryVectors, trySorting, type VectorModels } from '@nexgile/agent-runtime/search'
import { isAway } from '@nexgile/agent-runtime/store'
import { type AreaSecrets, EVENT_SECRET, lookAtEventSecret, type LookState, type PlaceLook, SecretUnreadable, withoutSecret } from '@nexgile/agent-runtime/secrets'
import type { AreaSettingsNow } from '../area-settings/kinds.ts'
import type { SecretUse } from '../area-settings/secret-uses.ts'
import type { ConnectionsNow } from '../connectors-part.ts'
import { errorWords, type Log } from '../log.ts'
import type { MemoryServicePages } from '../memory-services.ts'
import type { PageReaders } from '../page-reading/readers.ts'

/** What asks a model with other secrets. */
export interface ModelsToTry {
  ask: ModelTestsParts['ask']
  vectors: VectorModels
}
export interface SecretTestsOptions {
  areaSettings: Pick<AreaSettingsNow, 'look' | 'of'>
  now: Pick<ConnectionsNow, 'of'>
  secrets: Pick<AreaSecrets, 'trying'>
  /** The program's own ways out, with these secrets. */
  connectorsWith(secrets: AreaSecrets): { connectors: Pick<Connectors, 'test' | 'close'>; close(): Promise<void> }
  modelsWith(secrets: AreaSecrets): ModelsToTry
  checksWith(secrets: AreaSecrets): Pick<CompanyChecks, 'test'>
  /** Null: the area has no such bot. */
  botWith(secrets: AreaSecrets, areaId: string, kind: string): { about(): Promise<{ bot: string }> } | null
  memory: Pick<MemoryServicePages, 'tryKey'>
  pages: Pick<PageReaders, 'tryKey'>
  outsidePlaces: Pick<OutsidePlaces, 'whyNotKey'>
  clock: Pick<Clock, 'now'>
  log: Log
}

/** Somebody waits for all of it. */
const LONGEST_MS = 40_000
const AT_ONCE = 8
/** So often a place is asked while the Runtime itself cannot read what it needs for that, a second after each other. */
const MOST_TIMES = 5

/** The database of the Runtime or its key service is away for a moment, so nobody has asked the system and it has refused nothing. */
class NotYet extends Error {
  override readonly name = 'NotYet'
}
const mayPass = (error: unknown): boolean => error instanceof NotYet || isAway(error) || (error instanceof SecretUnreadable && error.code === 'away')

type Look = Omit<PlaceLook, 'id'>
const said = (state: LookState, message: string | null = null): Look => ({ state, message })
const works = said('works')
const cannotTry = (why: string): Look => said('cannot_try', why)

interface Ways {
  trying: AreaSecrets
  connectors: Pick<Connectors, 'test'>
  signal: AbortSignal
}

export class SecretTests {
  constructor(private readonly options: SecretTestsOptions) {}

  /** What each of these places says, in their order. */
  async lookAt(areaId: string, secret: string, value: string, uses: readonly SecretUse[]): Promise<PlaceLook[]> {
    const { areaSettings, connectorsWith, log, secrets } = this.options
    await areaSettings.look()
    const trying = secrets.trying(areaId, secret, value)
    const ways = connectorsWith(trying)
    const signal = AbortSignal.timeout(LONGEST_MS)
    const looks = new Map<string, PlaceLook>()
    const left = [...uses]
    const work = async (): Promise<void> => {
      for (let use = left.shift(); use; use = left.shift()) {
        const { id } = use
        const look = await this.patiently(areaId, use, value, { trying, connectors: ways.connectors, signal }).catch((error: unknown): Look => {
          if (error instanceof NotYet || (error instanceof SecretUnreadable && error.code === 'away')) return said('no_answer', error.message)
          if (error instanceof SecretUnreadable) return said('refused', error.message)
          if (signal.aborted) return said('no_answer', `It gave no answer within ${LONGEST_MS / 1000} seconds.`)
          log.warn('secret_place_not_tried', { area: areaId, place: id, ...errorWords(error) })
          return said('no_answer', 'It could not be asked. The log of the program says why.')
        })
        looks.set(id, { id, ...look, message: look.message && withoutSecret(look.message, value) })
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, work))
    } finally {
      await ways.close()
    }
    return uses.map(({ id }) => looks.get(id)!)
  }

  /** A place again, while it is the Runtime that cannot read its own settings. A pipeline would take "refused" for the answer of the system. */
  private async patiently(areaId: string, use: SecretUse, value: string, ways: Ways): Promise<Look> {
    for (let times = 1; ; times++) {
      try {
        return await this.one(areaId, use, value, ways)
      } catch (error) {
        if (!mayPass(error) || times === MOST_TIMES || ways.signal.aborted) throw error
        await sleep(1_000, undefined, { signal: ways.signal }).catch(() => {})
      }
    }
  }

  private async one(areaId: string, { of, name, part }: SecretUse, value: string, { trying, connectors, signal }: Ways): Promise<Look> {
    const { areaSettings, botWith, checksWith, memory, modelsWith, outsidePlaces, pages } = this.options
    switch (of) {
      case 'connection': case 'mcp': case 'site': case 'other_agent': case 'worker': return this.connection(areaId, name, part, value, connectors, signal)
      case 'model': return this.model(areaId, name, modelsWith(trying), signal)
      case 'channel': {
        const bot = botWith(trying, areaId, name)
        return bot ? bot.about().then(() => works, ofChannel) : cannotTry('The channel is not there any more.')
      }
      case 'event_address': return ofAddress(areaSettings.of(areaId, 'eventAddresses')[name], value)
      case 'report': return ofSignature(value, 'The next report is signed with the new secret. For as long as the one before holds, it is signed with that one too.')
      case 'start': return ofSignature(value, 'Its sender signs with the new secret from then on. Until then, events with the one before are taken too.')
      case 'memory': {
        const found = await memory.tryKey(areaId, name, value)
        return found === null ? cannotTry('The memory service signs in without a key now.') : found.ok ? works : said(found.isKey ? 'refused' : 'no_answer', found.message)
      }
      case 'page_service': {
        const settings = areaSettings.of(areaId, 'pageServices')[name]
        if (!settings) return cannotTry('The service that reads pages is not connected any more.')
        const found = await pages.tryKey(name, settings, value, signal)
        return found === null ? cannotTry('The service that reads pages signs in without a key now.') : found.ok ? works : said(found.isKey ? 'refused' : 'no_answer', found.message)
      }
      case 'outside_place': {
        const settings = areaSettings.of(areaId, 'outsidePlaces')[name]
        if (!settings || !isPlaceName(name)) return cannotTry('The place outside is not connected any more.')
        const problem = await outsidePlaces.whyNotKey(areaId, name, settings, value, signal)
        return problem === null ? works : said(problem.code === 'key' ? 'refused' : 'no_answer', problem.message)
      }
      case 'check': {
        const test = await checksWith(trying).test(areaId, name, signal)
        if (test === null) return cannotTry('Nothing asks this check by itself. It gets the new secret with the next text.')
        return test.isAnswered ? works : said(NOT_LET_IN.has(test.code) ? 'refused' : 'no_answer', test.why)
      }
    }
  }

  private async connection(areaId: string, name: string, part: string | null, value: string, connectors: Pick<Connectors, 'test'>, signal: AbortSignal): Promise<Look> {
    const { clock, now } = this.options
    const connection = now.of(areaId).all.find((one) => one.name === name)
    if (!connection) return cannotTry('The connection is not there any more.')
    if (part !== null) {
      if (connection.kind === 'worker') return cannotTry('The worker gets it with the next call of its function.')
      if (connection.kind === 'web') return cannotTry('An agent signs in with it when it works on this site the next time.')
      if (part.startsWith(EVENT_SECRET)) {
        const { problem } = lookAtEventSecret(value)
        return problem === null ? cannotTry('Its system signs events with the new secret from then on. Until then, events with the one before are taken too.') : said('refused', problem)
      }
    }
    const look = await lookAtSecret(connection, value, clock.now())
    if (!look.ok) return said('refused', look.message)
    if (personSignInOf(connection.settings) || areaSignInOf(connection.settings)) return cannotTry('It is the secret of the client with which people sign in. The next sign-in uses it.')
    const test = await connectors.test({ areaId, connection: name, forPerson: null, byItself: true, signal })
    if (test === null) return cannotTry('Nobody can ask this system in this area now.')
    const away = [test, ...test.steps].find(({ code }) => code === SETTINGS_AWAY)
    if (away) throw new NotYet(away.message)
    return ofTest(test)
  }

  /** Asks one model of this connection, as shortly as it can be asked. */
  private async model(areaId: string, connection: string, { ask, vectors }: ModelsToTry, signal: AbortSignal): Promise<Look> {
    const { areaSettings } = this.options
    const [connections, roles] = [areaSettings.of(areaId, 'modelConnections'), Object.entries(areaSettings.of(areaId, 'models'))]
    try {
      const all = roles.flatMap(([role, choice]) => everyModel(choice).flatMap((one): Array<{ role: string; one: ModelChoice }> => (one.connection === connection ? [{ role, one }] : [])))
      const writing = all.find(({ role, one }) => writesTexts(role, one))
      if (writing) {
        const { first } = await tryOne(ask, areaId, connections, writing.one, { signal, onlyFirst: true })
        return first.kind === 'answer' ? works : said(NO_KEY.has(first.code) ? 'refused' : 'no_answer', first.message)
      }
      // a role of the search has one model
      const [search] = all.filter(({ role }) => role === EMBEDDING_ROLE || role === SORTING_ROLE)
      if (search) return ofSearch(await (search.role === EMBEDDING_ROLE ? tryVectors : trySorting)(vectors, areaId, signal))
      return cannotTry(all.some(({ role, one }) => makesPictures(role, one)) ? 'A picture costs money, so nobody makes one for a test.' : 'No role has a model of this connection, so there is nothing to ask.')
    } finally {
      await vectors.close()
    }
  }
}

/** The system knows neither the account nor the key, or it lets nobody in with them. */
const NO_KEY: ReadonlySet<ModelFailure> = new Set<ModelFailure>(['not_allowed', 'not_set_up'])
const NOT_LET_IN: ReadonlySet<string> = new Set(['http_401', 'http_403', 'no_access'])

function ofTest({ ok, steps, message: why }: ConnectionTest): Look {
  const message = why ?? null
  const stateOf = (question: string) => steps.find((step) => step.question === question)?.state
  if (!ok) return said(stateOf('sign_in') === 'no' || stateOf('can_read') === 'no' ? 'refused' : 'no_answer', message)
  if (stateOf('sign_in') === 'yes' || stateOf('can_read') === 'yes') return works
  return cannotTry(steps.find(({ question }) => question === 'sign_in')?.message ?? 'The system does not say whether it takes the secret.')
}

const ofSearch = ({ problem }: SearchModelTried): Look => (problem === null ? works : said(problem.code === 'not_allowed' ? 'refused' : 'no_answer', problem.message))

function ofChannel(error: unknown): Look {
  if (!(error instanceof ChannelProblem)) throw error
  return said(error.code === 'login' ? 'refused' : 'no_answer', `The chat program did not take it (${error.word}).`)
}

function ofAddress(address: EventAddress | undefined, value: string): Look {
  if (!address || secretOfForm(address.sign) === 'none') return cannotTry('The address does not need it any more.')
  const wrong = wrongSecret(value, address.sign)
  if (wrong !== null) return said('refused', wrong === 'too_short' ? 'Somebody could find it out by trying: it needs at least 24 bytes.' : 'It is longer than 1,000 signs.')
  return cannotTry('The other system signs with the new secret from then on. Until then, events with the one before are taken too.')
}

function ofSignature(value: string, then: string): Look {
  const { problem } = lookAtEventSecret(value)
  return problem === null ? cannotTry(then) : said('refused', 'Somebody could find it out by trying: it needs at least 24 bytes.')
}
