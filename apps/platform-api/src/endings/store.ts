/** What has a last day and ends by itself (docs/cloud/what-ends.md): which things those are, found across organisations by their ids, and read in their own. */
import type { Db, OrgTx } from '@nexgile/db'
import { ENDING_KINDS, type EndingKind } from '../notifications/catalogue.ts'

export { ENDING_KINDS, type EndingKind }

export interface DueEnding {
  orgId: string
  kind: EndingKind
  id: string
}

export interface Ending {
  name: string
  /** The last whole day on which it works (`YYYY-MM-DD`). */
  lastDay: string
  /** Since when that day stands there: who entered it knows of every notice that would have been due by then. Null: nobody wrote it down. */
  setAt: Date | null
  /** Who looks after it: whoever entered it, the person whose it is. */
  person: string | null
  /** The workspace whose own secret it is. */
  workspaceId: string | null
  /** Of an access that writes to a tracker: a project of Specs that sends with it, where the next one is entered. */
  sends: { projectKey: string; trackerId: string } | null
}

/** How long before its last day something is looked at, and how long afterwards (a service that stood still tells it later). */
export const LOOK_AHEAD_DAYS = 30
export const LOOK_BACK_DAYS = 3

/**
 * Which things end within the month or ended in the last days, in every organisation. A moment counts by the day before its night, in whatever time zone it
 * is midnight, as `lastDayOf` has it; so a day more on both sides is asked for here, and `readEnding` says it exactly.
 */
export async function dueEndings(db: Db, today: string): Promise<DueEnding[]> {
  return db.system('endings.due', async (tx) => {
    const from = tx.fragment`(${today}::date - ${LOOK_BACK_DAYS + 1}::int)`
    const to = tx.fragment`(${today}::date + ${LOOK_AHEAD_DAYS + 1}::int)`
    return tx.named('endings.due')<DueEnding>`
      select org_id::text as "orgId", 'sign_in' as kind, id::text as id from org_identity_providers
        where state in ('tested', 'active') and oidc_client_secret_ends_on between ${from} and ${to}
      union all select org_id::text, 'secret', id::text from secrets where expires_at between ${from} and ${to}
      union all select org_id::text, 'own_secret', id::text from personal_secrets where ends_at between ${from} and ${to}
      union all select org_id::text, 'publishing', id::text from publish_targets where credential_expires_at between ${from} and ${to}
      union all select org_id::text, 'tracker', connection_id::text from tracker_writers where expires_at between ${from} and ${to}
      union all select org_id::text, 'outside_agent', id::text from studio_registry_outside where contract_until between ${from} and ${to}
      order by 1, 2, 3`
  }, { name: 'endings.due' })
}

/**
 * The last whole day before a moment. People and certificates name an end as a moment, mostly midnight of their own time zone: half a day earlier it is in
 * every time zone still the day that they meant.
 */
const lastDayOf = (tx: OrgTx, moment: ReturnType<OrgTx['fragment']>) => tx.fragment`to_char((${moment} at time zone 'utc') - interval '12 hours', 'YYYY-MM-DD')`

/** One of them as it stands now, or null: it is gone, or has no last day any more. */
export async function readEnding(tx: OrgTx, kind: EndingKind, id: string): Promise<Ending | null> {
  const [row] = await {
    // One that waits for its first use is the answer to the notice, unless the identity provider did not know it
    sign_in: () => tx.named('endings.sign_in')<Ending>`
      select display_name as name, to_char(oidc_client_secret_ends_on, 'YYYY-MM-DD') as "lastDay", null::timestamptz as "setAt", null::text as person, null::text as "workspaceId", null as sends
      from org_identity_providers where org_id = ${tx.orgId} and id = ${id} and state in ('tested', 'active') and oidc_client_secret_ends_on is not null
        and (oidc_next_secret_enc is null or oidc_next_secret_refused_at is not null)`,
    secret: () => tx.named('endings.secret')<Ending>`
      select s.name, ${lastDayOf(tx, tx.fragment`s.expires_at`)} as "lastDay", s.updated_at as "setAt", coalesce(w.owner_user_id, s.created_by)::text as person, s.workspace_id::text as "workspaceId", null as sends
      from secrets s left join workspaces w on w.org_id = s.org_id and w.id = s.workspace_id
      where s.org_id = ${tx.orgId} and s.id = ${id} and s.expires_at is not null and (s.workspace_id is null or w.deleted_at is null)`,
    own_secret: () => tx.named('endings.own_secret')<Ending>`
      select name, ${lastDayOf(tx, tx.fragment`ends_at`)} as "lastDay", updated_at as "setAt", user_id::text as person, null::text as "workspaceId", null as sends
      from personal_secrets where org_id = ${tx.orgId} and id = ${id} and ends_at is not null`,
    publishing: () => tx.named('endings.publishing')<Ending>`
      select name, ${lastDayOf(tx, tx.fragment`credential_expires_at`)} as "lastDay", null::timestamptz as "setAt", created_by::text as person, null::text as "workspaceId", null as sends
      from publish_targets where org_id = ${tx.orgId} and id = ${id} and credential_expires_at is not null`,
    // Only one that is used: some project sends with it
    tracker: () => tx.named('endings.tracker')<Ending>`
      select c.name, ${lastDayOf(tx, tx.fragment`w.expires_at`)} as "lastDay", w.set_at as "setAt", w.set_by::text as person, null::text as "workspaceId", sends.it as sends
      from tracker_writers w join knowledge_connections c on c.org_id = w.org_id and c.id = w.connection_id
        cross join lateral (
          select jsonb_build_object('projectKey', p.key, 'trackerId', t.id) as it
          from tracker_projects t join tracker_sync y on y.org_id = t.org_id and y.tracker_id = t.id join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
          where t.org_id = w.org_id and t.connection_id = w.connection_id and t.state <> 'removing' and y.sending <> 'off' and p.archived_at is null
          order by t.created_at, t.id limit 1) sends
      where w.org_id = ${tx.orgId} and w.connection_id = ${id} and w.expires_at is not null`,
    outside_agent: () => tx.named('endings.outside_agent')<Ending>`
      select name, to_char(contract_until, 'YYYY-MM-DD') as "lastDay", changed_at as "setAt", coalesce(owner_id, created_by)::text as person, null::text as "workspaceId", null as sends
      from studio_registry_outside where org_id = ${tx.orgId} and id = ${id} and contract_until is not null`,
  }[kind]()
  return row ?? null
}
