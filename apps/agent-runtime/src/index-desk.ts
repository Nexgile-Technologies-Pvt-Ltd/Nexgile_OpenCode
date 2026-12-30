/**
 * How an administrator says where a knowledge base is searched (KBS-7, docs/agents/company-index.md): the index of a store is looked at with what
 * they have typed, before any of it is kept, and it is kept only when a search finds something in it. The connection itself is a setting of the
 * area with its rules, as each other connection.
 */
import { createHmac, randomBytes } from 'node:crypto'
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import { type CompanyIndexSettings, aboutStore, connectionOfBase, IndexAway, LEAST_REASON, StoreProblem } from '@nexgile/agent-runtime/connectors/company-index'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type IndexThere, type NotUsable, type OwnIndexNow, type OwnIndexWriter, type TriedIndex, type TriedOwn, whyNotUsable } from '@nexgile/agent-runtime/search'
import { getBase, listBases, listShelfModels, listSources, sizeOfVectors, type Store } from '@nexgile/agent-runtime/store'
import type { CompanyIndexes } from './company-indexes.ts'
import type { ConnectionAnswer, SavedConnections } from './saved-connections.ts'

/** What a person has typed about the index of a base. Fields that nobody has matched yet are looked for. */
export interface IndexToTry {
  /** Without `base`: that one is said beside it. */
  settings: JsonObject
  secret: Readonly<Record<string, string>> | null
  /** The secret of the area that it uses in place of one of its own (`ConnectionToSave.named`). */
  named?: Readonly<Record<string, string | null>> | undefined
  replaces: number | null
  by: string
  /** The same person with their roles: only what they may see themself is named. */
  reader: readonly string[]
}
export interface IndexToSave extends IndexToTry {
  secretEndsAt: Date | null
  reason: string
}

export type IndexTest = { ok: boolean; /** Why not. */ code: string | null; message: string | null; /** Null: nobody got so far, or the Runtime makes the index itself. */ found: TriedIndex | null; /** What came of a small index that was made for the test. Null: none was. */ wrote: TriedOwn | null; /** Rights of the account that nothing here needs. Null: the store does not say it. */ tooMuch: string[] | null }
type NotTried = Exclude<Awaited<ReturnType<SavedConnections['toTry']>>, { kind: 'ready' }>
export type IndexRefused = { kind: 'has_documents'; documents: number }
export type IndexTried = { kind: 'tried'; test: IndexTest } | NotTried | IndexRefused
/** The indexes that are there, for whoever does not know the name of the right one. `isWhole`: there are no more. */
export interface IndexesThere {
  ok: boolean
  code: string | null
  message: string | null
  there: IndexThere[]
  isWhole: boolean
}
export type IndexesSeen = { kind: 'seen'; seen: IndexesThere } | NotTried | IndexRefused
export type IndexSaved = Extract<ConnectionAnswer, { kind: 'saved' }> | { kind: 'not_usable'; test: IndexTest } | NotTried | IndexRefused

/** Its connection goes, and the base is searched in the database of the Runtime again. */
export interface IndexToTakeAway {
  replaces: number | null
  reason: string
  by: string
  /** What the Runtime has made in the store stays there: a person says so, because the store does not answer. */
  leave: boolean
}
export type IndexTakenAway = { kind: 'gone'; /** Indexes of ours that were deleted in the store. */ dropped: number } | { kind: 'waits'; proposal: string } | { kind: 'not_there' } | { kind: 'only_in_file' } | { kind: 'away'; message: string } | (SettingAnswer & { kind: 'refused' })

interface Parts {
  indexes: CompanyIndexes
  writer: Pick<OwnIndexWriter, 'now' | 'takeAway' | 'hurry'>
  desk: Pick<SettingsDesk, 'wouldBe' | 'goBack'>
  saved: Pick<SavedConnections, 'toTry' | 'save'>
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
}

