/**
 * How an administrator says where a knowledge base is searched (KBS-7, docs/agents/company-index.md): the index of a store is looked at with what
 * they have typed, before any of it is kept, and it is kept only when a search finds something in it. The connection itself is a setting of the
 * area with its rules, as each other connection.
 */
import { createHmac, randomBytes } from 'node:crypto'
import { type CompanyIndexSettings, aboutStore, connectionOfBase, IndexAway, LEAST_REASON, StoreProblem } from '@nexgile/agent-runtime/connectors/company-index'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type NotUsable, type TriedIndex, whyNotUsable } from '@nexgile/agent-runtime/search'
import { listBases, listSources, type Store } from '@nexgile/agent-runtime/store'
import type { CompanyIndexes } from './company-indexes.ts'
import type { ConnectionAnswer, SavedConnections } from './saved-connections.ts'

/** What a person has typed about the index of a base. Fields that nobody has matched yet are looked for. */
export interface IndexToTry {
  /** Without `base`: that one is said beside it. */
  settings: JsonObject
  secret: Readonly<Record<string, string>> | null
  replaces: number | null
  by: string
}
export interface IndexToSave extends IndexToTry {
  secretEndsAt: Date | null
  reason: string
}

export type IndexTest = { ok: boolean; /** Why not. */ code: string | null; message: string | null; /** Null: nobody got so far. */ found: TriedIndex | null }
type NotTried = Exclude<Awaited<ReturnType<SavedConnections['toTry']>>, { kind: 'ready' }>
export type IndexRefused = { kind: 'has_documents'; documents: number }
export type IndexTried = { kind: 'tried'; test: IndexTest } | NotTried | IndexRefused
export type IndexSaved = Extract<ConnectionAnswer, { kind: 'saved' }> | { kind: 'not_usable'; test: IndexTest } | NotTried | IndexRefused

interface Parts {
  indexes: CompanyIndexes
  saved: Pick<SavedConnections, 'toTry' | 'save'>
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
}

/** One request, and all of them together: a person waits for it on a page. */
const EACH_MS = 15_000
const ALL_MS = 60_000
/** So long a test that went well counts for the same settings with the same secret: somebody reads it, and then keeps the index. */
const COUNTS_MS = 5 * 60_000
/** Stands in the settings for the time of a test, so that they have their form. */
const NOT_SAID = 'x'.repeat(LEAST_REASON)

export class IndexDesk {
  private readonly right = new Map<string, { at: number; test: IndexTest }>()
  private readonly own = randomBytes(32)

  constructor(private readonly parts: Parts) {}

  /** The connection of a base, whatever its name is. */
  nameOf(areaId: string, base: string): string {
    return this.parts.indexes.connectionOf(areaId, base)?.name ?? connectionOfBase(base)
  }

  /** Documents that the base has here, or is about to have, or the sources that bring some. Whoever connected an index of the company would hide them. */
  async ownDocuments(areaId: string, base: string): Promise<number> {
    const { row, sources } = await this.parts.store.inArea(areaId, async (tx) => ({ row: (await listBases(tx, [base]))[0], sources: (await listSources(tx, base)).length }), 'indexes.documents')
    return row ? Math.max(row.documents, row.waiting, row.openChanges, row.latest > row.inUse ? 1 : 0, sources) : 0
  }

  async test(areaId: string, base: string, asked: IndexToTry): Promise<IndexTried> {
    const ready = await this.ready(areaId, base, asked, withForm(asked.settings))
    return ready.kind === 'ready' ? { kind: 'tried', test: await this.ask(areaId, ready) } : ready
  }

