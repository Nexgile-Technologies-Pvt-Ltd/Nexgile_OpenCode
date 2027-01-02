/**
 * The sources of the company (CMP-3) as the pages of the map need them: an entry names a source by its key, and people read its name. Whoever may not ask
 * sources reads the key, and every page works without the list.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { COMPANY_SOURCE_ROUTES, CompanySource, CompanySourceTable, DataTableEntry, PlatformClient } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { isGone } from '../cloud/use-answer'
import { SourceNames } from '../studio/ontology/map-text'

export type SourcesClient = Pick<PlatformClient<typeof COMPANY_SOURCE_ROUTES>, 'call'>
export type KnownSource = Pick<CompanySource, 'key' | 'otherKeys' | 'name' | 'system' | 'state' | 'tables'> & {
  /** The ways on which it is asked. One whose connection somebody has deleted is gone. */
  ways?: ReadonlyArray<Pick<CompanySource['ways'][number], 'state'> & Partial<Pick<CompanySource['ways'][number], 'connectionId'>>>
}
export type TableName = Pick<CompanySourceTable, 'schema' | 'name'>

export interface SourceCalls {
  /** All that this person may ask. */
  list(signal: AbortSignal): Promise<KnownSource[]>
  /** The first ones that have these words in their name or in what is said about them. */
  tables(source: string, words: string, signal: AbortSignal): Promise<Pick<DataTableEntry, 'schema' | 'name' | 'about' | 'kind'>[]>
  table(source: string, name: TableName, signal: AbortSignal): Promise<CompanySourceTable>
}

const PAGE = 100
/** As many as an organisation can have. */
const MOST_PAGES = 10
const TABLES_SHOWN = 20

export function sourceCalls(client: SourcesClient, orgId: string): SourceCalls {
  return {
    async list(signal) {
      const all: KnownSource[] = []
      let cursor: string | undefined
      for (let page = 0; page < MOST_PAGES; page++) {
        const { items, nextCursor } = await client.call('companySources.list', { params: { orgId }, query: { limit: PAGE, ...(cursor && { cursor }) } }, { signal })
        all.push(...items)
        if (nextCursor === null) break
        cursor = nextCursor
      }
      return all
    },
    tables: async (source, words, signal) => (await client.call('companySources.tables', { params: { orgId, source }, query: { limit: TABLES_SHOWN, ...(words !== '' && { query: words }) } }, { signal })).items,
    // whoever chose it out of a list hands over the whole row
    table: async (source, { schema, name }, signal) => (await client.call('companySources.table', { params: { orgId, source }, query: { schema, name } }, { signal })).table,
  }
}

export interface Sources {
  /** Null while they are read, and for who may not ask any. */
  all: readonly KnownSource[] | null
  calls: SourceCalls | null
  /** They could not be read, and may be in a moment. */
  hasFailed: boolean
  /** Reads them once more: whoever changed the list says so. */
  again(): void
  /** The page of a connected database, for who looks after them. */
  databasePath?: ((connectionId: string) => string) | undefined
}
const Known = createContext<Sources>({ all: null, calls: null, hasFailed: false, again: () => {} })
export const useSources = (): Sources => useContext(Known)

/** `mayAsk`: whoever may ask no source sees none, and nobody has to look. */
export function MapSources({ client, orgId, mayAsk = true, databasePath, children }: { client: SourcesClient; orgId: string; mayAsk?: boolean; databasePath?: Sources['databasePath']; children: ReactNode }) {
  const calls = useMemo(() => sourceCalls(client, orgId), [client, orgId])
  const [read, setRead] = useState<{ of: SourceCalls; all: KnownSource[] | null; hasFailed?: boolean } | null>(null)
  const [round, setRound] = useState(0)
  const again = useCallback(() => setRound((last) => last + 1), [])
  useEffect(() => {
    if (!mayAsk) return
    const stop = new AbortController()
    calls.list(stop.signal).then(
      (all) => { if (!stop.signal.aborted) setRead({ of: calls, all }) },
      // what was read before is better than nothing
      (error: unknown) => { if (!stop.signal.aborted) setRead((before) => (before?.of === calls && before.all ? before : { of: calls, all: null, hasFailed: !isGone(error) })) },
    )
    return () => stop.abort()
  }, [calls, mayAsk, round])
  const now = read?.of === calls ? read : null
  return <Known.Provider value={useMemo(() => ({ all: now?.all ?? null, calls, hasFailed: now?.hasFailed ?? false, again, databasePath }), [now, calls, again, databasePath])}><NamesForParts>{children}</NamesForParts></Known.Provider>
}
/** The parts of Studio's map say the names too. */
function NamesForParts({ children }: { children: ReactNode }) {
  return <SourceNames.Provider value={useSourceName()}>{children}</SourceNames.Provider>
}

/** A source that was joined with another one is known by its old key too. */
export const sourceOf = (all: readonly KnownSource[] | null, key: string): KnownSource | null => all?.find((one) => one.key === key || one.otherKeys.includes(key)) ?? null

const Brought = createContext<readonly { key: string; name: string }[]>([])
/** Names that a page has brought along with what it shows: they count as long as the list is not there, or does not have them. */
export const BroughtNames = Brought.Provider

/** What people call the source that an entry names: `database crm` or the key alone. What no list knows, such as a document or a person, is called as the entry calls it. */
export function useSourceName(): (source: string) => string {
  const { all } = useSources()
  const brought = useContext(Brought)
  return useMemo(() => (source) => {
    const [, kind, ref] = /^(\S+) (.*)$/s.exec(source) ?? [null, 'database', source]
    return written((kind === 'database' ? sourceOf(all, ref!)?.name ?? brought.find(({ key }) => key === ref)?.name : null) ?? ref!)
  }, [all, brought])
}
