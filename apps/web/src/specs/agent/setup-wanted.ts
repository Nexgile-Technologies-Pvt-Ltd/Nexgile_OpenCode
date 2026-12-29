/**
 * Somebody pressed a button that asks the agent (Draft with agent, Review with agent …) while the page says already that the agent has no
 * AI connection. Nothing would change on the screen, as the words wait in a box that is not there: so the card that says it answers.
 */
import { useEffect, useRef } from 'react'
import { openAgentDrawer } from './chat/drawer-state'

const cards = new Set<() => boolean>()

/** Whether a card that the person sees has answered. */
export function wantSetup(): boolean {
  for (const answer of cards) if (answer()) return true
  return false
}

/** Opens the drawer for a question that stands in its box, or has the card answer that stands there in place of the box. */
export function openForQuestion(options: Parameters<typeof openAgentDrawer>[0] = {}): void {
  if (!wantSetup()) openAgentDrawer(options)
}

/** `answer` is asked while the card is on the page; false when the person does not see it. */
export function useSetupWanted(answer: () => boolean): void {
  const newest = useRef(answer)
  newest.current = answer
  useEffect(() => {
    const ask = () => newest.current()
    cards.add(ask)
    return () => { cards.delete(ask) }
  }, [])
}
