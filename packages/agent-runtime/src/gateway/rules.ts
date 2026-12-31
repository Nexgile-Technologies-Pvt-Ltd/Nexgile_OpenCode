/** Which rules may decide now (`RulesInUse`): by the same facts and on the same day as the gateway, which asks this for whatever an action rests on. */
import { type AgentPackage, type EntryState, whyNotApproved, whyNotInUse } from '@nexgile/agent-spec/schema'
import { partId } from '@nexgile/agent-spec/tables'
import type { RulesInUse, RuleStanding, VariantStanding } from '../agent-step/index.ts'
import type { Clock, RunScope } from '../contracts/index.ts'
import { dayOf } from '../ledger/window.ts'
import { type ActivePackages, whyNotToday } from './later-days.ts'
import type { GatewayFacts } from './parts.ts'

export interface RulesInUseParts {
  facts: Pick<GatewayFacts, 'run' | 'notUsable'>
  releases: ActivePackages & { open(areaId: string, releaseDigest: string): Promise<AgentPackage> }
  clock: Clock
}

export class StoredRulesInUse implements RulesInUse {
  constructor(private readonly parts: RulesInUseParts) {}

  async whyNot({ areaId, runId, releaseDigest }: RunScope, rule: RuleStanding): Promise<string | null> {
    const { facts, releases, clock } = this.parts
    const run = await facts.run(areaId, runId)
    if (!run) throw new Error(`The run ${runId} is not known here.`)
    const day = dayOf(clock.now(), run.timeZone)
    if (rule.state !== 'approved') return whyNotInUse(rule, day)
    // the release says how the rule was on the day of the release. Since then its owner may have given it more time, and its source may have changed
    const own = await releases.open(areaId, releaseDigest)
    const entry = `rule/${rule.id}`
    const why = await whyNotToday(own, entry, rule.valid, day, () => releases.active(areaId, own.manifest.name))
    if (why !== null) return why
    const [now] = await facts.notUsable(areaId, own.manifest.name, [{ entry, digest: rule.approved?.digest ?? null }])
    return now ? whyNotInUse({ state: now.state as EntryState, valid: rule.valid }, day) : null
  }

  /** Its rule was asked just before. So the days of the rule are not looked at again, and only what somebody says about this variant is. */
  async whyNotVariant({ areaId, releaseDigest }: RunScope, rule: string, { id, state, approved }: VariantStanding): Promise<string | null> {
    if (state !== 'approved') return whyNotApproved(state)
    const own = await this.parts.releases.open(areaId, releaseDigest)
    const [now] = await this.parts.facts.notUsable(areaId, own.manifest.name, [{ entry: `rule/${partId(rule, id)}`, digest: approved?.digest ?? null }])
    return now ? whyNotApproved(now.state as EntryState) : null
  }
}
