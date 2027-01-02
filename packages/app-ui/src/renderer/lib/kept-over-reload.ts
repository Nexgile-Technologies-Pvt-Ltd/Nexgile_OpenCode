/** What waits in this tab for the page that comes, by chat: only for the same person, and only until that page has read it. */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface KeptOverReload<T> {
  read(): Record<string, T>
  /** False: it was too much for the tab, and what was there before stays. */
  write(all: Record<string, T>): boolean
  take(): Record<string, T>
}

export function keptOverReload<T>(key: string, member: () => string | undefined, storage: () => Store = () => window.sessionStorage): KeptOverReload<T> {
  const owner = () => member() ?? ''
  const read = (): Record<string, T> => {
    try {
      const kept = JSON.parse(storage().getItem(key) ?? 'null') as { member?: unknown; drafts?: unknown } | null
      return kept && kept.member === owner() && typeof kept.drafts === 'object' && kept.drafts !== null ? (kept.drafts as Record<string, T>) : {}
    } catch {
      return {}
    }
  }
  const write = (all: Record<string, T>): boolean => {
    try {
      if (Object.keys(all).length === 0) storage().removeItem(key)
      else storage().setItem(key, JSON.stringify({ member: owner(), drafts: all }))
      return true
    } catch {
      return false
    }
  }
  return {
    read,
    write,
    take() {
      const all = read()
      write({})
      return all
    },
  }
}
