/**
 * Tells Studio of the databases of the areas whose administrators have said so (CMP-3, docs/cloud/company-map-sources.md): how each is called, whether it answers,
 * digests by which the same one is known again, and the names of its tables. Every message has all of them, so what is not there any more is gone in Studio too,
 * and a message that came twice or got lost leaves nothing wrong.
 *
 * Studio says whose tables it wants to know. They are read one database after the other, beside the messages, so that a slow one holds nobody up, and not sooner
 * again than after `READ_AGAIN_MS`, whatever Studio says: how often a database of the company is asked is decided here.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHash } from 'node:crypto'
import { STUDIO_LINK_LIMITS, STUDIO_LINK_SOURCE_LIMITS as L, type StudioLinkSource, type StudioLinkSourceTable } from '@nexgile/agent-spec/studio-link'
import type { Clock } from '../contracts/index.ts'
import type { StudioClient } from './client.ts'

export interface SourceTables {
  tables: StudioLinkSourceTable[]
  /** The database has more of them. */
  isCut: boolean
}
export interface SourcesOfAreas {
  /** The areas that let Studio know their databases now. */
  areas(): readonly string[]
  /** What is known of them now, without waiting for a database. `secret` null: there is none yet, so the marks stay empty. `signal`: of what it begins beside. */
  of(area: string, secret: Uint8Array | null, signal: AbortSignal): Promise<StudioLinkSource[]>
  /** What is in one of them. Null: it does not say it now. */
  tables(area: string, connection: string, signal: AbortSignal): Promise<SourceTables | null>
}
export interface SourceTellerOptions {
  sources: SourcesOfAreas
  clock: Clock
  onError(err: unknown): void
}
type Client = Pick<StudioClient, 'tellSources' | 'tellSourceTables'>

/** What did not change is told again after this time: Studio then says whose tables it wants, and one that came back from a backup hears all of it. */
const TELL_AGAIN_MS = 5 * 60_000
const READ_AGAIN_MS = 10 * 60_000
/** Of a page, so that no message becomes as large as Studio takes at most. */
const PAGE_BYTES = 1024 * 1024

export class SourceTeller {
  /** It comes from Studio and stays in the memory. */
  private secret: { id: string; key: Uint8Array; of: string } | null = null
  private told: { text: string; at: number } | null = null
  private readonly tried = new Map<string, number>()
  private reading: Promise<void> | null = null

  constructor(private readonly options: SourceTellerOptions) {}

  tells(area: string): boolean {
    return this.options.sources.areas().includes(area)
  }

  /** `publicKey`: the pairing. Another one is another organisation perhaps. */
  async tell(client: Client, publicKey: string, signal: AbortSignal): Promise<void> {
    const { sources, clock } = this.options
    const areas = sources.areas().slice(0, STUDIO_LINK_LIMITS.areas)
    // whoever never told anything has nothing to take back: that no area tells is said with the state of the areas (`StudioLinkAreaNow.sources`)
    if (areas.length === 0 && this.told === null) return
    if (this.secret?.of !== publicKey) this.secret = null
    for (let round = 0; round < 2; round++) {
      let room: number = L.connections
      const all: Array<{ id: string; sources: StudioLinkSource[] }> = []
      for (const id of areas) {
        const own = (await sources.of(id, this.secret?.key ?? null, signal)).slice(0, room)
        room -= own.length
        all.push({ id, sources: own })
      }
      signal.throwIfAborted()
      const now = clock.now().getTime()
      const text = JSON.stringify([publicKey, this.secret?.id ?? null, all])
      if (this.told?.text === text && Math.abs(now - this.told.at) < TELL_AGAIN_MS) return
      const { secret, wants = [] } = await client.tellSources({ secret: this.secret?.id ?? null, areas: all }, signal)
      if (!secret) {
        this.told = { text, at: now }
        return this.read(client, wants.filter(({ area }) => areas.includes(area)), signal)
      }
      this.secret = { id: secret.id, key: new Uint8Array(Buffer.from(secret.key, 'base64url')), of: publicKey }
    }
  }

  /** For tests and for the end of the program: what is read now is over. */
  async settled(): Promise<void> {
    await this.reading
  }

