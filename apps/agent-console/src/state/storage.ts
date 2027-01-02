/** What the Console remembers in a browser: the language, the last area, those before it, the columns of the use and the language into which texts are translated. A browser may forbid it; then it lasts as long as the tab. */

export type Remembered = 'language' | 'area' | 'lastAreas' | 'readsIn' | 'useColumns'

export interface Memory {
  get(name: Remembered): string | null
  set(name: Remembered, value: string): void
}

const PREFIX = 'nexgile-console.'

/**
 * What tells the Runtime the language that somebody has chosen here: it shows a few pages itself, such as the one on which an account is
 * connected, and would take the language of the browser (`languageFor` in its `src/sign-in/pages.ts`). The Runtime keeps nothing of it.
 */
export const languageCookie = (base: string, language: string, isSecure: boolean): string =>
  `nexgile_console_language=${language}; Path=${base.replace(/(?<=.)\/$/, '')}; Max-Age=31536000; SameSite=Lax${isSecure ? '; Secure' : ''}`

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
