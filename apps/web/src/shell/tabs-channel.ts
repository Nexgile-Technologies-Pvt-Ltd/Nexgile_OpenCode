/** Words from one tab of the app to the others. Null: this browser has no such thing, or refuses it (Firefox, where a company allows no site data). */
export function tabsChannel(name: string): BroadcastChannel | null {
  try {
    return typeof window === 'undefined' || typeof BroadcastChannel !== 'function' ? null : new BroadcastChannel(name)
  } catch {
    return null
  }
}
