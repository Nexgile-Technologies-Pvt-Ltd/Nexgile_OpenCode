/**
 * The indexes that companies have already, in the program (KBS-7, #2000): which knowledge base is searched in one of them, the lines to them, and the
 * search itself. A connection of the kind `index` says it, and it holds for the next question. An area that has the part `knowledge` switched off has
 * nothing of it. docs/agents/company-index.md is the page.
 */
import { createHash } from 'node:crypto'
import { type ClassDesk, OF_NO_CASE, withTextsOf } from '@nexgile/agent-runtime/classes'
import { connectionWithSecret } from '@nexgile/agent-runtime/connectors'
import { aboutStore, addressOf, type Around, CompanyIndexLines, type CompanyIndexSettings, IndexAway, indexDoor, keepsFiles, type LineParts, ownNamesOf, saysRights, StoreProblem, testOfIndex } from '@nexgile/agent-runtime/connectors/company-index'
import type { Clock, ConnectionTest, Json, JsonObject, OfTexts, Stops, TestAsked } from '@nexgile/agent-runtime/contracts'
import { StoredSignIns } from '@nexgile/agent-runtime/gateway'
import type { Network, OpenNetwork } from '@nexgile/agent-runtime/http'
import type { IndexOfBase } from '@nexgile/agent-runtime/knowledge-bases'
import type { IndexDoor } from '@nexgile/agent-runtime/proof'
import { type IndexThere, type OutsideIndex, OutsideSearch, type OutsideSearchParts, OwnIndexSearch, type OwnIndexPlace, type OwnIndexPlaces, ownName, readersOf, type TriedIndex, type TriedOwn, tryIndex, tryOwnIndex } from '@nexgile/agent-runtime/search'
import { type AreaSecrets, localSecrets } from '@nexgile/agent-runtime/secrets'
import { getBase, getConnection, listOwnIndexes, listShelfModels, sizeOfVectors, type Store } from '@nexgile/agent-runtime/store'
import type { ConnectionSettings, ConnectionsNow } from './connectors-part.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { SearchInProgram } from './search-part.ts'
import type { Settings } from './settings.ts'

/** As many numbers as the vectors of most models have. */
const USUAL_SIZE = 1_024
/** For the look of a test: somebody waits for it. */
const TEST_MS = 15_000

interface Base {
  settings: Settings
  now: Pick<ConnectionsNow, 'of'>
  store: Store
  network: Pick<Network, 'fetch'> & Partial<Pick<OpenNetwork, 'mayCall'>>
  secrets: Pick<AreaSecrets, 'toTry'>
  env: Readonly<Record<string, string | undefined>>
  search: Pick<SearchInProgram, 'models' | 'questions' | 'second' | 'forSystem'>
  stops: Pick<Stops, 'covering'>
  classes: Pick<ClassDesk, 'whyNoSystem' | 'whyNotWithBase'>
  clock: Clock
  log: Log
}

/** A connection of the kind `index`, with settings that were checked when they were saved. */
export interface IndexConnection {
  name: string
  settings: CompanyIndexSettings
}

export class CompanyIndexes {
  readonly search: OutsideSearch
  private readonly searchParts: OutsideSearchParts
  private readonly lines: CompanyIndexLines
  private readonly lineParts: Omit<LineParts, 'connectionOf'>
  private readonly signIns: StoredSignIns
  private readonly known = new WeakMap<ConnectionSettings, OutsideIndex>()
  private readonly knownPlaces = new WeakMap<ConnectionSettings, OwnIndexPlace>()
  /** For bases that keep their vectors in a store of the company, too. */
  readonly own: OwnIndexSearch
  /** Hears when such a store gave no answer. */
  onOwnProblem: (areaId: string, base: string) => void = () => {}

  constructor(private readonly base: Base) {
    const { settings, store, network, secrets, env, search, stops, classes, clock, log } = base
    this.lineParts = { fetch: network.fetch, mayCall: network.mayCall, now: () => clock.now(), secrets: localSecrets(env, settings.folder) }
    const withSecret = connectionWithSecret({ store, secretOf: (areaId, name) => secrets.toTry(areaId, name), kind: 'index' })
    this.lines = new CompanyIndexLines({
      ...this.lineParts,
      async connectionOf(areaId, name) {
        const connection = await withSecret(areaId, name)
        return connection && { ...connection, settings: connection.settings as unknown as CompanyIndexSettings }
      },
    })
    this.signIns = new StoredSignIns({ store, clock, log })
    this.searchParts = {
      readers: readersOf(store), clock, models: search.models, questions: search.questions, second: search.second, mayLeave: search.forSystem,
      whyNotTo: (areaId, connection) => classes.whyNoSystem(areaId, {}, connection),
      isHeld: async (areaId, connection) => (await stops.covering({ areaId, connection })) !== null,
      onWithout: (area, why, details) => log.info('search_without_meaning', { area, why, details }),
      onStrange: (area, connection, count) => log.warn('index_gave_other_parts', { area, connection, count }),
    }
    this.search = new OutsideSearch(this.searchParts)
    this.own = new OwnIndexSearch({ store, clock, log, places: this.places, isHeld: (areaId, connection) => this.isHeldFor({}, areaId, connection), mayLeave: this.mayLeave, onProblem: (areaId, base) => this.onOwnProblem(areaId, base) })
  }

