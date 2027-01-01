/**
 * The release for which somebody makes a knowledge base: the page of the base leads back to it. It is kept for this tab and not in the address, because the way
 * goes over the tabs of the base, the form of a source and the sign-in of another system (#2211).
 */
type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const keyOf = (area: string, base: string): string => `nexgile.base-for.${area}.${base}`
export const isRelease = (text: string | null): text is string => text !== null && /^[\w-]{1,100}$/.test(text)

/** A browser can forbid to keep anything. Then nothing leads back, and all the rest goes on. */
function within<T>(storage: () => Kept, work: (kept: Kept) => T): T | null {
  try {
    return work(storage())
  } catch {
    return null
  }
}
const ofTab = (): Kept => globalThis.sessionStorage

export const noteWanted = (area: string, base: string, release: string, storage = ofTab): void => void within(storage, (kept) => kept.setItem(keyOf(area, base), release))
export const wantedBy = (area: string, base: string, storage = ofTab): string | null => {
  const release = within(storage, (kept) => kept.getItem(keyOf(area, base)))
  return isRelease(release) ? release : null
}
/** Somebody has gone back. */
export const forgetWanted = (area: string, base: string, storage = ofTab): void => void within(storage, (kept) => kept.removeItem(keyOf(area, base)))