  async save(areaId: string, base: string, { reason, secretEndsAt, ...asked }: IndexToSave): Promise<IndexSaved> {
    // as somebody typed them: what only a test may leave out is refused here with its field, before anybody asks the store
    const ready = await this.ready(areaId, base, asked, asked.settings)
    if (ready.kind !== 'ready') return ready
    const known = this.right.get(ready.key)
    if (!known || this.parts.clock.now().getTime() - known.at > COUNTS_MS) {
      const test = await this.ask(areaId, ready)
      if (!test.ok) return { kind: 'not_usable', test }
    }
    const answer = await this.parts.saved.save(areaId, { kind: 'index', name: ready.name, settings: { ...asked.settings, base }, secret: asked.secret, secretEndsAt, test: false, replaces: asked.replaces, reason, by: asked.by })
    if (answer.kind === 'not_right') throw new TypeError('only a database is asked when it is saved')
    return answer
  }

  /** By the rules for settings, with the secret. `form`: what they are held to. */
  private async ready(areaId: string, base: string, { settings, secret, replaces, by }: IndexToTry, form: JsonObject): Promise<{ kind: 'ready'; key: string; name: string; settings: JsonObject; matched: { fields: boolean; rights: boolean }; secret: string } | NotTried | IndexRefused> {
    const documents = settings.use === 'read' ? await this.ownDocuments(areaId, base) : 0
    if (documents > 0) return { kind: 'has_documents', documents }
    const name = this.nameOf(areaId, base)
    const matched = { fields: settings.fields !== undefined, rights: settings.rights !== undefined }
    const whole = { ...form, base }
    const may = await this.parts.saved.toTry(areaId, { kind: 'index', name, settings: whole, secret, test: false, replaces, by })
    if (may.kind !== 'ready') return may
    const key = createHmac('sha256', this.own).update(JSON.stringify([areaId, base, inOrder(settings), may.secret])).digest('hex')
    return { kind: 'ready', key, name, settings: whole, matched, secret: may.secret }
  }

  private async ask(areaId: string, { key, name, settings, matched, secret }: { key: string; name: string; settings: JsonObject; matched: { fields: boolean; rights: boolean }; secret: string }): Promise<IndexTest> {
    const its = settings as unknown as CompanyIndexSettings
    const test = await this.look(areaId, name, its, matched, secret === '' ? null : secret)
    const at = this.parts.clock.now().getTime()
    for (const [other, one] of this.right) if (at - one.at > COUNTS_MS) this.right.delete(other)
    if (test.ok) this.right.set(key, { at, test })
    return test
  }

  private async look(areaId: string, name: string, settings: CompanyIndexSettings, matched: { fields: boolean; rights: boolean }, secret: string | null): Promise<IndexTest> {
    try {
      const found = await this.parts.indexes.tryOut(areaId, { name, settings }, secret, matched, { withinMs: EACH_MS, signal: AbortSignal.timeout(ALL_MS) })
      const wrong: { code: NotUsable; message: string } | null = whyNotUsable(found, aboutStore(settings.store).title)
      return { ok: wrong === null, code: wrong?.code ?? null, message: wrong?.message ?? null, found }
    } catch (error) {
      if (error instanceof IndexAway || error instanceof StoreProblem) return { ok: false, code: error.code, message: error.message, found: null }
      if (error instanceof DOMException && error.name === 'TimeoutError') return { ok: false, code: 'too_slow', message: `The index did not answer all questions within ${ALL_MS / 1_000} seconds.`, found: null }
      throw error
    }
  }
}

/** Somebody who has not matched the fields yet, or not said who may see the parts, can test the rest already. It is not kept like this. */
function withForm(settings: JsonObject): JsonObject {
  if (settings.use !== 'read') return settings
  const fields = (settings.fields ?? { text: NOT_SAID }) as JsonObject
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) return settings
  const says: JsonObject = fields.rights === undefined ? (settings.open_to_all === undefined ? { open_to_all: { reason: NOT_SAID } } : {}) : settings.rights === undefined ? { rights: 'groups' } : {}
  return { ...settings, fields, ...says }
}

const inOrder = (value: Json): Json => (Array.isArray(value) || typeof value !== 'object' || value === null ? value : Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, inOrder(one)])))
