/** The other packages that a run has to do with: those that it uses, in the releases that were chosen when it began, and the one that has started it (FLW-5). */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { otherCalls } from '@nexgile/agent-spec/others'
import type { OthersOfRun as Known } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Runtime } from '../runtime.ts'
import { namesOfOthers, type PackageNames } from './package-names.ts'
import { packageOf } from './packages.ts'

export const OthersOfRun = z.object({
  /** `version` null: there was none that fits when the run began, and `problem` says why. */
  uses: z.array(z.object({ package: z.string(), range: z.string(), version: z.string().nullable(), problem: z.string().nullable() })),
  /** The package whose run has started this one, for a step or for one of its agents. */
  calledBy: z.object({ package: z.string(), version: z.string(), agent: z.string().nullable() }).nullable(),
})

/** Nothing for a run of a package that works alone. `pack`: that of the run. */
export async function othersOfRun(runtime: Runtime, area: string, pack: AgentPackage | null, { uses, calledBy }: Known): Promise<{ others?: z.input<typeof OthersOfRun>; names: Pick<PackageNames, 'others'> }> {
  // the first run has chosen for all below it, and each of them uses its own part of that
  const called = pack && new Set(otherCalls(pack).map(({ package: name, release }) => `${name} ${release}`))
  const own = uses.filter(({ package: name, range }) => called === null || called.has(`${name} ${range}`))
  if (own.length === 0 && calledBy === null) return { names: {} }
  const digests = new Map([...own.flatMap(({ package: name, release }) => (release ? [[name, release.digest] as const] : [])), ...(calledBy ? [[calledBy.package, calledBy.release.digest] as const] : [])])
  return {
    others: {
      uses: own.map(({ package: name, range, release, problem }) => ({ package: name, range, version: release?.version ?? null, problem })),
      calledBy: calledBy && { package: calledBy.package, version: calledBy.release.version, agent: calledBy.agent },
    },
    names: namesOfOthers(await Promise.all([...digests].map(async ([name, digest]) => [name, await packageOf(runtime, area, digest)] as const))),
  }
}
