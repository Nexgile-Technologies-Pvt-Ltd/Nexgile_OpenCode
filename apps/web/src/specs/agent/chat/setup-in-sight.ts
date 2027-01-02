/** What stands above the card has its answers by then. */
const LONGEST_MS = 3_000

/**
 * What the agent needs first stands in its drawer in the place of the question box. In a low window that is at the edge of the drawer, and the chats above it,
 * which arrive a moment later, push it below. It is brought into sight until all of that is there, or the person does something. Returns what ends it.
 */
export function keepSetupInSight(): () => void {
  const over = new AbortController()
  const show = (): void => document.querySelector('[data-agent-drawer] [data-agent-setup]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  // the drawer may still open
  const watcher = new MutationObserver(show)
  const end = (): void => over.abort()
  const timer = setTimeout(end, LONGEST_MS)
  over.signal.addEventListener('abort', () => { watcher.disconnect(); clearTimeout(timer) }, { once: true })
  for (const sign of ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const) document.addEventListener(sign, end, { capture: true, passive: true, signal: over.signal })
  watcher.observe(document.body, { childList: true, subtree: true })
  show()
  return end
}
