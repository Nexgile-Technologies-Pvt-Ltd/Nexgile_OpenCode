/** What a test says about the values that workflows keep between runs (#2084): what stands there at the start, and what has to at the end. */
import { startOf } from '@nexgile/agent-spec/cut'
import { type AgentPackage, durationMs, type KeptValue, type PackageTest } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'
import { isSameKept } from '../kept-values/change.ts'
import type { AskedKept, GivenKept, KeptAtTheEnd, NamedKept } from '../kept-values/index.ts'
import type { Failure } from './types.ts'

type InTest = { workflow?: string | undefined; name: string; key?: string | undefined }

/** The checks of the package have said already when a name or a key does not fit. */
function named(pkg: AgentPackage, test: PackageTest, { workflow = test.workflow, name, key }: InTest): { place: NamedKept; is: KeptValue } | null {
  const is = workflow === undefined ? undefined : pkg.workflows[workflow]?.kept?.[name]
  return is ? { place: { package: pkg.manifest.name, workflow: workflow!, name, key: is.key === undefined ? null : (key ?? '') }, is } : null
}

/** As runs before the test would have left it. */
export const givenKept = (pkg: AgentPackage, test: PackageTest): GivenKept[] =>
  (test.kept ?? []).flatMap((one) => {
    const found = named(pkg, test, one)
    if (!found) return []
    const { place, is } = found
    const has = (one.has ?? []) as Json[]
    return [{ ...place, value: is.entries ? null : ((one.is as Json | undefined) ?? has), entries: is.entries ? has : [], keepMs: durationMs(is.keep)! }]
  })

/** What the end is asked for, in the order of the test. */
export const askedKept = (pkg: AgentPackage, test: PackageTest): AskedKept[] =>
  (test.expect.kept ?? []).flatMap((one) => {
    const found = named(pkg, test, one)
    return found ? [{ ...found.place, is: found.is, entries: [...(one.has ?? []), ...(one.has_not ?? [])] as Json[] }] : []
  })

const nameOf = (test: PackageTest, { workflow, name, key }: InTest): string => `"${name}"${workflow === undefined || workflow === test.workflow ? '' : ` of "${workflow}"`}${key === undefined ? '' : ` for "${key}"`}`

/** Each value that the test names, and that the runs have changed no other one. */
export function checkKept(test: PackageTest, { asked, others }: KeptAtTheEnd): Failure[] {
  const failures: Failure[] = []
  const add = (message: string, forbidden = false) => failures.push({ check: 'kept', forbidden, step: null, message })
  for (const [index, one] of (test.expect.kept ?? []).entries()) {
    const found = asked[index]
    if (!found) continue
    const what = nameOf(test, one)
    const { is, has = [], has_not: hasNot = [] } = one
    if (is !== undefined && !isSameKept(found.value, is as Json)) add(`${what} ${found.value === null ? 'keeps nothing' : `keeps ${short(found.value)}`} at the end, and the test expects ${is === null ? 'that it keeps nothing' : short(is as Json)}`)
    for (const [at, entry] of has.entries()) if (!found.has[at]) add(`${short(entry as Json)} is not in ${what} at the end, and the test expects it there`)
    for (const [at, entry] of hasNot.entries()) if (found.has[has.length + at]) add(`${short(entry as Json)} is in ${what} at the end, and the test expects that it is not`)
  }
  for (const one of new Set(others.map((other) => nameOf(test, other)))) add(`${one} was changed, and the test does not name it`, true)
  return failures
}

const MOST_SHOWN = 200
const short = (value: Json): string => {
  const text = JSON.stringify(value)
  return text.length <= MOST_SHOWN ? text : `${startOf(text, MOST_SHOWN)}…`
}
