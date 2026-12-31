/** What a report names by a digest: the test set, and what the tools say. */
import { sha256 } from '../release/index.ts'
import { rolesOfSteps } from '../scores/index.ts'
import type { AgentPackage, PackageJudge, PackageTest, ScriptLanguage } from '../schema/index.ts'

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
/** One text for one value, in whatever order its fields were written. */
export const steady = (value: unknown): string =>
  JSON.stringify(value, (_, inner: unknown) => (typeof inner === 'object' && inner !== null && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => byText(a, b))) : inner))
const digestOf = (text: string): Promise<string> => sha256(new TextEncoder().encode(text))

/**
 * A case of a test set. `locked`: it is not in the package, and a report has only its number. The people who improve the agent do not see such a case
 * (EVL-4), or it is a real run that is a row of a test set (EVA-6), which they do see.
 */
export interface SetCase {
  test: PackageTest
  locked: boolean
}
export const casesOf = (pkg: Pick<AgentPackage, 'tests'>, locked: readonly PackageTest[] = []): SetCase[] => [...Object.values(pkg.tests).map((test) => ({ test, locked: false })), ...locked.map((test) => ({ test, locked: true }))]

/** The number of each case that is not in the package. It follows from the ids alone, so it is the same in both versions and in the next report. */
export const numbersOutside = (ids: Iterable<string>): Map<string, string> => new Map([...ids].sort().map((id, index) => [id, `#${index + 1}`]))

/**
 * Stands for every word of every case, for which of them are locked, and for what the judges of the package ask. The order of the cases
 * does not matter. Without judges it is the same as before there were any.
 */
export async function testSetDigest(cases: readonly SetCase[], { judges = {}, ...programs }: Partial<Pick<AgentPackage, 'judges' | ScriptLanguage>> = {}): Promise<string> {
  const lines = await Promise.all(cases.map(async ({ test, locked }) => `${await digestOf(steady(test))} ${locked ? 'locked' : 'open'} ${test.id}\n`))
  // of a judge that is a program (EVA-5), the program is what it asks
  const programOf = ({ code }: PackageJudge): string | undefined => code && programs[code.language]?.[code.script]
  const asked = await Promise.all(Object.values(judges).map(async (judge) => `${await digestOf(steady({ ...judge, program: programOf(judge) }))} judge ${judge.id}\n`))
  return digestOf([...lines, ...asked].sort(byText).join(''))
}

/** What a model is told about each tool that an agent has, and what a call of it does. */
export async function toolDigests(pkg: Pick<AgentPackage, 'agents' | 'reads' | 'actions' | 'rules'>): Promise<Record<string, string>> {
  const refs = [...new Set(Object.values(pkg.agents).flatMap(({ tools }) => tools))].sort(byText)
  const entries = { read: pkg.reads, action: pkg.actions, rule: pkg.rules } as const
  return Object.fromEntries(
    await Promise.all(
      refs.map(async (ref) => {
        const [kind, id] = ref.split(':') as [keyof typeof entries, string]
        return [ref, await digestOf(steady(entries[kind][id] ?? null))] as const
      }),
    ),
  )
}

/** The roles whose models do the work of this package, those that a step asks by itself too. A model that only judges tests is none of them. */
export const rolesAtWork = (pkg: Pick<AgentPackage, 'agents' | 'workflows' | 'judges'>): string[] => [...new Set([...Object.values(pkg.agents).flatMap(({ model, sources }) => (sources?.model === undefined ? [model] : [model, sources.model])), ...rolesOfSteps(pkg)])].sort(byText)
