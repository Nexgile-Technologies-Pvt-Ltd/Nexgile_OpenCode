/**
 * Which addresses an organisation allows for skills (BLD-7): none, those of a list, or all. Without a word of an Owner or an Admin it is none, and then
 * nobody of it makes this service ask an address outside. A connected repository needs no line here: the connection is its own decision.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioAddressRule, StudioSkillAddresses, StudioSkillAddressesNew } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../../http/errors.ts'
import type { StudioEnv } from '../../projects/service.ts'
import { person } from '../../projects/store.ts'
import type { Writer } from '../../texts/service.ts'
import { allowedLine, isBelow } from './address.ts'

interface RuleRow {
  rule: StudioAddressRule
  allowed: string[]
  number: number
  reason: string
  changedBy: string | null
  changedByName: string | null
  changedAt: Date | null
}
const NONE: RuleRow = { rule: 'none', allowed: [], number: 0, reason: '', changedBy: null, changedByName: null, changedAt: null }

export async function ruleOf(tx: OrgTx): Promise<RuleRow> {
  const [row] = await tx.named('studio.skills.addresses')<RuleRow>`
    select a.rule, a.allowed, a.number, a.reason, a.changed_by as "changedBy", u.display_name as "changedByName", a.changed_at as "changedAt"
    from studio_skill_addresses a left join users u on u.id = a.changed_by where a.org_id = ${tx.orgId}`
  return row ?? NONE
}

const json = ({ rule, allowed, number, reason, changedBy, changedByName, changedAt }: RuleRow, mayChange: boolean): StudioSkillAddresses =>
  ({ rule, list: allowed, number, reason, changedBy: person(changedBy, changedByName), changedAt: changedAt?.toISOString() ?? null, mayChange })
export const addressesOf = async (tx: OrgTx, mayChange: boolean): Promise<StudioSkillAddresses> => json(await ruleOf(tx), mayChange)

/** Whether the page of a repository is allowed. */
export const isAllowed = ({ rule, allowed }: Pick<RuleRow, 'rule' | 'allowed'>, repository: string): boolean => rule === 'all' || (rule === 'list' && allowed.some((line) => isBelow(line, repository)))

export function requireAllowed(rule: Pick<RuleRow, 'rule' | 'allowed'>, repository: string): void {
  if (isAllowed(rule, repository)) return
  const none = rule.rule === 'none'
  throw new ApiError('conflict', none ? 'Your organisation does not allow skills from addresses. An Owner or an Admin can allow them.' : 'This address does not stand on the list of your organisation. An Owner or an Admin can put it there.', { details: { reason: none ? 'addresses_off' : 'address_not_allowed' } })
}

export async function setAddresses(env: Pick<StudioEnv, 'audit' | 'now'>, tx: OrgTx, by: Writer, { base, rule, list, reason }: z.output<typeof StudioSkillAddressesNew>): Promise<StudioSkillAddresses> {
  const lines = list.map(allowedLine)
  const wrong = lines.indexOf(null)
  if (wrong >= 0) throw new ApiError('validation_failed', 'A line is a server and what stands on it, such as github.com/acme, without a password and without a question mark.', { details: { reason: 'address_line', field: `list.${wrong}`, line: wrong } })
  const allowed = [...new Set(lines as string[])]
  // one after the other, also the first one of all
  await tx.named('studio.skills.addresses_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-skill-addresses:${tx.orgId}`}, 0))`
  const before = await ruleOf(tx)
  // sent again after an answer that got lost. The first word of all is kept too when it says "none", as is another reason for the same
  if (before.number > 0 && before.rule === rule && before.reason === reason && before.allowed.length === allowed.length && before.allowed.every((line, at) => line === allowed[at])) return json(before, true)
  if (before.number !== base) throw new ApiError('conflict', 'Somebody has just changed which addresses are allowed.', { details: { reason: 'newer_version', number: before.number } })
  await tx.named('studio.skills.allow')`
    insert into studio_skill_addresses (org_id, rule, allowed, number, reason, changed_by, changed_at)
    values (${tx.orgId}, ${rule}, (${{ list: allowed }}::jsonb)->'list', ${base + 1}, ${reason}, ${by.userId}, ${new Date(env.now())})
    on conflict (org_id) do update set rule = excluded.rule, allowed = excluded.allowed, number = excluded.number, reason = excluded.reason, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
  // whoever was shut out may be looked at again, and the other way round
  await tx.named('studio.skills.allow_look')`update studio_skill_sources set next_at = least(next_at, ${new Date(env.now())}) where org_id = ${tx.orgId} and repository_id is null`
  await env.audit.record({ orgId: tx.orgId, actor: by.audit, action: 'studio.skill.addresses', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...by.meta, details: { rule, before: before.rule, lines: allowed.length, reason } }, tx)
  return addressesOf(tx, true)
}
