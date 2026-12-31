/** DPH-5: the place at the top of the agent's panel for a card of the page beside it, which the page draws itself (`depth-check/CompleteCard.tsx`). */
let slot: HTMLElement | null = null
const listeners = new Set<() => void>()

export const pageSlot = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  snapshot: () => slot,
  /** The panel has it, or takes it away. */
  give(element: HTMLElement | null): void {
    if (slot === element) return
    slot = element
    for (const listener of [...listeners]) listener()
  },
}
