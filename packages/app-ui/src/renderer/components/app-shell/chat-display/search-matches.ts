/**
 * Where the words searched for in the session list stand in the open chat: which match is the current one, and the
 * places on the page it and the others are drawn at.
 */

/** One place in the chat's text. */
export interface SearchMatch {
  turnId: string
  turnIndex: number
  /** Which of the turn's own matches it is, from 0. */
  matchIndexInTurn: number
}

/** No match was gone to yet. */
export const NO_MATCH = -1

/** The match a step leads to, without going round: the first step down goes to the first match, the first step up to the last. */
export function matchAfterStep(current: number, count: number, step: 1 | -1): number {
  if (count === 0) return NO_MATCH
  if (current === NO_MATCH) return step === 1 ? 0 : count - 1
  return Math.min(count - 1, Math.max(0, current + step))
}

/**
 * The current match's place and the others'. A turn's text can hold more matches than its page shows (a word in a link's
 * address), so a match without a place of its own is drawn at the turn's last one.
 */
export function splitPlaces<T>(placesByTurn: ReadonlyMap<string, readonly T[]>, current: SearchMatch | undefined): { active: T | undefined; passive: T[] } {
  const ofTurn = current ? placesByTurn.get(current.turnId) : undefined
  const active = current ? ofTurn?.[current.matchIndexInTurn] ?? ofTurn?.at(-1) : undefined
  return { active, passive: [...placesByTurn.values()].flat().filter(place => place !== active) }
}

/** Every place a turn shows the words at, at most `max`; one can run over several elements (code coloured piece by piece). */
export function findPlaces(turn: Element, query: string, max: number): Range[] {
  // An answer's own text, without the steps above it
  const root = turn.querySelector('[data-search-root="response"]') ?? turn
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node => {
      const parent = node.parentElement
      if (!parent || parent.closest('script, style, [data-search-exclude="true"]')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  const pieces: { node: Text; start: number; end: number }[] = []
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const content = node.textContent ?? ''
    pieces.push({ node: node as Text, start: text.length, end: text.length + content.length })
    text += content
  }
  const searched = text.toLowerCase()
  const words = query.toLowerCase()
  const places: Range[] = []
  for (let at = searched.indexOf(words); at !== -1 && places.length < max; at = searched.indexOf(words, at + words.length)) {
    const end = at + words.length
    const first = pieces.find(piece => piece.end > at)
    const last = pieces.find(piece => piece.end >= end)
    if (!first || !last) break
    const range = new Range()
    range.setStart(first.node, at - first.start)
    range.setEnd(last.node, end - last.start)
    places.push(range)
  }
  return places
}
