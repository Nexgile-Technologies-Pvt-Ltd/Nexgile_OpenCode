/** Which rules may decide, without a database: as the release has them, on the day of the clock in the time zone of the made-up area. */
import { whyNotInUse } from '@nexgile/agent-spec/schema'
import type { RulesInUse, RuleStanding } from '../agent-step/index.ts'
import type { Clock, RunScope } from '../contracts/index.ts'
import { dayOf } from '../ledger/window.ts'

export class MemoryRules implements RulesInUse {
  /** The rules whose source has changed since the release, by their id. */
  readonly changed = new Set<string>()

  constructor(
    private readonly clock: Pick<Clock, 'now'>,
    private readonly timeZone = 'Europe/Berlin',
  ) {}

  async whyNot(_scope: RunScope, rule: RuleStanding): Promise<string | null> {
    return whyNotInUse(this.changed.has(rule.id) ? { ...rule, state: 'outdated' } : rule, dayOf(this.clock.now(), this.timeZone))
  }
}
