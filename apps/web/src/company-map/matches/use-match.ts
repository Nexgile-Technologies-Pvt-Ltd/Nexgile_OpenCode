/**
 * One match, as its page shows it (ONE-3): what came out, read again while one is on its way, and the three things that somebody can press. With them the calls of whoever looks at doubtful
 * pairs (ONE-4): the numbers change with each answer.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MAP_MATCH_ROUTES, MapMatch, MapMatchAnswered, MapMatchAnswers, MapMatchPairs, PlatformClient } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import type { LookCalls } from './looking'

export type MatchClient = Pick<PlatformClient<typeof MAP_MATCH_ROUTES>, 'call'>

const MOVING_MS = 1_500
/** One that waits for a source, or for its turn in the night. */
const LATER_MS = 30_000

/** In how long it is worth a look again. Null: nothing is on its way. */
export function readAgainIn(match: MapMatch | null, now: number): number | null {
  const run = match?.runs[0]
  if (run?.state !== 'waiting') return null
  return run.step === null && run.nextAt !== null && Date.parse(run.nextAt) > now + MOVING_MS ? LATER_MS : MOVING_MS
}

export interface MatchState {
  match: MapMatch | null
  error: unknown
  isReading: boolean
  /** What somebody pressed, until it is answered. */
  doing: 'run' | 'stop' | 'keep' | null
  /** What the service said to the last press. */
  refused: unknown
  read(): Promise<void>
  run(): Promise<void>
  stop(run: string): Promise<void>
  keep(keep: boolean): Promise<void>
  pairs(result: 'same' | 'look', after: number, signal: AbortSignal): Promise<MapMatchPairs>
  /** The pairs are kept no more, and nothing of what people said. It fails with what the service said, for the question that stands before it. */
  forget(): Promise<void>
  /** The same as long as the page is open. */
  looks: LookCalls
  said(after: number, signal: AbortSignal): Promise<MapMatchAnswers>
  /** The numbers after an answer. */
  answered(now: MapMatchAnswered): void
}

/** The match after somebody has answered: what the service counted then, without reading everything again. */
export function withAnswer(match: MapMatch, { same, look, none, answers }: MapMatchAnswered): MapMatch {
  const { kept } = match
  return { ...match, answers, kept: kept && { ...kept, numbers: kept.numbers && { ...kept.numbers, same, look, none } } }
}

/** `revision`: the entry says something else now, so what stands here is read again. */
export function useMatch(client: MatchClient, orgId: string, entryId: string, revision: number): MatchState {
  const [match, setMatch] = useState<MapMatch | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [isReading, setIsReading] = useState(false)
  const [doing, setDoing] = useState<MatchState['doing']>(null)
  const [refused, setRefused] = useState<unknown>(null)
  /** An answer never replaces one that was asked for after it. */
  const order = useRef(0)
  const isHere = useRef(true)
  useEffect(() => { isHere.current = true; return () => { isHere.current = false } }, [])

  const params = useRef({ orgId, entryId })
  params.current = { orgId, entryId }
  const ask = useCallback(async (answer: Promise<MapMatch>, onError: (error: unknown) => void) => {
    const mine = ++order.current
    try {
      const next = await answer
      if (!isHere.current || mine !== order.current) return
      setMatch(next)
      setError(null)
    } catch (caught) {
      if (isHere.current && mine === order.current) onError(caught)
    }
  }, [])
  const read = useCallback(async () => {
    setIsReading(true)
    await ask(client.call('companyMap.match.get', { params: params.current }), setError)
    if (isHere.current) setIsReading(false)
  }, [client, ask])
  useEffect(() => void read(), [read, orgId, entryId, revision])

  useEffect(() => {
    const again = readAgainIn(match, serverNow())
    if (again === null) return
    const timer = setTimeout(() => { if (document.visibilityState === 'visible') void read() }, again)
    const onVisible = () => { if (document.visibilityState === 'visible') void read() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible) }
    // a lost connection does not end it: `error` changes, and the next look comes
  }, [match, error, read])

  const press = useCallback(async (what: NonNullable<MatchState['doing']>, send: () => Promise<MapMatch>) => {
    setDoing(what)
    setRefused(null)
    await ask(send(), setRefused)
    if (isHere.current) setDoing(null)
  }, [ask])
  const looks = useMemo((): LookCalls => ({
    look: (body) => client.call('companyMap.match.look', { params: { orgId, entryId }, body }),
    answer: (body) => client.call('companyMap.match.answer', { params: { orgId, entryId }, body }),
    back: (answerId) => client.call('companyMap.match.back', { params: { orgId, entryId, answerId }, body: {} }),
  }), [client, orgId, entryId])
  const shown = useRef(match)
  shown.current = match
  const answered = useCallback((now: MapMatchAnswered) => {
    const before = shown.current
    setMatch((was) => was && withAnswer(was, now))
    // the program has learned with this answer, so from where on two records are the same is another value now
    if (before && now.answers?.taughtAt !== before.answers?.taughtAt) void read()
  }, [read])
  return {
    match, error, isReading, doing, refused, read, looks, answered,
    run: () => press('run', () => client.call('companyMap.match.run', { params: { orgId, entryId }, body: {} })),
    stop: (run) => press('stop', () => client.call('companyMap.match.stop', { params: { orgId, entryId }, body: { run } })),
    keep: (keep) => press('keep', () => client.call('companyMap.match.keep', { params: { orgId, entryId }, body: { keep } })),
    forget: async () => {
      const now = await client.call('companyMap.match.keep', { params: { orgId, entryId }, body: { keep: false } })
      await ask(Promise.resolve(now), setRefused)
    },
    said: (after, signal) => client.call('companyMap.match.answers', { params: { orgId, entryId }, query: { after } }, { signal }),
    pairs: (result, after, signal) => client.call('companyMap.match.pairs', { params: { orgId, entryId }, query: { result, after } }, { signal }),
  }
}
