import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Clock, PolicyDecider } from '../contracts/index.ts'
import type { PackageSource } from '../gateway/index.ts'
import { KeptReleases, weightOf } from '../kept-releases/index.ts'
import { Policies } from './policies.ts'

/** Packages whose policies stay read. */
const MOST_KEPT = 50

export function createPolicyDecider({ packages, clock }: { packages: Pick<PackageSource, 'load'>; clock?: Pick<Clock, 'now'> }): PolicyDecider {
  // not by the digest of the release: in the tests of a package, areas with the same release add different policies
  const kept = new KeptReleases<Policies, AgentPackage>({ weigh: ({ bytes }) => bytes, most: MOST_KEPT, gone: (policies) => policies.forget(), ...(clock && { clock }) })
  // one that cannot be read says so each time
  const policiesOf = (pkg: AgentPackage): Promise<Policies> => kept.get(pkg) ?? kept.set(pkg, Promise.try(() => new Policies(pkg, weightOf(pkg))))

  return {
    async decide(question) {
      // the area may have lost the release since the last call
      const pkg = await packages.load(question.areaId, question.releaseDigest)
      if (!pkg) throw new Error('The release cannot be opened, so nobody knows its policies.')
      return (await policiesOf(pkg)).decide(question)
    },
  }
}
