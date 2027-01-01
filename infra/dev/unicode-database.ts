/**
 * A database that knows the letters of every language, and puts texts in the order of their characters: as a warehouse does, and not as the language of the
 * machine has it. Linux and macOS bring such a language (`C.UTF-8`). Windows has none, and there PostgreSQL brings its own from version 17 on.
 */
const BY_THE_MACHINE = "encoding 'UTF8' locale 'C.UTF-8' template template0"
const BY_THE_SERVER = "encoding 'UTF8' locale_provider builtin builtin_locale 'C.UTF-8' locale 'C' template template0"
/** The same order, and small and capital letters only from A to Z: PostgreSQL 16 on Windows has nothing better. */
const PLAIN = "encoding 'UTF8' locale_provider libc locale 'C' template template0"

/** What a server says to a language that it does not know (22023 and 42809), and an older one to an option that it does not know (42601). */
const isUnknownLanguage = (error: unknown): boolean => error instanceof Error && /locale/i.test(error.message)

/** `name` has to be a name of ours: it cannot be a parameter of such a statement. `ask` sends one statement to the server. */
export async function createUnicodeDatabase(ask: (statement: string) => Promise<unknown>, name: string): Promise<void> {
  for (const letters of [BY_THE_MACHINE, BY_THE_SERVER]) {
    try {
      // nosemgrep: sql-built-from-strings
      await ask(`create database ${name} ${letters}`)
      return
    } catch (error) {
      if (!isUnknownLanguage(error)) throw error
    }
  }
  // nosemgrep: sql-built-from-strings
  await ask(`create database ${name} ${PLAIN}`)
}
