/**
 * The rules for one text (SAF-1): those of the area, which have the rules of the organization in them already, joined with those of the package that
 * works on the case. Every check asks here, so nobody who checks a text has to think of the package, and nobody can forget it.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ContentOf } from '../contracts/index.ts'
import { releaseOfRun, releasesOfCase, type Store } from '../store/index.ts'
import { policyOfPackage, withPackage } from './of-package.ts'
import { type ContentPolicy, withoutChosen } from './policy.ts'

export interface StoredPoliciesOptions {
  store: Pick<Store, 'inArea'>
  /** The rules of the area. The same object for as long as nobody changes them. */
  ofArea(areaId: string): ContentPolicy
  /** Whether the area has the part that finds dates, links and the like (`organization_rules`). Without it: yes. */
  holdsChosen?(areaId: string): boolean
  /** Null: there is no such release, or it cannot be read any more. */
  load(areaId: string, digest: string): Promise<Pick<AgentPackage, 'manifest'> | null>
}

const MOST_RUNS = 20_000
const MOST_RELEASES = 1_000

/** Keeps what never changes, and forgets what nobody has asked for the longest time. */
class Kept<Value> {
  private readonly values = new Map<string, Value>()
  constructor(private readonly most: number) {}

  async get(key: string, make: () => Promise<Value | null>): Promise<Value | null> {
    const known = this.values.get(key)
    const value = known ?? (await make())
    if (value === null) return null
    this.values.delete(key)
    this.values.set(key, value)
    if (this.values.size > this.most) this.values.delete(this.values.keys().next().value!)
    return value
  }
}

const keyOf = (areaId: string, digest: string): string => `${areaId}/${digest}`
const asksOf = (pkg: Pick<AgentPackage, 'manifest'> | null): { asks: ContentPolicy | null } | null =>
  pkg && { asks: pkg.manifest.content_rules ? policyOfPackage(pkg.manifest.content_rules) : null }

export class StoredPolicies {
  private readonly releases = new Kept<string>(MOST_RUNS)
  /** `asks: null`: the package has no rules for texts, as most have none. */
  private readonly packages = new Kept<{ asks: ContentPolicy | null }>(MOST_RELEASES)
  private readonly joined = new WeakMap<ContentPolicy, WeakMap<ContentPolicy, ContentPolicy>>()

  constructor(private readonly options: StoredPoliciesOptions) {}

  /** Rejects while the database or the files of the release are away: nobody can say then what may go on. */
  async of(areaId: string, of: Partial<Pick<ContentOf, 'caseId' | 'release' | 'about'>>): Promise<ContentPolicy> {
    const digests = await this.releasesFor(areaId, of)
    const asked = await Promise.all(digests.map((digest) => this.askedBy(areaId, digest)))
    // read when all is known, so that a change of the area meanwhile counts
    const joined = asked.reduce<ContentPolicy>((policy, one) => (one === null ? policy : this.join(policy, one)), this.options.ofArea(areaId))
    return this.options.holdsChosen?.(areaId) === false ? withoutChosen(joined) : joined
  }

  private async releasesFor(areaId: string, { caseId, release, about }: Partial<Pick<ContentOf, 'caseId' | 'release' | 'about'>>): Promise<string[]> {
    if (release !== undefined) return [release]
    const { store } = this.options
    const run = about?.run
    const ofRun = run === undefined ? null : await this.releases.get(keyOf(areaId, run), () => store.inArea(areaId, (tx) => releaseOfRun(tx, run), 'content.release'))
    if (ofRun !== null) return [ofRun]
    return caseId === undefined ? [] : store.inArea(areaId, (tx) => releasesOfCase(tx, caseId), 'content.releases')
  }

  private async askedBy(areaId: string, digest: string): Promise<ContentPolicy | null> {
    return (await this.packages.get(keyOf(areaId, digest), async () => asksOf(await this.options.load(areaId, digest))))?.asks ?? null
  }

  /** A draft that somebody tries is installed with its run, and what it begins with is looked at before that. */
  async knows(areaId: string, digest: string, draft: Pick<AgentPackage, 'manifest'>): Promise<void> {
    await this.packages.get(keyOf(areaId, digest), async () => asksOf(draft))
  }

  private join(area: ContentPolicy, asks: ContentPolicy): ContentPolicy {
    const known = this.joined.get(area) ?? new WeakMap<ContentPolicy, ContentPolicy>()
    this.joined.set(area, known)
    const joined = known.get(asks) ?? withPackage(area, asks)
    known.set(asks, joined)
    return joined
  }
}
