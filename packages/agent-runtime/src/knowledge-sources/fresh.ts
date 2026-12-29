/**
 * Before somebody gets a text of a document system, its rights there are not older than an hour, and not older than the last reading (KBS-8): what is older is asked for once more, a few
 * documents at a time and for two seconds. A document that nobody could ask for is left out, and the answer says that some of this source are, but never which ones or whether they would fit.
 */
import { documentsIn, type LookedAt, type LookOptions, readAsThere, type RightsThere, withoutDocuments } from '../knowledge-bases/there.ts'
import type { DocumentSearch, SearchAnswer, SearchQuestion } from '../search/index.ts'
import { type AreaTx, type BaseRow, getSource, listSources, type RightsToLookAt, type Store } from '../store/index.ts'
import type { RightsParts, SourceRights } from './rights.ts'
import { isNameThere, isSystem, systemOf } from './there.ts'

/** Documents that a question waits for. The next question asks for the others. */
const MOST_ASKED = 30
const WITHIN_MS = 2_000
type Asked = RightsToLookAt & { id: string }

/** For whoever reads the answer, and for the developer who looks into the run and sees that a person finds more. It names no document, and no source. */
const FOR_NO_PERSON = 'This search is for no person, so documents that have the rights of another system, such as SharePoint, are not in the answer. With "access: person" at its connection, a package searches for the person who asks.'

const NOTHING: LookedAt = { closed: new Set(), gone: new Set(), sources: [], isNew: false }

export class FreshRights implements RightsThere {
  /** Two questions at the same moment ask for a document once. */
  private readonly going = new Map<string, Promise<unknown>>()

  constructor(private readonly parts: Pick<RightsParts, 'store' | 'log'> & { isStopped(areaId: string): Promise<boolean> }, private readonly rights: SourceRights) {}

  /** As the documents of this base name whoever asks. `reader`: as the roles here name them. */
  namesOf(tx: AreaTx, base: Pick<BaseRow, 'id'>, reader: readonly string[]): Promise<readonly string[]> {
    return this.rights.namesOf(tx, base, reader)
  }

  async look(areaId: string, base: string, given: readonly string[], { most = MOST_ASKED, withinMs = WITHIN_MS, signal }: LookOptions = {}): Promise<LookedAt> {
    const names = [...new Set(given.filter(isNameThere))]
    if (names.length === 0) return NOTHING
    const until = performance.now() + withinMs
    const old = await this.old(areaId, base, names)
    if (old.length === 0) return NOTHING
    const left = until - performance.now()
    const asked = left <= 0 || (await this.parts.isStopped(areaId)) ? [] : old.filter((one): one is Asked => one.id !== null).slice(0, most)
    const within = AbortSignal.any([AbortSignal.timeout(Math.max(1, Math.round(left))), ...(signal ? [signal] : [])])
    await Promise.all([...Map.groupBy(asked, ({ source }) => source)].map(async ([source, files]) => {
      const keyOf = ({ address }: Asked) => `${areaId} ${source} ${address}`
      const others = files.flatMap((one) => this.going.get(keyOf(one)) ?? [])
      const own = files.filter((one) => !this.going.has(keyOf(one)))
      const work = own.length === 0 ? null : this.ask(areaId, source, own, within)
      if (work) for (const one of own) this.going.set(keyOf(one), work)
      try {
        await Promise.all([work, ...others])
      } finally {
        for (const one of own) this.going.delete(keyOf(one))
      }
    }))
    signal?.throwIfAborted()
    const still = asked.length === 0 ? old : await this.old(areaId, base, old.map(({ address }) => address))
    const isNew = still.length < old.length
    if (still.length === 0) return { ...NOTHING, isNew }
    const gone = still.filter(({ id }) => id === null)
    const closed = still.filter(({ id }) => id !== null)
    const titles = closed.length === 0 ? [] : await this.parts.store.inArea(areaId, async (tx) => (await listSources(tx, base)).filter(({ id }) => closed.some(({ source }) => source === id)).map(({ title }) => title), 'sources.closed')
    return { closed: new Set(closed.map(({ address }) => address)), gone: new Set(gone.map(({ address }) => address)), sources: titles, isNew }
  }

  private old(areaId: string, base: string, names: readonly string[]): Promise<RightsToLookAt[]> {
    return this.parts.store.inArea(areaId, (tx) => this.rights.toLookAt(tx, base, names), 'sources.old_rights')
  }

  /** What goes wrong here is no matter of the question: the documents stay closed, and the reading of the source says why. */
  private async ask(areaId: string, id: string, files: readonly Asked[], signal: AbortSignal): Promise<void> {
    try {
      const source = await this.parts.store.inArea(areaId, (tx) => getSource(tx, id), 'sources.get')
      if (source) await this.rights.ask(areaId, source, files, { signal, since: source.rightsFrom })
    } catch (error) {
      this.parts.log.warn('source_rights_not_asked', { area: areaId, source: id, problem: String((error as { code?: unknown } | null)?.code ?? (error instanceof Error ? error.name : 'unknown')) })
    }
  }
}

/** The search in the knowledge bases, for documents that have their rights from another system too. Everybody who searches in a base goes through it. */
export class FreshSearch implements Pick<DocumentSearch, 'ask'> {
  constructor(private readonly store: Pick<Store, 'inArea'>, private readonly inner: Pick<DocumentSearch, 'ask'>, private readonly fresh: FreshRights) {}

  async ask(question: SearchQuestion): Promise<SearchAnswer | null> {
    const { areaId, shelf, reader, signal } = question
    if (shelf.kind !== 'base' || !reader) return this.inner.ask(question)
    const begun = performance.now()
    const { found, closed, gone, sources } = await readAsThere(this.fresh, areaId, shelf.owner, async () => {
      // what somebody is there can have changed with what was asked
      const names = await this.store.inArea(areaId, (tx) => this.fresh.namesOf(tx, { id: shelf.owner }, reader), 'sources.reader')
      return this.inner.ask({ ...question, reader: names })
    }, (answer) => (answer ? documentsIn(answer) : []), { most: MOST_ASKED, withinMs: WITHIN_MS, signal })
    const isForNobody = found !== null && reader.length === 0 && (await this.hasRightsThere(areaId, shelf.owner))
    return found && { ...withoutDocuments(found, closed.union(gone)), ms: performance.now() - begun, ...(sources.length > 0 && { notAsked: sources }), ...(isForNobody && { said: [...(found.said ?? []), FOR_NO_PERSON] }) }
  }

  private hasRightsThere(areaId: string, base: string): Promise<boolean> {
    return this.store.inArea(areaId, async (tx) => (await listSources(tx, base)).some(({ kind, settings }) => isSystem(kind) && systemOf(settings).rights === 'there'), 'sources.have_rights')
  }
}
