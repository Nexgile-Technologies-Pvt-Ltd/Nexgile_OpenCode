/** Which rules may decide now (`RulesInUse`): by the same facts and on the same day as the gateway, which asks this for whatever an action rests on. */
import { type AgentPackage, type EntryState, whyNotInUse } from '@nexgile/agent-spec/schema'
import type { RulesInUse, RuleStanding } from '../agent-step/index.ts'
import type { Clock, RunScope } from '../contracts/index.ts'
import { dayOf } from '../ledger/window.ts'
import type { GatewayFacts } from './parts.ts'

export interface RulesInUseParts {
  facts: Pick<GatewayFacts, 'run' | 'notUsable'>
  releases: { open(areaId: string, releaseDigest: string): Promise<Pick<AgentPackage, 'manifest'>> }
  clock: Clock
}

export class StoredRulesInUse implements RulesInUse {
  constructor(private readonly parts: RulesInUseParts) {}

  async whyNot({ areaId, runId, releaseDigest }: RunScope, rule: RuleStanding): Promise<string | null> {
    const { facts, releases, clock } = this.parts
    const run = await facts.run(areaId, runId)
    if (!run) throw new Error(`The run ${runId} is not known here.`)
    const day = dayOf(clock.now(), run.timeZone)
    const why = whyNotInUse(rule, day)
    if (why !== null) return why
    // the release says how the rule was on the day of the release. Its source may have changed since then
    const { manifest } = await releases.open(areaId, releaseDigest)
    const [now] = await facts.notUsable(areaId, manifest.name, [{ entry: `rule/${rule.id}`, digest: rule.approved?.digest ?? null }])
    return now ? whyNotInUse({ state: now.state as EntryState, valid: rule.valid }, day) : null
  }
}