  /** Without the switch `outside_index` every base is searched in our own database, whatever a page has saved before. */
  isOn(areaId: string): boolean {
    return hasFeature(this.base.settings, areaId, 'knowledge') && hasFeature(this.base.settings, areaId, 'outside_index')
  }

  /** Where bases keep their vectors beside our own database. */
  readonly places: OwnIndexPlaces = {
    of: (areaId, base) => {
      const one = this.find(areaId, base)
      return one?.settings.use === 'write' ? this.placeOf(areaId, one) : null
    },
    all: (areaId) => (this.isOn(areaId) ? new Map(this.base.now.of(areaId).all.flatMap((one) => (one.kind === 'index' && one.settings.use === 'write' ? [[one.settings.base as string, this.placeOf(areaId, one)] as const] : []))) : new Map()),
    isIn: (areaId) => this.isOn(areaId) && this.base.now.of(areaId).all.some((one) => one.kind === 'index' && one.settings.use === 'write'),
  }
  private placeOf(areaId: string, one: ConnectionSettings): OwnIndexPlace {
    const known = this.knownPlaces.get(one)
    if (known) return known
    const made = placeFrom(one.name, one.settings as unknown as CompanyIndexSettings, (around) => ({ areaId, connection: one.name, ...around }), this.lines, () => this.signIns.tell(areaId, one.name, 'key'))
    this.knownPlaces.set(one, made)
    return made
  }
  /** For whoever writes the parts of a base there. */
  readonly isHeld = (areaId: string, connection: string): Promise<boolean> => this.isHeldFor(OF_NO_CASE, areaId, connection)
  /** A person holds it back, or the base has a document whose class may not go there, or the question has one. Then the base is searched here. */
  private async isHeldFor(of: OfTexts, areaId: string, connection: string): Promise<boolean> {
    return (await this.searchParts.isHeld(areaId, connection)) || (await this.isClosedFor(of, areaId, connection))
  }
  private async isClosedFor(of: OfTexts, areaId: string, connection: string): Promise<boolean> {
    const base = this.connections(areaId).find(({ name }) => name === connection)?.base
    return base !== undefined && (await this.base.classes.whyNotWithBase(areaId, of, base, connection)) !== null
  }
  /** A document of the base has a class that may not go there, and nobody holds the connection back: what lies there is taken away. */
  readonly mayNotLie = async (areaId: string, connection: string): Promise<boolean> =>
    !(await this.searchParts.isHeld(areaId, connection)) && (await this.isClosedFor(OF_NO_CASE, areaId, connection))
  /** What of a question or of a document may go into a store outside, by the rules of the area. */
  readonly mayLeave = (areaId: string, value: Json, release?: string): Promise<Json | null> => this.base.search.forSystem(areaId, value, release)

  /** The connection of a base. Null: it has none, and is searched in the database of the Runtime. */
  connectionOf(areaId: string, base: string): IndexConnection | null {
    const one = this.find(areaId, base)
    return one && { name: one.name, settings: one.settings as unknown as CompanyIndexSettings }
  }
  /** All connections with an index, each with the base that is searched there or keeps its vectors there. */
  connections(areaId: string): Array<{ name: string; base: string }> {
    if (!this.isOn(areaId)) return []
    return this.base.now.of(areaId).all.flatMap(({ name, kind, settings }) => (kind === 'index' ? [{ name, base: settings.base as string }] : []))
  }
  private find(areaId: string, base: string): ConnectionSettings | null {
    if (!this.isOn(areaId)) return null
    return this.base.now.of(areaId).all.find(({ kind, settings }) => kind === 'index' && settings.base === base) ?? null
  }

  /** Where the parts of a base are searched, for people. Null: in the database of the Runtime. */
  readonly whereIs = (areaId: string, base: string): IndexOfBase | null => {
    const one = this.connectionOf(areaId, base)
    if (one === null) return null
    const { store, use, index = null, texts } = one.settings
    return { use, store, title: aboutStore(store).title, index, texts: texts !== undefined }
  }

