/**
 * What a Runtime tells of the databases of an area, for the list of sources of the company (CMP-3, docs/cloud/company-map-sources.md). An area tells it only when
 * its administrators have said so (`tellsSources`). How each is called in the area, which system it is, whether it answers, digests that say whether two are the
 * same one, and the names of its tables and columns. No address, no account, no row and no value of one has a place here.
 *
 * Two messages. `StudioLinkSources` has all databases of all areas that tell, each time as a whole: what is not in it is gone. Studio answers with those whose
 * tables it wants to know anew, and the Runtime sends these in pages of `StudioLinkSourceTables`. They count when the last page is there.
 */
import { z } from 'zod'

export const STUDIO_LINK_SOURCE_LIMITS = {
  /** Databases of one Runtime, in all its areas. */
  connections: 500,
  /** Names of a machine, of which each makes a digest. */
  marks: 20,
  /** Tables of one database, and of all of a Runtime together. */
  tables: 10_000,
  tablesOfRuntime: 50_000,
  /** Columns of one table, and columns of a key. */
  columns: 1_000,
  key: 64,
  references: 1_000,
  tablesOfMessage: 200,
  nameChars: 300,
  aboutChars: 2_000,
  bytes: 2 * 1024 * 1024,
  tablesBytes: 8 * 1024 * 1024,
} as const
const L = STUDIO_LINK_SOURCE_LIMITS

/** PostgreSQL keeps no text with this sign in it. */
const text = (most: number) => z.string().max(most).regex(/^[^\0]*$/u)
const Name = text(L.nameChars).min(1)
const AreaId = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)
/** As the settings of an area call it. */
const Connection = z.string().regex(/^[^\0]{1,200}$/u)
const Digest = z.string().min(1).max(100).regex(/^[\w-]+$/)
const Count = z.int().min(0)

/**
 * `checking`: nobody has asked it yet since the Runtime began. `failing`: it did not answer, or it does not take the account. `paused`: somebody of the area has
 * stopped it. Why it fails stays in the Runtime, where an administrator reads it.
 */
export const STUDIO_LINK_SOURCE_STATES = ['ready', 'failing', 'checking', 'paused'] as const
export type StudioLinkSourceState = (typeof STUDIO_LINK_SOURCE_STATES)[number]

export const StudioLinkSource = z.object({
  name: Connection,
  /** As the settings of a connection write it: `postgresql`. */
  system: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
  state: z.enum(STUDIO_LINK_SOURCE_STATES),
  /** So many questions each program of the Runtime asks it at the same time. Not there: it does not say it. */
  atOnce: z.int().min(1).max(1_000).optional(),
  /**
   * Digests of system, machine and database under the secret of the organisation: `exact` with the whole name of the machine, `short` with its first part alone.
   * `isOnlyHere`: this name means something in its own network and nowhere else.
   */
  marks: z.object({ exact: z.array(Digest).max(L.marks), short: z.array(Digest).max(L.marks), isOnlyHere: z.boolean() }),
})
export type StudioLinkSource = z.infer<typeof StudioLinkSource>

export const StudioLinkSources = z.object({
  /** Under which secret the marks were made, as Studio called it. Null: the Runtime has none yet, and its marks say nothing. */
  secret: Digest.nullable(),
  areas: z.array(z.object({ id: AreaId, sources: z.array(StudioLinkSource).max(L.connections) })).max(200),
}).refine(({ areas }) => areas.reduce((sum, { sources }) => sum + sources.length, 0) <= L.connections, { message: `A Runtime tells of at most ${L.connections} databases.`, path: ['areas'] })
export type StudioLinkSources = z.infer<typeof StudioLinkSources>

export const StudioLinkSourcesTold = z.object({
  /** The Runtime has another secret, or none: nothing of the message was kept, and it is told once more with marks under this one. It stays in the memory of the program. */
  secret: z.object({ id: Digest, key: z.base64url().length(43) }).optional(),
  /** Those whose tables Studio has not read for a while, or never. */
  wants: z.array(z.object({ area: AreaId, connection: Connection })).max(L.connections).optional(),
})
export type StudioLinkSourcesTold = z.infer<typeof StudioLinkSourcesTold>

const Columns = z.array(Name).min(1).max(L.key)
export const StudioLinkSourceTable = z.object({
  schema: Name,
  name: Name,
  kind: z.enum(['table', 'view']),
  about: text(L.aboutChars).nullable(),
  /** As the database believes. */
  rows: Count.nullable(),
  columns: z.array(z.object({ name: Name, type: text(L.nameChars), /** How the company calls a type of its own. */ named: text(L.nameChars).optional(), about: text(L.aboutChars).nullable() })).max(L.columns),
  /** Null: the database does not say its keys to this account. */
  primaryKey: z.array(Name).max(L.key).nullable(),
  references: z.array(z.object({ columns: Columns, to: z.object({ schema: Name, name: Name }), toColumns: z.array(Name).max(L.key) })).max(L.references).nullable(),
})
export type StudioLinkSourceTable = z.infer<typeof StudioLinkSourceTable>

/** A page of the tables of one database, in the order of `from`. The same page can come twice. */
export const StudioLinkSourceTables = z.object({
  area: AreaId,
  connection: Connection,
  /** Of all its tables: the pages with the same one belong together. */
  digest: Digest,
  from: Count,
  /** So many there are in all pages together. */
  of: Count.max(L.tables),
  /** The database has more of them than these. */
  isCut: z.boolean(),
  tables: z.array(StudioLinkSourceTable).max(L.tablesOfMessage),
})
export type StudioLinkSourceTables = z.infer<typeof StudioLinkSourceTables>
/** `goOn` false: Studio has them already, has no room for them, or does not want them any more. */
export const StudioLinkSourceTablesTold = z.object({ goOn: z.boolean() })
export type StudioLinkSourceTablesTold = z.infer<typeof StudioLinkSourceTablesTold>
