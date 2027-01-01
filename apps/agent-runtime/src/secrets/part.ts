/** The named secrets of the areas in the program (TOL-1): their desk, and the ways to try a new value in every place that uses it. */
import { ChannelProblem } from '@nexgile/agent-runtime/channels'
import { NO_CLASSES } from '@nexgile/agent-runtime/classes'
import type { Clock, Stops } from '@nexgile/agent-runtime/contracts'
import type { OpenNetwork } from '@nexgile/agent-runtime/http'
import { USUAL_MOST_OF_A_FILE } from '@nexgile/agent-runtime/files'
import { askOne, azureTokens, EMBEDDING_ROLE, SORTING_ROLE } from '@nexgile/agent-runtime/models'
import { createVectorModels } from '@nexgile/agent-runtime/search'
import type { KeyPurpose } from '@nexgile/agent-spec/protect'
import { type AreaSecrets, fitsPurposes, localSecrets, ModelKeys, NamedSecrets, type PlaceOfNamed, referenceOf, rowOfNamed, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import type { AroundSecrets } from '../area-settings/secrets.ts'
import { inWords } from '../area-settings/secret-uses.ts'
import { eventsAddress, programOf } from '../channel-programs.ts'
import { type ChannelsOf, channelSecrets } from '../channels-part.ts'
import { createChecks } from '../checks-part.ts'
import { CompanyIndexes } from '../company-indexes.ts'
import { type ConnectorsBase, connectorsToTry, servicesOf } from '../connectors-part.ts'
import { DocumentSystemsOfAreas } from '../document-systems.ts'
import { FactGraphs } from '../fact-graphs.ts'
import { hasFeature } from '../features.ts'
import type { Environment, ModelsBase } from '../models-part.ts'
import type { SearchInProgram } from '../search-part.ts'
import { machineNow } from '@nexgile/agent-runtime/clock'
import { SecretDesk, type SecretDeskOptions } from './desk.ts'
import { SecretTests, type SecretTestsOptions } from './tests.ts'

interface Base extends Omit<SecretDeskOptions, 'isInFile' | 'named' | 'tests' | 'testsAsIf' | 'secrets' | 'store' | 'now' | 'keys' | 'memory' | 'areaSettings'>, Pick<ModelsBase, 'settings' | 'areaSettings' | 'store' | 'whyNot' | 'machineClock' | 'log'> {
  secrets: AreaSecrets
  stops: Stops
  search: SearchInProgram
  network: OpenNetwork
  env: Environment
  /** Why the rules of the organisation let no text go to this service of a cloud. Null: they do. */
  whyNotCloud(id: string): string | null
  now: ConnectorsBase['now']
  memory: SecretDeskOptions['memory']
  pages: SecretTestsOptions['pages']
  outsidePlaces: SecretTestsOptions['outsidePlaces']
  clock: Clock
  office: ConnectorsBase['office']
  documentsFetch?: ConnectorsBase['documentsFetch']
  web?: ConnectorsBase['web']
  /** Of tests: every bot talks with the made-up services at this address. */
  channelsMadeUp?: ChannelsOf['madeUp']
}

export function createSecretDesk({ settings, areaSettings, store, stops, search, network, env, secrets, now, memory, pages, outsidePlaces, clock, machineClock, whyNot, whyNotCloud, office, documentsFetch, web, channelsMadeUp, log, ...more }: Base): SecretDesk {
  const byId = new Map(settings.areas.map((area) => [area.id, area]))
  const named = new NamedSecrets({ store, clock, keys: settings.encryptionKeys, secrets, services: servicesOf({ settings, network, env, clock: machineClock }) })
  const own = localSecrets(env, settings.folder)
  const noOne = async (): Promise<void> => {}
  const testsOn = (areaSettings: Pick<Base['areaSettings'], 'look' | 'of'>, trying: Pick<AreaSecrets, 'trying'>): SecretTests => new SecretTests({
    areaSettings, now, memory, pages, outsidePlaces, clock, log,
    secrets: trying,
    connectorsWith(trying) {
      const parts = { settings, now, store, network, secrets: trying, stops, clock, log }
      const indexes = new CompanyIndexes({ ...parts, env, search, classes: NO_CLASSES })
      const graphs = new FactGraphs({ ...parts, env, search, classes: NO_CLASSES })
      const systems = new DocumentSystemsOfAreas(parts)
      const connectors = connectorsToTry({ settings, store, network, clock, office, documentsFetch, web, testIndex: (asked) => indexes.test(asked), testGraph: (asked) => graphs.test(asked), testDocuments: (asked) => systems.test(asked) }, trying)
      return { connectors, close: async () => void (await Promise.all([connectors.close(), indexes.close(), graphs.close()])) }
    },
    modelsWith(trying) {
      const sources = new ModelKeys({ store, clock: machineClock, keys: settings.encryptionKeys, secrets: trying }).beside(own)
      const connectionsOf = (area: string) => areaSettings.of(area, 'modelConnections')
      const parts = { connectionsOf, secrets: sources, network, azure: azureTokens({ fetch: network.fetch, own: sources, now: () => machineNow(machineClock), env }), whyNot, clock: machineClock }
      return {
        ask: askOne({ ...parts, stops, tell: noOne, hasNewWays: (area) => hasFeature(settings, area, 'models'), staysAtItsAddress: () => false }),
        vectors: createVectorModels({ ...parts, stops, choiceOf: (area) => areaSettings.of(area, 'models')[EMBEDDING_ROLE], sortingChoiceOf: (area) => areaSettings.of(area, 'models')[SORTING_ROLE] }),
      }
    },
    checksWith: (trying) => createChecks({ settings, whyNot: whyNotCloud, checksOf: (area) => areaSettings.of(area, 'checks'), /** only texts that the Runtime makes up go there */ whyNotTo: async () => null, store, secrets: trying, network, env, clock: machineClock, log }),
    botWith(trying, area, kind) {
      const all = areaSettings.of(area, 'channels')
      if (!Object.hasOwn(all, kind)) return null
      const [given, secretIn] = [all[kind]!, channelSecrets({ settings, store, secrets: trying })]
      return programOf(kind)!.make(channelsMadeUp === undefined ? given : { ...given, madeUp: channelsMadeUp }, {
        mostOfAFile: USUAL_MOST_OF_A_FILE, fetch: network.fetch, socket: network.socket, now: () => machineClock.now(), events: eventsAddress(settings.address, area, kind),
        secretOf: (name) => secretIn(area, kind, given, name).catch((error: unknown) => {
          throw error instanceof SecretUnreadable ? new ChannelProblem(error.code === 'away' ? 'away' : 'login', `secret_${error.code}`) : error
        }),
      })
    },
  })
  /** With one setting as somebody wants it, which does not hold yet. */
  const testsAsIf: SecretDeskOptions['testsAsIf'] = (areaId, setting, value) => {
    const as = more.uses.read(areaId, setting, value)
    const of = ((area: string, kind: string) => {
      const now = areaSettings.of(area, kind as 'secrets')
      return as !== null && area === areaId && kind === as.kind ? { ...now, [as.key]: as.value } : now
    }) as typeof areaSettings.of
    return testsOn({ look: () => areaSettings.look(), of }, { trying: (area, secret, text) => secrets.trying(area, secret, text, as?.kind === 'connections' ? as.key : null) })
  }
  return new SecretDesk({
    ...more, areaSettings, store, named, secrets, tests: testsOn(areaSettings, secrets), testsAsIf, now, memory, clock, keys: settings.encryptionKeys,
    isInFile: (area, name) => Object.hasOwn(byId.get(area)?.secrets ?? {}, name),
  })
}

/** What the settings desk asks before a secret lies in a place outside: the Runtime can read it there, and whoever uses the secret now finds the same value there. */
export const lookOutside = ({ secrets, uses, areaSettings, folder }: { secrets: Pick<AreaSecrets, 'lookAtNamedOne' | 'lookAtPlace'>; uses: SecretDeskOptions['uses']; areaSettings: SecretDeskOptions['areaSettings']; folder: string }): NonNullable<AroundSecrets['look']> =>
  async (area, name, place: Exclude<PlaceOfNamed, 'stored'>) => {
    let there: string
    try {
      there = (await secrets.lookAtPlace(area, rowOfNamed(name), referenceOf(place, folder))).value
    } catch (error) {
      if (error instanceof SecretUnreadable) return `cannot be read by the Runtime. ${error.message}`
      throw error
    }
    const before = areaSettings.of(area, 'secrets')[name]
    if (!before || Bun.deepEquals(before.place, place)) return null
    const using = uses.of(area, [...areaSettings.stored(area)].map(([setting, { row }]) => ({ name: setting, value: row.value }))).filter(({ secret }) => secret === name)
    if (using.length === 0) return null
    const now = await secrets.lookAtNamedOne(area, name).then(({ value }) => value, (error: unknown) => {
      if (error instanceof SecretUnreadable) return null
      throw error
    })
    // one that nobody can read any more is no loss
    return now === null || now === there ? null : `has another value than the one that holds, and ${inWords(using)} would have it at once. Put the same value there first, and renew it afterwards`
  }

/** Why the value that a secret has is no key for these purposes. Null: it is one, or nobody has given one yet. */
export const whyNoKey = (secrets: Pick<AreaSecrets, 'lookAtNamedOne'>) => async (area: string, name: string, purposes: readonly KeyPurpose[]): Promise<string | null> => {
  try {
    return (await fitsPurposes((await secrets.lookAtNamedOne(area, name)).value, purposes))?.message ?? null
  } catch (error) {
    // what cannot be read now is told on its page, and each step that needs it says so
    if (error instanceof SecretUnreadable) return null
    throw error
  }
}
