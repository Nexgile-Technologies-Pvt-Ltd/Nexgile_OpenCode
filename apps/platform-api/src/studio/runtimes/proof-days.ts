/**
 * What a Runtime tells for the rules of a standard (GRD-1, docs/agents/rules-for-laws.md): how the settings of an area stand now, and of each day how many
 * events its record holds and the least and the most that each setting was. Only the kinds and the numbers that this program knows are kept.
 */
import { isAreaFactId, isRequestKind, PROOF_IDS, REQUEST_LAWS } from '@nexgile/agent-spec/content-rules'
import { RULES_VERSION, STUDIO_LINK_LIMITS, type StudioLinkFact, type StudioLinkProofDay } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'

const isKnownFact = (fact: string): boolean => fact === RULES_VERSION || isAreaFactId(fact)
const isKnownProof = (kind: string): boolean => PROOF_IDS.some((one) => one === kind)
const only = <T>(all: Readonly<Record<string, T>>, isKnown: (key: string) => boolean): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([key]) => isKnown(key)))

/** A kind that this program does not know is counted with those that are not told one by one, so that a report says that something is missing. */
export function knownRequests(told: StudioLinkProofDay['requests']): StudioLinkProofDay['requests'] {
  if (!told) return null
  const known = [...new Map(told.list.filter(({ what }) => isRequestKind(what)).map((one) => [one.number, one])).values()]
  return { list: known.map((one) => ({ ...one, laws: REQUEST_LAWS.filter((law) => one.laws.includes(law)) })), left: told.left + told.list.filter(({ what }) => !isRequestKind(what)).length }
}

/** Each number once, and none that was changed later than now, whatever the clock there says. */
export const knownFacts = (facts: readonly StudioLinkFact[], at: Date): StudioLinkFact[] =>
  [...new Map(facts.filter(({ fact }) => isKnownFact(fact)).map((one) => [one.fact, one])).values()].map(({ fact, value, changed }) => ({
    fact, value, changed: changed && { ...changed, at: new Date(Math.min(Date.parse(changed.at), at.getTime())).toISOString() },
  }))

/**
 * A day takes the place of what was told of it before. Every day has room for as many areas as a Runtime can have: of the new ones the first have the
 * room, and the answer is how many had none.
 */
export async function storeProofDays(tx: OrgTx, runtimeId: string, days: readonly StudioLinkProofDay[], at: Date): Promise<number> {
  // one statement cannot write a line twice: the last one that was sent holds
  const lines = [...new Map(days.map((line) => [`${line.day} ${line.area}`, line])).values()]
  const [row] = await tx.named('studio.runtimes.proofs_kept_back')<{ isKeptBack: boolean }>`
    select coalesce('proofs' = any(keeps_back), false) as "isKeptBack" from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId} for no key update`
  // the word that keeps it back may come before the days that were on their way
  if (lines.length === 0 || !row || row.isKeptBack) return 0
  const written = await tx.named('studio.runtimes.proof_days')`
    with told as (
      select * from jsonb_to_recordset(${JSON.stringify(lines.map(({ day, area, counts, facts, requests, whole }, nth) => ({ nth, day, area, counts: counts && only(counts, isKnownProof), facts: facts && only(facts, isKnownFact), requests: knownRequests(requests), whole })))}::text::jsonb)
        as n(nth int, day date, area text, counts jsonb, facts jsonb, requests jsonb, whole boolean)
    ), had as (
      select day, area from studio_proof_days where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and day in (select day from told)
    ), full_by as (
      select day, count(*) as lines from had group by day
    ), placed as (
      select t.*, h.day is not null as again, coalesce(f.lines, 0) + row_number() over (partition by t.day, h.day is not null order by t.nth) as place
      from told t left join had h using (day, area) left join full_by f on f.day = t.day
    )
    insert into studio_proof_days (org_id, runtime_id, area, day, counts, facts, requests, is_whole, told_at)
    select ${tx.orgId}, ${runtimeId}, n.area, n.day, n.counts, n.facts, n.requests, n.whole, ${at} from placed n where n.again or n.place <= ${STUDIO_LINK_LIMITS.areas}
    on conflict (org_id, runtime_id, area, day) do update set counts = excluded.counts, facts = excluded.facts, requests = excluded.requests, is_whole = excluded.is_whole, told_at = excluded.told_at
    returning 1`
  return lines.length - written.length
}
