/**
 * What an area allows with people outside the company (FLW-9): at which domains they may be asked, and which kinds of values may stand in an
 * email. Nothing is allowed at the beginning. Each change has a reason, which stands in the record of the area.
 */
import { MAIL_KINDS, type MailKind } from '@nexgile/agent-spec/mails'
import type { Clock } from '../../contracts/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import { deleteOutsideDomain, getOutsideRules, listOutsideDomains, lockOutsideRules, putOutsideDomain, putOutsideRules, type AreaActor, type AreaTx, type OutsideDomain, type OutsideRules as Kinds, type Store } from '../../store/index.ts'
import { domainOf } from './address.ts'

export interface OutsideAllowed {
  domains: OutsideDomain[]
  /** Null: nobody has allowed a kind yet. */
  kinds: Kinds | null
}

/** `changed`: somebody else was faster, and nothing was written. `same`: it stood so already. */
export type RuleResult = 'done' | 'same' | 'changed' | 'no_domain'
type By = { reason: string; actor: AreaActor & { id: string } }

export class OutsideRules {
  constructor(private readonly deps: { store: Store; clock: Pick<Clock, 'now'> }) {}

  async look(areaId: string): Promise<OutsideAllowed> {
    return await this.deps.store.inArea(areaId, async (tx) => ({ domains: await listOutsideDomains(tx), kinds: await getOutsideRules(tx) }), 'outside.rules')
  }

  /** `seen`: when the line was written that the person has before them, or null when they saw none. */
  async allowDomain(areaId: string, { domain: given, packages, seen, reason, actor }: { domain: string; packages: readonly string[] | null; seen: Date | null } & By): Promise<RuleResult> {
    const domain = domainOf(given)
    if (domain === null) return 'no_domain'
    return await this.change(areaId, async (tx) => {
      const before = (await listOutsideDomains(tx)).find((one) => one.domain === domain)
      if (isOther(before?.addedAt, seen)) return 'changed'
      const sorted = packages === null ? null : [...new Set(packages)].sort()
      if (before && JSON.stringify(before.packages) === JSON.stringify(sorted)) return 'same'
      await putOutsideDomain(tx, { domain, packages: sorted, reason, by: actor.id, at: this.deps.clock.now() })
      await addAreaEvent(tx, this.deps.clock, { type: 'outside.domain_allowed', v: 1, actor, details: { domain, packages: sorted, before: before ? { packages: before.packages } : null, reason } })
      return 'done'
    })
  }

  /** Who is asked there now cannot answer any more: the next email, the next code and the next answer look at it. */
  async forbidDomain(areaId: string, { domain, reason, actor }: { domain: string; reason: string; actor: AreaActor }): Promise<RuleResult> {
    return await this.change(areaId, async (tx) => {
      if (!(await deleteOutsideDomain(tx, domain))) return 'same'
      await addAreaEvent(tx, this.deps.clock, { type: 'outside.domain_forbidden', v: 1, actor, details: { domain, reason } })
      return 'done'
    })
  }

  async allowKinds(areaId: string, { kinds, seen, reason, actor }: { kinds: readonly MailKind[]; seen: Date | null } & By): Promise<RuleResult> {
    return await this.change(areaId, async (tx) => {
      const before = await getOutsideRules(tx)
      if (isOther(before?.setAt, seen)) return 'changed'
      const sorted = MAIL_KINDS.filter((kind) => kinds.includes(kind))
      if (JSON.stringify(before?.kinds ?? []) === JSON.stringify(sorted)) return 'same'
      await putOutsideRules(tx, { kinds: sorted, reason, by: actor.id, at: this.deps.clock.now() })
      await addAreaEvent(tx, this.deps.clock, { type: 'outside.kinds_allowed', v: 1, actor, details: { kinds: sorted, before: before?.kinds ?? [], reason } })
      return 'done'
    })
  }

  private async change(areaId: string, work: (tx: AreaTx) => Promise<RuleResult>): Promise<RuleResult> {
    return await this.deps.store.inArea(areaId, async (tx) => {
      await lockOutsideRules(tx)
      return await work(tx)
    }, 'outside.rules')
  }
}

const isOther = (now: Date | undefined, seen: Date | null): boolean => (now?.getTime() ?? null) !== (seen?.getTime() ?? null)
