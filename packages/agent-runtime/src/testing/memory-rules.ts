/** Which rules may decide, without a database: as the release has them, on the day of the clock in the time zone of the made-up area. */
import { whyNotApproved, whyNotInUse } from '@nexgile/agent-spec/schema'
import { partId } from '@nexgile/agent-spec/tables'
import type { RulesInUse, RuleStanding, VariantStanding } from '../agent-step/index.ts'
import type { Clock, RunScope } from '../contracts/index.ts'
import { dayOf } from '../ledger/window.ts'

export class MemoryRules implements RulesInUse {
  /** The rules whose source has changed since the release, by their id, and the variants as `refund-by-country.austria`. */
  readonly changed = new Set<string>()

  constructor(
    private readonly clock: Pick<Clock, 'now'>,
    private readonly timeZone = 'Europe/Berlin',
  ) {}

  async whyNot(_scope: RunScope, rule: RuleStanding): Promise<string | null> {
    return whyNotInUse(this.changed.has(rule.id) ? { ...rule, state: 'outdated' } : rule, dayOf(this.clock.now(), this.timeZone))
  }

  async whyNotVariant(_scope: RunScope, rule: string, variant: VariantStanding): Promise<string | null> {
    return whyNotApproved(this.changed.has(partId(rule, variant.id)) ? 'outdated' : variant.state)
  }
}
