import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { PolicyDecider } from '../contracts/index.ts'
import type { PackageSource } from '../gateway/index.ts'
import { Policies } from './policies.ts'

/** Packages whose policies stay read. */
const MOST_KEPT = 50

export function createPolicyDecider({ packages }: { packages: Pick<PackageSource, 'load'> }): PolicyDecider {
  // not by the digest of the release: in the tests of a package, areas with the same release add different policies
  const kept = new Map<AgentPackage, Policies>()

  const policiesOf = (pkg: AgentPackage): Policies => {
    const policies = kept.get(pkg) ?? new Policies(pkg)
    // the one that was asked last stays longest
    kept.delete(pkg)
    kept.set(pkg, policies)
    if (kept.size > MOST_KEPT) {
      const [oldest, old] = kept.entries().next().value!
      kept.delete(oldest)
      old.forget()
    }
    return policies
  }

  return {
    async decide(question) {
      // the area may have lost the release since the last call
      const pkg = await packages.load(question.areaId, question.releaseDigest)
      if (!pkg) throw new Error('The release cannot be opened, so nobody knows its policies.')
      return policiesOf(pkg).decide(question)
    },
  }
}
