/** The fields of one thing, as its page shows them (ONE-5): which system leads for each, and in how many records the systems differ. They are read again while somebody counts. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MAP_LEADS_ROUTES, MapDifferKind, MapFieldDifferences, MapThingFields, PlatformClient } from '@nexgile/platform-client'

export type LeadsClient = Pick<PlatformClient<typeof MAP_LEADS_ROUTES>, 'call'>

const SOON_MS = 2_000
/** A source can be slow, or wait for its turn: after the first looks there is time between two of them. */
const LATER_MS = 20_000
const SOON = 10
/** In how long the fields are worth a look again, after so many looks that found somebody counting. Null: nobody counts. */
export const readAgainIn = (fields: Pick<MapThingFields, 'isCounting'> | null, looks: number): number | null => (!fields?.isCounting ? null : looks < SOON ? SOON_MS : LATER_MS)

/** The fields that were asked for before their card is there, each for one card. */
const ahead = new Map<string, { at: number; answer: Promise<MapThingFields> }>()
const AHEAD_MS = 10_000
const aheadOf = (orgId: string, entryId: string): string => `${orgId} ${entryId}`
/** A page that reads an entry by its address knows that it is a thing: its fields come with it, and not after it. */
export function readAhead(client: LeadsClient, orgId: string, entryId: string, now = Date.now()): void {
  const before = ahead.get(aheadOf(orgId, entryId))
  // the address asked for it already, before the page was there
  if (before && now - before.at < AHEAD_MS) return
  const answer = client.call('companyMap.leads.get', { params: { orgId, entryId } })
  // whoever takes it says what went wrong
  answer.catch(() => {})
  ahead.clear()
  ahead.set(aheadOf(orgId, entryId), { at: now, answer })
}
/** What was asked ahead and not taken yet is from before a change. */
export const forgetFields = (): void => ahead.clear()
/** Null: nobody has asked for them, or it is a while ago. */
export function takeAhead(orgId: string, entryId: string, now = Date.now()): Promise<MapThingFields> | null {
  const found = ahead.get(aheadOf(orgId, entryId))
  ahead.clear()
  return found && now - found.at < AHEAD_MS ? found.answer : null
}

export interface LeadingState {
  fields: MapThingFields | null
  error: unknown
  isReading: boolean
  /** "Count again" was pressed, and the answer is on its way. */
  isAsking: boolean
  /** What the service said to the last press. */
  refused: unknown
  read(): Promise<void>
  count(): Promise<void>
  /** The records of a field, read from the systems now. The same as long as the page is open. */
  differences(field: string, kinds: MapDifferKind[], most: number, signal: AbortSignal): Promise<MapFieldDifferences>
}

/** `revision`: the entry says something else now, so what stands here is read again. */
export function useLeading(client: LeadsClient, orgId: string, entryId: string, revision: number): LeadingState {
  const [fields, setFields] = useState<MapThingFields | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [isReading, setIsReading] = useState(false)
  const [isAsking, setIsAsking] = useState(false)
  const [refused, setRefused] = useState<unknown>(null)
  const looks = useRef(0)
  /** An answer never replaces one that was asked for after it. */
  const order = useRef(0)
  const isHere = useRef(true)
  useEffect(() => { isHere.current = true; return () => { isHere.current = false } }, [])

  const ask = useCallback(async (answer: Promise<MapThingFields>, onError: (error: unknown) => void) => {
    const mine = ++order.current
    try {
      const next = await answer
      if (!isHere.current || mine !== order.current) return
      looks.current = next.isCounting ? looks.current + 1 : 0
      setFields(next)
      setError(null)
    } catch (caught) {
      if (isHere.current && mine === order.current) onError(caught)
    }
  }, [])
  const params = useMemo(() => ({ orgId, entryId }), [orgId, entryId])
  const look = useCallback(async (answer: Promise<MapThingFields>) => {
    setIsReading(true)
    await ask(answer, setError)
    if (isHere.current) setIsReading(false)
  }, [ask])
  const read = useCallback(() => look(client.call('companyMap.leads.get', { params })), [client, params, look])
  useEffect(() => { const answer = takeAhead(orgId, entryId); void (answer ? look(answer) : read()) }, [orgId, entryId, look, read, revision])

  useEffect(() => {
    const again = readAgainIn(fields, looks.current)
    if (again === null) return
    const lookAgain = () => { if (document.visibilityState === 'visible') void read() }
    const timer = setTimeout(lookAgain, again)
    document.addEventListener('visibilitychange', lookAgain)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', lookAgain) }
    // a lost connection does not end it: `error` changes, and the next look comes
  }, [fields, error, read])

  const count = useCallback(async () => {
    setIsAsking(true)
    setRefused(null)
    looks.current = 0
    await ask(client.call('companyMap.leads.count', { params, body: {} }), setRefused)
    if (isHere.current) setIsAsking(false)
  }, [client, params, ask])
  const differences = useCallback<LeadingState['differences']>((field, kinds, most, signal) => client.call('companyMap.leads.list', { params: { ...params, field }, body: { kinds, most } }, { signal }), [client, params])
  return { fields, error, isReading, isAsking, refused, read, count, differences }
}
