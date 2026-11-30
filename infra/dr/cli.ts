/** Option parsing and error reporting shared by the restore commands (`restore-db.ts`, `verify-db.ts`, ...). */
import { DrError, scrubUrls } from './provider.ts'

/**
 * `--name value`, `--name=value` and `--flag` options, keyed by the option (`--name`). Values come back as strings, flags as
 * `true`; anything else is wrong usage (DrError exit 2).
 */
export function readOptions<V extends string, F extends string>(argv: string[], spec: { values: readonly V[]; flags?: readonly F[] }): Partial<Record<V, string>> & Partial<Record<F, true>> {
  const out: Record<string, string | true> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1
    const name = eq > 0 ? arg.slice(0, eq) : arg
    const inline = eq > 0 ? arg.slice(eq + 1) : undefined
    if ((spec.values as readonly string[]).includes(name)) {
      const value = inline ?? argv[++i]
      if (!value) throw new DrError(`${name} needs a value`, 2)
      out[name] = value
    } else if ((spec.flags as readonly string[] | undefined)?.includes(name) && inline === undefined) {
      out[name] = true
    } else {
      throw new DrError(`unknown option ${name.startsWith('-') ? name : '(a value without an option)'}`, 2)
    }
  }
  return out as Partial<Record<V, string>> & Partial<Record<F, true>>
}

/** Prints an error without URL credentials (and the usage on wrong usage); the exit code. */
export function reportError(err: unknown, print: (line: string) => void, usage: string): 1 | 2 {
  const e = err instanceof DrError ? err : new DrError(scrubUrls(err instanceof Error ? err.message : String(err)))
  print(`error: ${scrubUrls(e.message)}`)
  if (e.exitCode === 2) print(usage)
  return e.exitCode
}