/** One request, and all of them together: a person waits for it on a page. */
const EACH_MS = 15_000
const ALL_MS = 60_000
/** Nobody waits long for what is only good to know. */
const RIGHTS_MS = 5_000
/** More of them nobody reads through: whoever has so many knows the name. */
const MOST_THERE = 300
/** So long a test that went well counts for the same settings with the same secret: somebody reads it, and then keeps the index. */
const COUNTS_MS = 5 * 60_000
/** Of the vectors in a test, when the base has none yet. */
const USUAL_SIZE = 1_024
/** Stands in the settings for the time of a test, so that they have their form. */
const NOT_SAID = 'x'.repeat(LEAST_REASON)

export class IndexDesk {
  private readonly right = new Map<string, { at: number; test: IndexTest }>()
  private readonly ofThisProgram = randomBytes(32)

  constructor(private readonly parts: Parts) {}

  /** The connection of a base, whatever its name is. */
  nameOf(areaId: string, base: string): string {
    return this.parts.indexes.connectionOf(areaId, base)?.name ?? connectionOfBase(base)
  }

  /** Whether its documents stand in an index of the company. */
  isRead = (areaId: string, base: string): boolean => this.parts.indexes.whereIs(areaId, base)?.use === 'read'

  /** The base of each connection with an index, for whoever looks at the connections. One that is not there any more has no title. */
  async bases(areaId: string): Promise<Map<string, { id: string; title: string }>> {
    const all = this.parts.indexes.connections(areaId)
    if (all.length === 0) return new Map()
    const rows = await this.parts.store.inArea(areaId, (tx) => listBases(tx, all.map(({ base }) => base)), 'indexes.bases')
    const titles = new Map(rows.map(({ id, title }) => [id, title]))
    return new Map(all.flatMap(({ name, base }) => (titles.has(base) ? [[name, { id: base, title: titles.get(base)! }] as const] : [])))
  }

  /** Documents that the base has here, or is about to have, or the sources that bring some. Whoever connected an index of the company would hide them. */
  async ownDocuments(areaId: string, base: string): Promise<number> {
    const { row, sources } = await this.parts.store.inArea(areaId, async (tx) => ({ row: (await listBases(tx, [base]))[0], sources: (await listSources(tx, base)).length }), 'indexes.documents')
    return row ? Math.max(row.documents, row.waiting, row.openChanges, row.latest > row.inUse ? 1 : 0, sources) : 0
  }

  async test(areaId: string, base: string, asked: IndexToTry): Promise<IndexTried> {
    const ready = await this.ready(areaId, base, asked, withForm(asked.settings))
    return ready.kind === 'ready' ? { kind: 'tried', test: await this.ask(areaId, ready, asked.reader) } : ready
  }

  /** Which indexes such an account sees there. Nothing in them is read, and nothing is kept. */
  async there(areaId: string, base: string, asked: IndexToTry): Promise<IndexesSeen> {
    // which of them it is to be is the question
    const settings: JsonObject = { ...asked.settings, use: 'read', index: NOT_SAID }
    const ready = await this.ready(areaId, base, { ...asked, settings }, withForm(settings))
    if (ready.kind !== 'ready') return ready
    try {
      const all = await this.parts.indexes.there(areaId, { name: ready.name, settings: ready.settings as unknown as CompanyIndexSettings }, ready.secret === '' ? null : ready.secret, { most: MOST_THERE + 1, withinMs: EACH_MS, signal: AbortSignal.timeout(ALL_MS) })
      return { kind: 'seen', seen: { ok: true, code: null, message: null, there: all.slice(0, MOST_THERE), isWhole: all.length <= MOST_THERE } }
    } catch (error) {
      const { code, message } = notTested(error)
      return { kind: 'seen', seen: { ok: false, code, message, there: [], isWhole: true } }
    }
  }

