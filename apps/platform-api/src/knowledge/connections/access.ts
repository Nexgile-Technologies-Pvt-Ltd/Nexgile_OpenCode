/**
 * SRC-9 (#912): what holds while a connection is let in no more: its credential ran out, or its app, its account or its
 * token is refused (`knowledge_connections.access_ended_at`).
 *
 * The files whose readers are those of the source stay readable for whom they were, for seven days: somebody has to make a
 * new credential, and the readers were right until the day before. The answers say "Not checked since <day>". Then the files
 * close, because nobody can say any more who may open them there, and a good check opens them again. Files whose permissions
 * were not read in the day before the end are not among them: those were closed for another reason.
 *
 * A source that does not answer, and a site or a space that let us in and does not now, are no end of the access: for them
 * the 24 hours of readers/daily.ts hold.
 *
 * Kill switch `specs.knowledge_connection_care`: off, such files close after 24 hours too, as every other does.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { isChatKind, isMeetingKind, type KnowledgeConnectionKind, type KnowledgeConnectionProblem } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { API_SOURCE } from '../source-kind.ts'
import { isCloud, type ConnectionCredential } from './kinds.ts'

/** How long the files stay readable once the access ended. */
export const READABLE_AFTER_END_DAYS = 7
/** As old as the readers of a file may be when the access ends (`CLOSED_AFTER_HOURS` of readers/store.ts). */
const CHECKED_BEFORE_END_HOURS = 24

/** With these the document system lets the connection in no more, whatever it asks for. */
export const ENDED: readonly KnowledgeConnectionProblem[] = ['credential_expired', 'credential_refused', 'relay_credential_refused', 'app_unknown', 'certificate_unknown', 'tenant_unknown', 'api_disabled', 'client_credentials_off', 'policy_blocked']
/** With these it does, and something else is wrong. With every other nobody can say. */
const LET_IN: readonly KnowledgeConnectionProblem[] = ['rights_missing', 'places_closed']

let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the kill switch (`createDeps`): the answers, the daily reading and the job ask the same one. */
export function useCareSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}
export const careOn = (orgId: string): boolean => switchedOn(orgId)

/** `access_ended_at` after this was found at `at`: a credential with an end date ended then, and any other when it was first refused. */
export const endedAfter = (tx: OrgTx, problem: KnowledgeConnectionProblem | null, at: SqlFragment | Date): SqlFragment => tx.fragment`case
  when ${problem}::text is null or ${problem}::text = any(${textArray(LET_IN)}::text[]) then null
  when ${problem}::text = any(${textArray(ENDED)}::text[]) then coalesce(access_ended_at, least(credential_expires_at, ${at}::timestamptz))
  else access_ended_at end`

/** Since when the connection `c` is let in no more; null: it is, or nobody can say. An end date that passed counts before anything called. */
export const endedAt = (tx: OrgTx): SqlFragment => tx.fragment`coalesce(c.access_ended_at, case when c.credential_expires_at <= now() then c.credential_expires_at end)`

/** Whether the source `s` has files that are read by whom the document system names: those close some days after the access ended. */
export const isReadAsThere = (tx: OrgTx): SqlFragment => tx.fragment`s.kind <> ${API_SOURCE} and s.state <> 'preview' and coalesce(s.readers_rule, 'source') = 'source'`

/** Whether the file `f` of the source `s` keeps its readers although nobody can check them: its connection's access ended in the last days. */
export const keepsReaders = (tx: OrgTx): SqlFragment =>
  careOn(tx.orgId)
    ? tx.fragment`exists (select 1 from knowledge_connections c where c.org_id = ${tx.orgId} and c.id = s.connection_id
        and ${endedAt(tx)} > now() - make_interval(days => ${READABLE_AFTER_END_DAYS})
        and f.access_checked_at >= ${endedAt(tx)} - make_interval(hours => ${CHECKED_BEFORE_END_HOURS}))`
    : tx.fragment`false`

/** The accounts that Atlassian makes for programs have an address of this domain. */
const SERVICE_ACCOUNT = /@serviceaccount\.atlassian\.com$/i

/**
 * Whether the credential belongs to a person's own account and not to one for programs; null: only a member's address says
 * so (`isAddressOfMember`). The apps of Microsoft (also in Azure DevOps and Teams), of Linear and of Slack, and the service accounts of Google belong to nobody, a
 * token of Figma always to a person, a relay has none that we know of, and Atlassian's Cloud takes a token without an address of a service account only.
 */
export function isOwnAccount(kind: KnowledgeConnectionKind, credential: ConnectionCredential): boolean | null {
  if (kind === 'sharepoint' || kind === 'google_drive' || kind === 'relay' || isChatKind(kind) || isMeetingKind(kind)) return false
  if (kind === 'figma') return true
  if ('open' in credential) return false
  // an app of the customer's
  if ((kind === 'azure_devops' || kind === 'linear') && !('token' in credential)) return false
  if (!isCloud(kind)) return null
  return 'email' in credential && credential.email !== undefined && !SERVICE_ACCOUNT.test(credential.email)
}

/** Whether a member of the organisation has this address: then the account there is that person's. */
export async function isAddressOfMember(tx: OrgTx, address: string): Promise<boolean> {
  const [row] = await tx.named('knowledge.connections.account_of')`
    select 1 from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and u.deleted_at is null and lower(u.primary_email) = lower(${address})`
  return row !== undefined
}

/** Those of these files that are read by readers nobody can check now, with the moment the access ended. */
export async function notCheckedSince(tx: OrgTx, fileIds: readonly string[]): Promise<ReadonlyMap<string, Date>> {
  if (fileIds.length === 0 || !careOn(tx.orgId)) return new Map()
  const rows = await tx.named('knowledge.connections.not_checked_since')<{ id: string; since: Date }>`
    select f.id, ${endedAt(tx)} as since from knowledge_files f
      left join knowledge_files m on m.org_id = f.org_id and m.id = f.attached_to and f.source_id is null
      join knowledge_sources s on s.org_id = f.org_id and s.id = case when f.source_id is null then m.source_id else f.source_id end
      join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[]) and f.access_state = 'mirrored' and ${endedAt(tx)} is not null`
  return new Map(rows.map((r) => [r.id, r.since]))
}
