/**
 * The records of a document's pending suggestions (SPC-04), for who proposed each one: the marks in the document carry
 * an id only. Read with `GET …/documents/:documentId/suggestions` when the document shows an id it does not know, at
 * most once per `RECORDS_MIN_GAP_MS`. The marks can arrive before their record exists (a writer's keystroke before its
 * register answered; the server's change reaching the page before the record is committed), so an id still unknown
 * after a read is asked for again, 2, 4, 8, 16 and 32 s later (`RECORDS_RETRIES`), and again when the document
 * changes after that. So is a first reading that failed: until one has come, "nothing waits" would be a guess
 * (`isUnreadable`).
 *
 * One store per document for the page (`suggestionRecordsFor`), shared by the marks' descriptions and the Suggestions
 * panel (SPC-04 M3).
 */
import type { PlatformClient, Suggestion } from '@nexgile/platform-client'

export const RECORDS_MIN_GAP_MS = 2000
/** Reads after the first for ids still unknown, each waiting twice as long as the one before. */
export const RECORDS_RETRIES = 5

/** So many that wait no more are remembered. */
const GONE_KEPT = 1000

/** What was read again: one that is as it was stays the same object, so that whoever draws a long list draws only what changed. */
export const keptWhereSame = (items: readonly Suggestion[], before: (id: string) => Suggestion | undefined): Suggestion[] =>
  items.map((now) => {
    const known = before(now.id)
    return known && JSON.stringify(known) === JSON.stringify(now) ? known : now
  })

export interface SuggestionRecords {
  get(id: string): Suggestion | undefined
  /** Every record read, in the order the server listed them. */
  list(): readonly Suggestion[]
  /** Reads the records again if one of `ids` is unknown, once the last read is at least the gap old. */
  want(ids: Iterable<string>): void
  /** Reads them now, or waits for the reading that is on its way; `isNews`: something changed since that began, so they are read once more after it. */
  refresh(isNews?: boolean): Promise<void>
  subscribe(listener: () => void): () => void
  /** Increases with every read that changed something. */
  version(): number
  /** One that waited in an earlier read and not in the last one: its marks come back at once when its decision is undone, its record later. */
  was(id: string): Suggestion | undefined
  /** Whether they were read once: before, an empty list says nothing. */
  isRead(): boolean
  /** Nothing was read yet and trying again has failed too: neither "nothing waits" nor "it is being read" is true then. */
  isUnreadable(): boolean
  /** One that was asked for again and again, and that no read had. */
  gaveUp(id: string): boolean
}

/** The document shows a change that the list does not know yet: who has read nothing else may not say that nothing waits. */
export const isBehind = (ids: Iterable<string>, records: Pick<SuggestionRecords, 'get' | 'was' | 'gaveUp'>): boolean =>
  [...ids].some((id) => !records.get(id) && !records.was(id) && !records.gaveUp(id))

/** No records, and nothing asked for: for someone who may not read the list (SGN-2.2, a guest). */
export const NO_RECORDS: SuggestionRecords = { get: () => undefined, list: () => [], want: () => {}, refresh: async () => {}, subscribe: () => () => {}, version: () => 0, was: () => undefined, isRead: () => true, isUnreadable: () => false, gaveUp: () => true }

export interface SuggestionRecordsOptions {
  list: () => Promise<readonly Suggestion[]>
  now?: () => number
  minGapMs?: number
  setTimer?: (fn: () => void, ms: number) => unknown
}

export function createSuggestionRecords(options: SuggestionRecordsOptions): SuggestionRecords {
  const now = options.now ?? (() => Date.now())
  const gap = options.minGapMs ?? RECORDS_MIN_GAP_MS
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  let byId = new Map<string, Suggestion>()
  const gone = new Map<string, Suggestion>()
  let version = 0
  let lastRead = -Infinity
  let isRead = false
  // readings that failed before the first that came
  let failed = 0
  let reading: Promise<void> | null = null
  let isOld = false
  // when the queued read is due (a timer cannot be moved, so a sooner one is added and the later one does nothing)
  let queued: number | null = null
  // ids the document shows that no read has had yet, and the reads made for them since one was first asked for
  const unknown = new Set<string>()
  let retries = 0
  // those of them that all of their reads did not find
  const givenUp = new Set<string>()
  const listeners = new Set<() => void>()

  /**
   * Reads after `wait` from the last read, unless a read is running (it schedules on its end) or one is queued for then
   * or sooner: an id that no read ever finds waits for its next try up to 32 s, and a new id must not wait with it.
   */
  const schedule = (wait: number) => {
    if (reading || (isRead && unknown.size === 0)) return
    const due = lastRead + wait
    if (queued !== null && queued <= due) return
    const delay = due - now()
    if (delay <= 0) {
      queued = null
      void refresh()
      return
    }
    queued = due
    setTimer(() => {
      if (queued !== due) return
      queued = null
      void refresh()
    }, delay)
  }

  const refresh = (isNews = false): Promise<void> => {
    if (reading) {
      isOld ||= isNews
      return reading
    }
    isOld = false
    lastRead = now()
    reading = options
      .list()
      .then(
        (items) => {
          const next = new Map(keptWhereSame(items, (id) => byId.get(id)).map((s) => [s.id, s]))
          const same = next.size === byId.size && [...next].every(([id, s]) => byId.get(id)?.updatedAt === s.updatedAt)
          for (const [id, record] of byId) if (!next.has(id)) gone.set(id, record)
          for (const id of [...gone.keys()].slice(0, Math.max(0, gone.size - GONE_KEPT))) gone.delete(id)
          byId = next
          const isFirst = !isRead
          isRead = true
          if (!same) version++
          if (!same || isFirst) {
            for (const l of [...listeners]) l()
          }
        },
        () => {
          // the second one in a row: one that is lost by chance is made up for before anybody reads about it
          if (isRead || ++failed !== 2) return
          for (const l of [...listeners]) l()
        },
      )
      .finally(() => {
        reading = null
        if (isOld) return void refresh()
        for (const id of [...unknown]) if (byId.has(id)) unknown.delete(id)
        if (isRead && unknown.size === 0) retries = 0
        else if (retries < RECORDS_RETRIES) schedule(gap * 2 ** retries++)
        else if ([...unknown].some((id) => !givenUp.has(id))) {
          for (const id of unknown) givenUp.add(id)
          version++
          for (const l of [...listeners]) l()
        }
      })
    return reading
  }

  return {
    get: (id) => byId.get(id),
    list: () => [...byId.values()],
    want(ids) {
      let asked = false
      for (const id of ids) {
        if (byId.has(id)) continue
        asked = true
        if (unknown.has(id)) continue
        unknown.add(id)
        // a new id gets its own retries
        retries = 0
      }
      if (asked) schedule(gap)
    },
    refresh,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
    was: (id) => gone.get(id),
    isRead: () => isRead,
    isUnreadable: () => !isRead && failed > 1,
    gaveUp: (id) => givenUp.has(id),
  }
}

const stores = new Map<string, SuggestionRecords>()

/** The page's store of a document's pending suggestions. */
export function suggestionRecordsFor(client: Pick<PlatformClient, 'call'>, orgId: string, documentId: string): SuggestionRecords {
  const key = `${orgId}:${documentId}`
  let store = stores.get(key)
  if (!store) {
    store = createSuggestionRecords({
      list: async () => (await client.call('specs.suggestions.list', { params: { orgId, documentId }, query: { status: 'pending' } })).items,
    })
    stores.set(key, store)
  }
  return store
}
