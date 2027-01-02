/**
 * The storage of the tab or of the browser, for words that a person typed. What it refuses, because its room is full or the company allows
 * none, the page itself keeps: who opens another tab beside the text, or another page, and comes back finds the words again. Only a reload
 * loses them, and nothing here can change that.
 */
export type WordStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const refused = { local: new Map<string, string>(), session: new Map<string, string>() }

/** What a page has got out of it since the app was loaded, and what is more than one plain word: only that can stop a page which expects it otherwise. */
const given = { local: new Set<string>(), session: new Set<string>() }
const isForm = (value: string | null): boolean => value !== null && /^[[{]/.test(value)
/** Whether there is something that `forgetGiven` would take away. */
export const hasGiven = (): boolean => given.local.size + given.session.size > 0
/** The way out of a page that stops each time on what was kept for it, such as by another version of the app (`CrashFallback.tsx`). */
export function forgetGiven(): void {
  for (const which of ['local', 'session'] as const) {
    for (const key of given[which]) steadyStorage(which).removeItem(key)
    given[which].clear()
  }
}

export function steadyStorage(which: 'local' | 'session'): WordStorage {
  const held = refused[which]
  // reading `window.localStorage` throws by itself where it is not allowed
  const browsers = () => (which === 'local' ? window.localStorage : window.sessionStorage)
  return {
    getItem(key) {
      let value = held.get(key) ?? null
      try {
        // what is in the storage was there before it refused
        value ??= browsers().getItem(key)
      } catch {
        // nothing is kept
      }
      if (isForm(value)) given[which].add(key)
      return value
    },
    setItem(key, value) {
      try {
        browsers().setItem(key, value)
        held.delete(key)
      } catch {
        held.set(key, value)
      }
    },
    removeItem(key) {
      held.delete(key)
      try {
        browsers().removeItem(key)
      } catch {
        // nothing is in there either
      }
    },
  }
}

/** Whether the browser has refused it, so that a reload loses it. */
export const isInPageOnly = (which: 'local' | 'session', key: string): boolean => refused[which].has(key)

/** Who signs out leaves nothing for the next person. */
export function forgetRefused(): void {
  refused.local.clear()
  refused.session.clear()
}
