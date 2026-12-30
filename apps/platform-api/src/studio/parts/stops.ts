/**
 * What a new part of Studio works with now (RDY-1), so that whoever turns it off knows it before. Only what the database of Studio can count: what
 * else stops, the page says in words (`off` of `STUDIO_GROUPS`).
 *
 * `stops` rests while the part is off. `holds` does not: a rule that somebody made with the part binds everybody also while the organisation has it
 * off itself (`FlagService.holds`), or one person could turn the part off, do what the rule forbids, and turn it on again.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_SCOPES, type StudioGapsGroup, type StudioPartStops } from '@nexgile/platform-client'
import { textList } from '../lists.ts'

type Stop = StudioPartStops['stops'][number]['what']
type Hold = StudioPartStops['holds'][number]['what']
type Count = (tx: OrgTx) => Promise<Array<{ n: number }>>

const WORKS: Partial<Record<StudioGapsGroup, { stops?: Partial<Record<Stop, Count>>; holds?: Partial<Record<Hold, Count>> }>> = {
  org: {
    holds: {
      locks: (tx) => tx.named('studio.parts.locks')<{ n: number }>`select count(*)::int as n from studio_project_locks where org_id = ${tx.orgId} and ended_at is null and (until is null or until > now())`,
      unit_rules: (tx) => tx.named('studio.parts.unit_rules')<{ n: number }>`select count(distinct coalesce(unit_id, org_id))::int as n from org_unit_rules where org_id = ${tx.orgId}`,
      shut_projects: (tx) => tx.named('studio.parts.shut_projects')<{ n: number }>`select count(*)::int as n from studio_projects where org_id = ${tx.orgId} and branch_of is null and access = 'people' and deleted_at is null`,
    },
  },
  opn: {
    stops: {
      tokens: (tx) => tx.named('studio.parts.tokens')<{ n: number }>`
        select count(*)::int as n from api_tokens where org_id = ${tx.orgId} and revoked_at is null and expires_at > now() and scopes && ${textList(tx, STUDIO_SCOPES)}`,
    },
  },
  qua: {
    stops: { waiting_tests: (tx) => tx.named('studio.parts.waiting_tests')<{ n: number }>`select count(*)::int as n from studio_case_tests where org_id = ${tx.orgId} and state = 'open'` },
    holds: {
      severities: (tx) => tx.named('studio.parts.severities')<{ n: number }>`
        select (select count(*) from studio_judge_severities where org_id = ${tx.orgId})::int + (
          select count(*) from studio_judges j join studio_judge_versions v on v.org_id = j.org_id and v.judge_id = j.id and v.version = j.version where j.org_id = ${tx.orgId} and strpos(v.file, E'\\nseverity:') > 0)::int as n`,
    },
  },
  flw: {
    stops: {
      waiting_tables: (tx) => tx.named('studio.parts.waiting_tables')<{ n: number }>`select count(*)::int as n from studio_decision_table_versions where org_id = ${tx.orgId} and state = 'waits'`,
      mail_designs: (tx) => tx.named('studio.parts.mail_designs')<{ n: number }>`select count(*)::int as n from studio_mail_designs where org_id = ${tx.orgId}`,
    },
  },
  hst: {
    // one for real work goes on, and only its page is away
    holds: { hosted_runtime: (tx) => tx.named('studio.parts.hosted')<{ n: number }>`select count(*)::int as n from studio_hosted where org_id = ${tx.orgId} and state not in ('ending', 'ended')` },
    stops: { trial: (tx) => tx.named('studio.parts.trial')<{ n: number }>`select count(*)::int as n from studio_trials where org_id = ${tx.orgId} and state not in ('ending', 'ended')` },
  },
  lib: {
    stops: { waiting_skills: (tx) => tx.named('studio.parts.waiting_skills')<{ n: number }>`select count(*)::int as n from studio_text_versions where org_id = ${tx.orgId} and state = 'waits'` },
    holds: {
      skill_approval: (tx) => tx.named('studio.parts.skills')<{ n: number }>`select count(*)::int as n from studio_texts where org_id = ${tx.orgId}`,
      owners_needed: (tx) => tx.named('studio.parts.owners_needed')<{ n: number }>`select count(*)::int as n from studio_release_settings where org_id = ${tx.orgId} and owners_needed`,
    },
  },
  saf: {
    stops: { waiting_rules: (tx) => tx.named('studio.parts.waiting_rules')<{ n: number }>`select count(*)::int as n from studio_content_rules where org_id = ${tx.orgId} and state in ('asked', 'approved')` },
    holds: { content_rules: (tx) => tx.named('studio.parts.content_rules')<{ n: number }>`select count(*)::int as n from studio_content_rules where org_id = ${tx.orgId} and state = 'signed'` },
  },
  dat: {
    holds: {
      known_answers: (tx) => tx.named('studio.parts.known_answers')<{ n: number }>`
        select count(*)::int as n from studio_map_entries where org_id = ${tx.orgId} and kind = 'number' and in_package and state <> 'removed' and content -> 'known' is not null`,
    },
  },
}

const counted = async <What extends string>(tx: OrgTx, of: Partial<Record<What, Count>> = {}): Promise<Array<{ what: What; count: number }>> => {
  const found: Array<{ what: What; count: number }> = []
  for (const [what, count] of Object.entries(of) as Array<[What, Count]>) {
    const n = (await count(tx))[0]?.n ?? 0
    if (n > 0) found.push({ what, count: n })
  }
  return found
}

/** All of the organisation's, also what the person who asks does not see: it stops for everybody. */
export const stopsOf = (tx: OrgTx, part: StudioGapsGroup): Promise<StudioPartStops> =>
  forNobody(tx, async () => ({ stops: await counted(tx, WORKS[part]?.stops), holds: await counted(tx, WORKS[part]?.holds) }))