  private read(client: Client, wants: ReadonlyArray<{ area: string; connection: string }>, signal: AbortSignal): void {
    if (this.reading) return
    const now = this.options.clock.now().getTime()
    for (const [key, at] of this.tried) if (Math.abs(now - at) >= READ_AGAIN_MS) this.tried.delete(key)
    const due = wants.filter((one) => !this.tried.has(keyOf(one)))
    if (due.length === 0) return
    this.reading = this.readAll(client, due, signal)
      .catch((err: unknown) => { if (!signal.aborted) this.options.onError(err) })
      .finally(() => { this.reading = null })
  }

  private async readAll(client: Client, due: ReadonlyArray<{ area: string; connection: string }>, signal: AbortSignal): Promise<void> {
    const { sources, clock } = this.options
    for (const { area, connection } of due) {
      signal.throwIfAborted()
      // somebody can have switched it off while another one was read
      if (!this.tells(area)) continue
      this.tried.set(keyOf({ area, connection }), clock.now().getTime())
      const found = await sources.tables(area, connection, signal)
      if (found && this.tells(area)) await send(client, area, connection, found, signal)
    }
  }
}

const keyOf = ({ area, connection }: { area: string; connection: string }): string => JSON.stringify([area, connection])

async function send(client: Client, area: string, connection: string, { tables, isCut }: SourceTables, signal: AbortSignal): Promise<void> {
  const digest = createHash('sha256').update(JSON.stringify([isCut, tables])).digest('base64url')
  let from = 0
  do {
    const page: StudioLinkSourceTable[] = []
    for (let bytes = 0; page.length < L.tablesOfMessage && from + page.length < tables.length; ) {
      const table = tables[from + page.length]!
      bytes += Buffer.byteLength(JSON.stringify(table))
      if (page.length > 0 && bytes > PAGE_BYTES) break
      page.push(table)
    }
    const { goOn } = await client.tellSourceTables({ area, connection, digest, from, of: tables.length, isCut, tables: page }, signal)
    if (!goOn) return
    from += page.length
  } while (from < tables.length)
}

/** As much of it as a message may hold: a table whose name is longer than that is left out, because a cut name names something else. */
export function tablesToTell({ tables, isCut, hasKeys }: {
  tables: ReadonlyArray<{ schema: string; name: string; kind: 'table' | 'view'; about: string | null; rows: number | null; columns: ReadonlyArray<{ name: string; type: string; named?: string; about: string | null }>; primaryKey: readonly string[]; references: ReadonlyArray<{ columns: readonly string[]; to: { schema: string; name: string }; toColumns: readonly string[] }> }>
  isCut: boolean
  hasKeys: boolean
}): SourceTables {
  const fits = (name: string): boolean => name !== '' && name.length <= L.nameChars && !name.includes('\0')
  const words = (text: string | null): string | null => (text === null || text.trim() === '' ? null : upTo(text.replaceAll('\0', ''), L.aboutChars))
  // Studio counts the tables that came: one that a database names twice would look like a page that got lost
  const named = [...new Map(tables.filter(({ schema, name }) => fits(schema) && fits(name)).map((table) => [JSON.stringify([table.schema, table.name]), table])).values()]
  return {
    isCut: isCut || named.length > L.tables,
    tables: named.slice(0, L.tables).map(({ schema, name, kind, about, rows, columns, primaryKey, references }) => ({
      schema, name, kind, about: words(about), rows: rows === null || !Number.isSafeInteger(Math.round(rows)) || rows < 0 ? null : Math.round(rows),
      columns: columns.filter((column) => fits(column.name)).slice(0, L.columns).map((column) => ({ name: column.name, type: upTo(column.type.replaceAll('\0', ''), L.nameChars), ...(column.named !== undefined && { named: upTo(column.named, L.nameChars) }), about: words(column.about) })),
      primaryKey: hasKeys && primaryKey.length <= L.key && primaryKey.every(fits) ? [...primaryKey] : null,
      references: hasKeys
        ? references.filter((one) => one.columns.length > 0 && one.columns.length <= L.key && one.toColumns.length <= L.key && [...one.columns, ...one.toColumns, one.to.schema, one.to.name].every(fits)).slice(0, L.references)
          .map(({ columns: from, to, toColumns }) => ({ columns: [...from], to: { schema: to.schema, name: to.name }, toColumns: [...toColumns] }))
        : null,
    })),
  }
}
const upTo = (text: string, most: number): string => (text.length <= most ? text : `${startOf(text, most - 1)}…`)
