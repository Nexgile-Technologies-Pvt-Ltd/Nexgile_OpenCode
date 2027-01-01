/**
 * The storage of the tab or of the browser, for words that a person typed. What it refuses, because its room is full or the company allows
 * none, the page itself keeps: who opens another tab beside the text, or another page, and comes back finds the words again. Only a reload
 * loses them, and nothing here can change that.
 */
export type WordStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const refused = { local: new Map<string, string>(), session: new Map<string, string>() }

export function steadyStorage(which: 'local' | 'session'): WordStorage {
  const held = refused[which]
  // reading `window.localStorage` throws by itself where it is not allowed
  const browsers = () => (which === 'local' ? window.localStorage : window.sessionStorage)
  return {
    getItem(key) {
      const here = held.get(key)
      // what is in the storage was there before it refused
      if (here !== undefined) return here
      try {
        return browsers().getItem(key)
      } catch {
        return null
      }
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
