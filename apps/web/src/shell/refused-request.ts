/**
 * Which request was refused until the person signs in again, and who hears when the same one goes well (#2087): then the action is done after all, and the notice
 * that it is still to do goes away (`reauth-back.ts`). It imports nothing, since `platform.ts` calls it with every answer and most of the shell imports that one.
 */
/** `last`: `POST /api/v1/…`. */
export const refusedRequest: { last: string | null } = { last: null }
const listeners = new Set<() => void>()
const requestOf = (method: string | undefined, url: string): string => `${(method ?? 'GET').toUpperCase()} ${url.split('?', 1)[0]}`

/** `platform.ts` calls it for a 401 `reauth_required`. */
export function noteRefused(method: string | undefined, url: string): void {
  refusedRequest.last = requestOf(method, url)
}

/** `platform.ts` calls it for each answer that is no failure. */
export function noteDone(method: string | undefined, url: string): void {
  if (refusedRequest.last !== requestOf(method, url)) return
  refusedRequest.last = null
  for (const listener of [...listeners]) listener()
}

/** A request that changes something and has no answer yet: when it was sent (`performance.now()`). */
export interface Asked { at: number }
export const underWay = new Set<Asked>()
/** `platform.ts` calls it before every request. */
export function noteAsked(method: string | undefined): Asked | null {
  if ((method ?? 'GET').toUpperCase() === 'GET') return null
  const asked = { at: performance.now() }
  underWay.add(asked)
  return asked
}
/** Who hears of every answer to a request that changes something (`closed-typing.ts`, which is not loaded with the first page). */
export const answerListeners = new Set<(status: number, asked: Asked | null) => void>()
/** `platform.ts` calls it with every answer. */
export function noteAnswer(method: string | undefined, status: number, asked: Asked | null = null): void {
  if (asked) underWay.delete(asked)
  if ((method ?? 'GET').toUpperCase() !== 'GET') for (const listener of answerListeners) listener(status, asked)
}

/** Calls `listener` when what was refused is done after all. Returns the way out. */
export function onDoneAfterReauth(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