  async save(areaId: string, base: string, { reason, secretEndsAt, ...asked }: IndexToSave): Promise<IndexSaved> {
    // as somebody typed them: what only a test may leave out is refused here with its field, before anybody asks the store
    const ready = await this.ready(areaId, base, asked, asked.settings)
    // a secret of the area goes to a new place when a second administrator has agreed: until then there is nothing to test, and the change waits
    const waits = ready.kind === 'wrong_secret' && ready.needsTwo === true
    if (ready.kind !== 'ready' && !waits) return ready
    if (ready.kind === 'ready') {
      const known = this.right.get(ready.key)
      if (!known || this.parts.clock.now().getTime() - known.at > COUNTS_MS) {
        const test = await this.ask(areaId, ready, asked.reader)
        if (!test.ok) return { kind: 'not_usable', test }
      }
    }
    const answer = await this.parts.saved.save(areaId, { kind: 'index', name: this.nameOf(areaId, base), settings: { ...asked.settings, base }, secret: asked.secret, named: asked.named, secretEndsAt, test: false, replaces: asked.replaces, reason, by: asked.by })
    if (answer.kind === 'not_right') throw new TypeError('only a database is asked when it is saved')
    if (answer.kind === 'saved' && answer.saved.proposal === null) await this.parts.writer.hurry(areaId, base)
    return answer
  }

  /** Somebody has given this connection its secret, or another one: an index that waits for it goes on now, not only after its pause. */
  async hurryConnection(areaId: string, connection: string): Promise<void> {
    const its = this.parts.indexes.connections(areaId).find(({ name }) => name === connection)
    if (its) await this.parts.writer.hurry(areaId, its.base)
  }

  /** How far the index is that this base keeps for itself. Null: it has none. */
  own(areaId: string, base: string): Promise<OwnIndexNow | null> {
    return this.parts.writer.now(areaId, base)
  }

  /** What the Runtime has made over there goes first: without the connection nobody could delete it any more. */
  async takeAway(areaId: string, base: string, { replaces, reason, by, leave }: IndexToTakeAway): Promise<IndexTakenAway> {
    const { indexes, writer, desk } = this.parts
    const connection = indexes.connectionOf(areaId, base)
    if (!connection) return { kind: 'not_there' }
    const change = { name: `connections.${connection.name}`, replaces, reason, by }
    const would = await desk.wouldBe(areaId, { ...change, value: null })
    if (would.kind === 'refused') return would.code === 'unchanged' ? { kind: 'only_in_file' } : would
    let dropped = 0
    if (would.kind === 'changed' && !leave) {
      try {
        ;({ dropped } = await writer.takeAway(areaId, base, AbortSignal.timeout(ALL_MS)))
      } catch (error) {
        return { kind: 'away', message: notTested(error).message! }
      }
    }
    const answer = await desk.goBack(areaId, { ...change, to: 0 })
    return answer.kind === 'changed' ? { kind: 'gone', dropped } : answer
  }

  /** By the rules for settings, with the secret. `form`: what they are held to. */
  private async ready(areaId: string, base: string, { settings, secret, named, replaces, by }: IndexToTry, form: JsonObject): Promise<{ kind: 'ready'; key: string; name: string; settings: JsonObject; matched: { fields: boolean; rights: boolean }; secret: string } | NotTried | IndexRefused> {
    const documents = settings.use === 'read' ? await this.ownDocuments(areaId, base) : 0
    if (documents > 0) return { kind: 'has_documents', documents }
    const name = this.nameOf(areaId, base)
    const matched = { fields: settings.fields !== undefined, rights: settings.rights !== undefined }
    const whole = { ...form, base }
    const may = await this.parts.saved.toTry(areaId, { kind: 'index', name, settings: whole, secret, named, test: false, replaces, by })
    if (may.kind !== 'ready') return may
    // whom it is opened to, and why, says nothing about what a search finds in it
    const { open_to_all: _, texts, ...tested } = settings
    const key = createHmac('sha256', this.ofThisProgram).update(JSON.stringify([areaId, base, inOrder(tested), texts !== undefined, may.secret])).digest('hex')
    return { kind: 'ready', key, name, settings: whole, matched, secret: may.secret }
  }

