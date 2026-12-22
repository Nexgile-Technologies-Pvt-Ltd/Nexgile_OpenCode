/**
 * Compares an answer of a fake with the documented one (`documented.ts`): each field of the example has to be there with
 * the same kind of value, and a field the example does not have has to be named in `also`. Texts and numbers may differ.
 */
import type { Documented } from './documented.ts'

const kindOf = (value: unknown) => (value === null ? 'null' : Array.isArray(value) ? 'list' : typeof value)

/** What is different, each as `path: what`; empty when the shapes are the same. */
export function shapeProblems(documented: Documented, answer: unknown): string[] {
  const problems = new Set<string>()
  const also = documented.also ?? {}
  // `value.file: page` covers everything below it
  const named = (path: string) => Object.keys(also).some((a) => path === a || path.startsWith(`${a}.`))

  function compare(example: unknown, value: unknown, path: string): void {
    const at = path || 'the answer'
    // an example with null says only that the field may be empty
    if (example === null || (value === null && named(path))) return
    if (kindOf(example) !== kindOf(value)) return void problems.add(`${at}: ${kindOf(value)} instead of ${kindOf(example)}`)
    if (Array.isArray(example)) {
      if (example.length > 0 && (value as unknown[]).length === 0) problems.add(`${at}: empty, so nothing was compared`)
      for (const entry of value as unknown[]) if (example.length > 0) compare(example[0], entry, path)
      return
    }
    if (typeof example !== 'object') return
    const wanted = example as Record<string, unknown>
    const got = value as Record<string, unknown>
    const below = (key: string) => (path ? `${path}.${key}` : key)
    for (const key of Object.keys(wanted)) {
      if (!(key in got)) problems.add(`${below(key)}: missing`)
      else compare(wanted[key], got[key], below(key))
    }
    for (const key of Object.keys(got)) if (!(key in wanted) && !named(below(key))) problems.add(`${below(key)}: not documented`)
  }

  compare(documented.example, answer, '')
  return [...problems]
}