  /** The index of the company in which this base is searched. Null: in the database of the Runtime. */
  readonly of = (areaId: string, base: string): OutsideIndex | null => {
    const one = this.find(areaId, base)
    if (one?.settings.use !== 'read') return null
    const known = this.known.get(one)
    if (known) return known
    const made = outsideOf(one.name, one.settings as unknown as CompanyIndexSettings, async (around, work) => {
      try {
        return await this.lines.with((one.settings as unknown as CompanyIndexSettings).store, { areaId, connection: one.name, ...around }, work)
      } catch (error) {
        if (error instanceof IndexAway && error.code === 'sign_in_needed') await this.signIns.tell(areaId, one.name, 'key')
        throw error
      }
    })
    this.known.set(one, made)
    return made
  }

  /** For the page of the connections and for whoever watches them: does the store answer, does it take the account, and is the index there? Null: there is no such connection. */
  async test({ areaId, connection, signal }: TestAsked): Promise<ConnectionTest | null> {
    const row = await this.base.store.inArea(areaId, (tx) => getConnection(tx, connection), 'indexes.test')
    if (row?.kind !== 'index' || !this.isOn(areaId)) return null
    const settings = row.settings as unknown as CompanyIndexSettings
    const { store, base, index = null, tls, host } = settings
    // one of ours has the name that the Runtime gave it, or the number that the store did
    const own = index === null ? await this.base.store.inArea(areaId, async (tx) => (await listOwnIndexes(tx, base)).findLast((one) => one.connection === connection && (one.state === 'ready' || one.state === 'fills')), 'indexes.test') : null
    const name = index ?? own?.there ?? own?.name ?? ownName({ names: ownNamesOf(store)! }, { area: areaId, base, chance: 'none' })
    return testOfIndex({ title: aboutStore(store).title, isEncrypted: host === undefined ? addressOf(settings).startsWith('https:') : tls !== 'off', notMadeYet: index === null && !own }, () => this.lines.with(store, { areaId, connection, timeoutMs: TEST_MS, ...(signal && { signal }) }, (its, line, within) => its.look(line, name, within)))
  }

  /** One look at an index with settings and a secret that nobody has saved yet. Nothing of them stays. `matched`: what of the settings somebody has chosen, and what is only there so that they have the form. */
  async tryOut(areaId: string, { name, settings }: IndexConnection, secret: string | null, matched: { fields: boolean; rights: boolean }, reader: readonly string[], limits: { withinMs: number; signal: AbortSignal }): Promise<TriedIndex> {
    const { isHeld, models, questions, readers, onStrange: _, onWithout: __, ...parts } = this.searchParts
    if (await isHeld(areaId, name)) throw new IndexAway('stopped', `A person holds the connection "${name}" back, so nothing leaves over it.`, false)
    const lines = new CompanyIndexLines({ ...this.lineParts, connectionOf: () => Promise.resolve({ settings, secret }) })
    try {
      const { fields, ...index } = outsideOf(name, settings, (around, asked) => lines.with(settings.store, { areaId, connection: name, ...around }, asked))
      const search = new OutsideSearch({ ...parts, isHeld, models, questions, readers })
      // the question of the test is made up
      return await withTextsOf(OF_NO_CASE, () => tryIndex({ models, questions, readers, search }, areaId, index, { fields: matched.fields ? fields : null, rights: matched.rights ? settings.rights! : null, reader }, limits))
    } finally {
      lines.close()
    }
  }

  /** The indexes that such an account sees there, not more than `most`. Nothing in them is read. */
  async there(areaId: string, { name, settings }: IndexConnection, secret: string | null, { most, withinMs, signal }: { most: number; withinMs: number; signal: AbortSignal }): Promise<IndexThere[]> {
    if (await this.searchParts.isHeld(areaId, name)) throw new IndexAway('stopped', `A person holds the connection "${name}" back, so nothing leaves over it.`, false)
    const lines = new CompanyIndexLines({ ...this.lineParts, connectionOf: () => Promise.resolve({ settings, secret }) })
    try {
      return await lines.with(settings.store, { areaId, connection: name, timeoutMs: withinMs, signal }, (its, line, within) => {
        if (!its.all) throw new StoreProblem('cannot', `${its.title} does not say which indexes it has. Write the name.`)
        return its.all(line, most, within)
      })
    } finally {
      lines.close()
    }
  }

