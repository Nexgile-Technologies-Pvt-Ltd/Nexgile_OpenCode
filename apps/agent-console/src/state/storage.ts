/** What the Console remembers in a browser: the language and the last area. A browser may forbid it; then it lasts as long as the tab. */

export type Remembered = 'language' | 'area'

export interface Memory {
  get(name: Remembered): string | null
  set(name: Remembered, value: string): void
}

const PREFIX = 'nexgile-console.'

/** `storage` is a function, because a browser that forbids storage throws already when somebody looks at `localStorage`. */
export function createMemory(storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => globalThis.localStorage): Memory {
  const own = new Map<Remembered, string>()
  return {
    get(name) {
      try {
        return own.get(name) ?? storage().getItem(PREFIX + name)
      } catch {
        return own.get(name) ?? null
      }
    },
    set(name, value) {
      own.set(name, value)
      try {
        storage().setItem(PREFIX + name, value)
      } catch {
        // Forbidden, or full: the tab knows it
      }
    },
  }
}
