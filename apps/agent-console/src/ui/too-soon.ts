/**
 * A press so soon after something came is the second one of a double click, or of Enter, on what was there before, where the button stood in the same
 * place. Nobody has read this yet, so nothing happens. Whoever has written or chosen something since then has: their press counts at once. A person who
 * corrects one word after the other writes "7" and presses Enter in less time than that.
 */
const TOO_SOON_MS = 700

type Place = Pick<Window, 'addEventListener'>

/** Gives whether a press is too soon after that moment. `Infinity`: it has not come yet. Only `input` is heard: a field that is left tells of its `change` late. */
export function watchWriting(place: Place | undefined = typeof window === 'undefined' ? undefined : window, now: () => number = () => performance.now()): (cameAt: number) => boolean {
  let writtenAt = -Infinity
  place?.addEventListener('input', () => void (writtenAt = now()), { passive: true, capture: true })
  return (cameAt) => now() - cameAt < TOO_SOON_MS && writtenAt <= cameAt
}

export const isTooSoon = watchWriting()