  /** The test for a store in which the Runtime is to make an index of its own. A small one is made there, and is gone again at the end. */
  async tryOwn(areaId: string, { name, settings }: IndexConnection, secret: string | null, { size, model, signal }: { size: number; model: string; signal: AbortSignal }): Promise<TriedOwn> {
    if (await this.searchParts.isHeld(areaId, name)) throw new IndexAway('stopped', `A person holds the connection "${name}" back, so nothing leaves over it.`, false)
    const lines = new CompanyIndexLines({ ...this.lineParts, connectionOf: () => Promise.resolve({ settings, secret }) })
    try {
      return await tryOwnIndex(placeFrom(name, settings, (around) => ({ areaId, connection: name, ...around }), lines), { area: areaId, size, model, clock: this.base.clock, signal })
    } finally {
      lines.close()
    }
  }

  /** How many numbers the vectors of a base have, and which model makes them. A new base has none yet: then so many as with most models. */
  async vectorsOf(areaId: string, base: string): Promise<{ size: number; model: string }> {
    return this.base.store.inArea(areaId, async (tx) => {
      const shelf = (await getBase(tx, base))?.shelf
      const [model] = shelf === undefined ? [] : await listShelfModels(tx, shelf)
      return { size: (model && (await sizeOfVectors(tx, { shelf: shelf!, model: model.model }))) ?? USUAL_SIZE, model: model?.model ?? '' }
    }, 'indexes.size')
  }

  /** The same lines for a check of everything (RDY-4). Whoever asks over them has asked first whether anything may go out. */
  doorTo(areaId: string, { name, settings }: IndexConnection, filesModel: string): IndexDoor {
    return indexDoor(this.lines, { areaId, connection: name, settings, filesModel })
  }

  /** What the account may do there that the Runtime does not need. Null: the store does not say it, or not to this account, and that is no mistake of anybody. */
  async tooMuch(areaId: string, { name, settings }: IndexConnection, secret: string | null, limits: { withinMs: number; signal: AbortSignal }): Promise<string[] | null> {
    if (!saysRights(settings.store) || (await this.isHeld(areaId, name))) return null
    const lines = new CompanyIndexLines({ ...this.lineParts, connectionOf: () => Promise.resolve({ settings, secret }) })
    try {
      return await lines.with(settings.store, { areaId, connection: name, timeoutMs: limits.withinMs, signal: limits.signal }, (its, line, within) => its.tooMuch!(line, settings.use, within))
    } catch (error) {
      if (error instanceof IndexAway || error instanceof StoreProblem || limits.signal.aborted) return null
      throw error
    } finally {
      lines.close()
    }
  }

  close(): void {
    this.lines.close()
  }
}

/** The settings as the search needs them. */
export function outsideOf(connection: string, settings: CompanyIndexSettings, run: OutsideIndex['run']): OutsideIndex {
  const { store, index, fields, rights, everybody = null, model, ask_as_person: asPerson = false } = settings
  return {
    connection, title: aboutStore(store).title, index: index!, fields: fields!, run,
    rights: fields!.rights === undefined ? null : { in: rights!, everybody }, asPerson,
    comparesItself: aboutStore(store).byQuestion === true && fields!.vector === undefined,
    model: (model ?? null) as JsonObject | null,
    digest: createHash('sha256').update(JSON.stringify(settings)).digest('hex'),
  }
}

/** Where an index of our own is made: the store at its address. Another account there finds the same one. */
function placeFrom(connection: string, settings: CompanyIndexSettings, around: (one: { timeoutMs: number; signal?: AbortSignal; mayWrite?: true }) => Around, lines: CompanyIndexLines, onNoSignIn?: () => Promise<void>): OwnIndexPlace {
  const { store, url = null, project = null, region = null, host = null, port = null, database = null, texts } = settings
  const { title } = aboutStore(store)
  const asked = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work
    } catch (error) {
      if (error instanceof IndexAway && error.code === 'sign_in_needed') await onNoSignIn?.()
      throw error
    }
  }
  const notWritten = (): StoreProblem => new StoreProblem('cannot', `The Runtime does not write into ${title}.`)
  return {
    connection, title, names: ownNamesOf(store)!, texts: texts !== undefined,
    whose: project === null ? `${title} at ${url ?? host}${database === null ? '' : `, database "${database}"`}` : `${title} in the project "${project}", region "${region}"`,
    place: createHash('sha256').update(JSON.stringify([store, url, host?.toLowerCase() ?? null, port, database, ...(project === null ? [] : [project, region])])).digest('hex'),
    run: (how, work) => asked(lines.with(store, around(how), (its, line, signal) => {
      if (!its.own) throw notWritten()
      return work(its.own, line, signal)
    })),
    ...(keepsFiles(store) && { files: (how, work) => asked(lines.with(store, around(how), (its, line, signal) => {
      if (!its.ownFiles) throw notWritten()
      return work(its.ownFiles, line, signal)
    })) } satisfies Pick<OwnIndexPlace, 'files'>),
  }
}