  private async ask(areaId: string, { key, name, settings, matched, secret }: { key: string; name: string; settings: JsonObject; matched: { fields: boolean; rights: boolean }; secret: string }, reader: readonly string[]): Promise<IndexTest> {
    const its = settings as unknown as CompanyIndexSettings
    const given = secret === '' ? null : secret
    const said = await (its.use === 'write' ? this.write(areaId, name, its, given) : this.look(areaId, name, its, matched, given, reader))
    const test = said.ok ? { ...said, tooMuch: await this.parts.indexes.tooMuch(areaId, { name, settings: its }, given, { withinMs: RIGHTS_MS, signal: AbortSignal.timeout(RIGHTS_MS) }) } : said
    const at = this.parts.clock.now().getTime()
    for (const [other, one] of this.right) if (at - one.at > COUNTS_MS) this.right.delete(other)
    if (test.ok) this.right.set(key, { at, test })
    return test
  }

  private async write(areaId: string, name: string, settings: CompanyIndexSettings, secret: string | null): Promise<IndexTest> {
    const { size, model } = await this.parts.store.inArea(areaId, async (tx) => {
      const shelf = (await getBase(tx, settings.base))?.shelf
      const [model] = shelf === undefined ? [] : await listShelfModels(tx, shelf)
      return { size: model ? await sizeOfVectors(tx, { shelf: shelf!, model: model.model }) : null, model: model?.model ?? '' }
    }, 'indexes.size')
    try {
      return { ok: true, code: null, message: null, found: null, tooMuch: null, wrote: await this.parts.indexes.tryOwn(areaId, { name, settings }, secret, { size: size ?? USUAL_SIZE, model, signal: AbortSignal.timeout(ALL_MS) }) }
    } catch (error) {
      return notTested(error)
    }
  }

  private async look(areaId: string, name: string, settings: CompanyIndexSettings, matched: { fields: boolean; rights: boolean }, secret: string | null, reader: readonly string[]): Promise<IndexTest> {
    try {
      const found = await this.parts.indexes.tryOut(areaId, { name, settings }, secret, matched, reader, { withinMs: EACH_MS, signal: AbortSignal.timeout(ALL_MS) })
      const wrong: { code: NotUsable; message: string } | null = whyNotUsable(found, aboutStore(settings.store).title)
      return { ok: wrong === null, code: wrong?.code ?? null, message: wrong?.message ?? null, found, wrote: null, tooMuch: null }
    } catch (error) {
      return notTested(error)
    }
  }
}

/** What the store has said in place of an answer. Anything else is a mistake of the program. */
function notTested(error: unknown): IndexTest {
  if (error instanceof IndexAway || error instanceof StoreProblem) return { ok: false, code: error.code, message: error.message, found: null, wrote: null, tooMuch: null }
  if (error instanceof DOMException && error.name === 'TimeoutError') return { ok: false, code: 'too_slow', message: `The store did not answer all questions within ${ALL_MS / 1_000} seconds.`, found: null, wrote: null, tooMuch: null }
  throw error
}

/** Somebody who has not matched the fields yet, or not said who may see the parts, can test the rest already. It is not kept like this. */
function withForm(settings: JsonObject): JsonObject {
  // why the texts may lie there can be written after the test
  if (settings.use !== 'read') return typeof settings.texts === 'object' && settings.texts !== null ? { ...settings, texts: { reason: NOT_SAID } } : settings
  const fields = (settings.fields ?? { text: NOT_SAID }) as JsonObject
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) return settings
  const says: JsonObject = settings.ask_as_person === true ? {} : fields.rights === undefined ? (settings.open_to_all === undefined ? { open_to_all: { reason: NOT_SAID } } : {}) : settings.rights === undefined ? { rights: 'groups' } : {}
  return { ...settings, fields, ...says }
}

const inOrder = (value: Json): Json => (Array.isArray(value) || typeof value !== 'object' || value === null ? value : Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, inOrder(one)])))
