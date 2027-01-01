/** What a branch would change in another one, as the service works it out: read with the decisions of the person, and again when one of the two branches has something newer. */
import { useCallback, useMemo, useState } from 'react'
import type { StudioComparison, StudioFile, StudioPromotionDecision, StudioPromotionLook } from '@nexgile/platform-client'
import type { Answer } from '../changes/use-read'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useKeptFresh } from '../tests/use-kept'
import type { TextsOf } from './GoThrough'

/** Which comparison it is. `version`: of the branch that comes; its newest one when it is left out. `waiting`: one that waits, whose decisions count too. */
export interface Asked {
  into: string
  version?: number | undefined
  waiting?: string | undefined
  decisions: readonly StudioPromotionDecision[]
}
export type Params = Readonly<{ orgId: string; projectId: string }>
/** The body of a request. The same as long as nothing in it is another one. */
export function useBody({ into, version, waiting, decisions }: Asked) {
  return useMemo(() => ({ into, ...(version !== undefined && { version }), ...(waiting !== undefined && { waiting }), decisions: [...decisions] }), [into, version, waiting, decisions])
}
export type Body = ReturnType<typeof useBody>

/** Stays as it was while somebody goes through the places (`isGoing`), who sees nothing of the look there: they decide faster than the service works out a large package again after each one. */
export function useHeld(body: Body, isGoing: boolean): Body {
  const [held, setHeld] = useState(body)
  if (!isGoing && held !== body) setHeld(body)
  return isGoing ? held : body
}

/** `news`: another text when a branch has a newer version. */
export function useLook(client: StudioClient, params: Params, body: Body | null, news: string): Answer<StudioPromotionLook> {
  const read = useMemo(() => body && ((signal: AbortSignal) => client.call('studio.promotions.look', { params, body }, { signal })), [client, params, body, news]) // eslint-disable-line react-hooks/exhaustive-deps
  return useKeptFresh(read)
}
/** The same in words and for the picture. It is asked for beside the look, which says the first things sooner. */
export function useCompared(client: StudioClient, params: Params, body: Body | null, news: string): Answer<StudioComparison> {
  const read = useMemo(() => body && ((signal: AbortSignal) => client.call('studio.promotions.compare', { params, body }, { signal })), [client, params, body, news]) // eslint-disable-line react-hooks/exhaustive-deps
  return useRead(read)
}

/** So many files are asked for at once. */
const AT_ONCE = 50
export async function wordsOf(client: StudioClient, params: Params, body: Body, paths: readonly string[], signal: AbortSignal): Promise<{ before: StudioFile[]; after: StudioFile[] }> {
  const all = { before: [] as StudioFile[], after: [] as StudioFile[] }
  for (let at = 0; at < paths.length; at += AT_ONCE) {
    const { before, after } = await client.call('studio.promotions.files', { params, body: { ...body, paths: paths.slice(at, at + AT_ONCE) } }, { signal })
    all.before.push(...before)
    all.after.push(...after)
  }
  return all
}
/** The file of a place with the words of each of the two there: all other places of it are the same in both. */
export function useTextsOf(client: StudioClient, params: Params, { into, version, waiting }: Omit<Body, 'decisions'>): TextsOf {
  return useCallback(async (conflict, beside, signal) => {
    const { file, path, what, nth, seen } = conflict
    const sideWith = async (take: 'theirs' | 'mine') => {
      const decisions = [...beside, { file, path, what, ...(nth !== undefined && { nth }), seen, take }]
      return (await client.call('studio.promotions.files', { params, body: { into, ...(version !== undefined && { version }), ...(waiting !== undefined && { waiting }), decisions, paths: [file] } }, { signal })).after.find((one) => one.path === file)?.content
    }
    const [theirs, mine] = await Promise.all([sideWith('theirs'), sideWith('mine')])
    return { theirs, mine }
  }, [client, params, into, version, waiting])
}
