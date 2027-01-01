/**
 * What a project's page **What happened** has to tell although the change is written to the audit log by its own module (#1865,
 * docs/specs/versions.md).
 *
 * Most changes of a project are recorded with `recordSpecsEvent` (specs/activity.ts), which writes the project's feed and the audit log in one
 * go. Some modules write to the audit log themselves: a knowledge file's new name, an automation, a feedback theme. A lead who asked "who deleted
 * the price list?" found nothing on the page that promises everything. So the sink writes these actions into the feed too, in the same
 * transaction, whoever records them and from wherever: a route, a job, an agent's tool.
 *
 * `TOLD_IN_PROJECT` names each with the key of its details that holds the project. An action that holds a project and is in neither of the two
 * lists fails `__tests__/project-feed.test.ts`: whoever adds one decides whether the project is told.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { PullRequestHost } from '@nexgile/platform-client'
import type { AuditAction } from './catalogue.ts'

/** The notification of a new row of a project's feed: `<project_id>:<id>` (SPC-02's event stream listens). */
export const PROJECT_FEED_CHANNEL = 'spec_activity'

export type FeedSource = 'person' | 'agent' | 'automation' | 'mcp' | 'api' | 'system' | PullRequestHost

/** What the module knows about a change and the audit entry does not say. */
export interface FeedHint {
  /** Whether a program did it for the person, and which; without it, the kind of the audit entry's actor. */
  source?: FeedSource
  actorUserId?: string | null
  sourceRef?: string | null
  chainDepth?: number
  /** The name of what was deleted for good (`spec_activity.object_name`); never of a file, a document or anything that not everybody may open. */
  name?: string
}

/** Where the details hold the project, and the verb of the feed when it is not the action's own. */
type Told = 'project_id' | 'projectId' | ((details: Record<string, unknown>, targetId: string | null) => Array<{ projectId: unknown; verb: string }>)

/** `automations.created` is `specs.automation.created` in the feed, whose verbs all begin with `specs.` */
const as = (verb: string): Told => (details) => [{ projectId: details.project_id, verb }]

export const TOLD_IN_PROJECT = {
  // Knowledge
  'specs.knowledge.file_renamed': 'project_id',
  'specs.knowledge.file_moved': (d) => [
    { projectId: d.from_project_id, verb: 'specs.knowledge.file_moved_out' },
    { projectId: d.to_project_id, verb: 'specs.knowledge.file_moved_in' },
  ],
  'specs.knowledge.file_published': 'project_id',
  'specs.knowledge.file_deleted': 'project_id',
  'specs.knowledge.file_removed': 'project_id',
  'specs.knowledge.file_language_set': 'project_id',
  'specs.knowledge.page_corrected': 'project_id',
  'specs.knowledge.copies_decided': 'project_id',
  'specs.knowledge.state_set': 'project_id',
  'specs.knowledge.trust_set': 'project_id',
  'specs.knowledge.label_set': 'project_id',
  'specs.knowledge.label_contents_removed': 'project_id',
  'specs.knowledge.owner_set': 'project_id',
  'specs.knowledge.validity_set': 'project_id',
  'specs.knowledge.withdrawal_set': 'project_id',
  'specs.knowledge.thread_saved': 'project_id',
  'specs.knowledge.mail_address_made': 'project_id',
  'specs.knowledge.mail_address_removed': 'project_id',
  'specs.restricted.mark_removed': 'project_id',
  // what is connected to the project
  'specs.figma.file_added': 'project_id',
  'specs.figma.file_removed': 'project_id',
  'specs.figma.settings_changed': 'project_id',
  'specs.systems.changed': 'project_id',
  'specs.tracker.added': 'project_id',
  'specs.tracker.updated': 'project_id',
  'specs.tracker.removed': 'project_id',
  'specs.tracker.mapped': 'project_id',
  'specs.tracker.sync_changed': 'project_id',
  'specs.tracker.agent_starts_changed': 'project_id',
  'specs.tracker.sending_started': 'project_id',
  'specs.tracker.sending_stopped': 'project_id',
  'specs.tracker.ticket_made': 'project_id',
  'specs.tracker.spec_tickets_made': 'project_id',
  'specs.publishing.project_changed': (_, projectId) => [{ projectId, verb: 'specs.publishing.project_changed' }],
  'specs.publishing.asked': 'project_id',
  'specs.publishing.stopped': 'project_id',
  'specs.publishing.published': 'project_id',
  'specs.publishing.edits_found': 'project_id',
  // who looks after the project's security, its automations and its skills
  'specs.security_contacts.changed': 'projectId',
  'specs.skill_proposal.accepted': 'project_id',
  'specs.skill_proposal.rejected': 'project_id',
  'specs.skill_proposal.taken_back': 'project_id',
  'automations.created': as('specs.automation.created'),
  'automations.updated': as('specs.automation.updated'),
  'automations.recommended_updated': as('specs.automation.recommended_updated'),
  'automations.enabled': as('specs.automation.enabled'),
  'automations.disabled': as('specs.automation.disabled'),
  'automations.paused_itself': as('specs.automation.paused_itself'),
  'automations.deleted': as('specs.automation.deleted'),
  'automations.run_as_accepted': as('specs.automation.run_as_accepted'),
  // what people say about the product
  'feedback.item_updated': as('specs.feedback.item_updated'),
  'feedback.theme_created': as('specs.feedback.theme_created'),
  'feedback.theme_updated': as('specs.feedback.theme_updated'),
  'feedback.theme_merged': as('specs.feedback.theme_merged'),
  'feedback.case_saved': as('specs.feedback.case_saved'),
  'feedback.case_removed': as('specs.feedback.case_removed'),
  'feedback.case_decided': as('specs.feedback.case_decided'),
  'feedback.case_returned': as('specs.feedback.case_returned'),
  'feedback.case_result': as('specs.feedback.case_result'),
  'feedback.form_changed': as('specs.feedback.form_changed'),
  'feedback.form_rotated': as('specs.feedback.form_rotated'),
  'feedback.mail_address_made': as('specs.feedback.mail_address_made'),
  'feedback.mail_address_removed': as('specs.feedback.mail_address_removed'),
  'feedback.alarm_address_made': as('specs.feedback.alarm_address_made'),
  'feedback.alarm_address_changed': as('specs.feedback.alarm_address_changed'),
  'feedback.alarm_address_removed': as('specs.feedback.alarm_address_removed'),
  'feedback.sender_added': as('specs.feedback.sender_added'),
  'feedback.sender_changed': as('specs.feedback.sender_changed'),
  'feedback.sender_key_changed': as('specs.feedback.sender_key_changed'),
  'feedback.sender_secret_made': as('specs.feedback.sender_secret_made'),
  'feedback.sender_secret_removed': as('specs.feedback.sender_secret_removed'),
  'feedback.sender_removed': as('specs.feedback.sender_removed'),
} satisfies Partial<Record<AuditAction, Told>>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOf = (value: unknown): string | null => (typeof value === 'string' && UUID.test(value) ? value : null)

/** The verbs that these actions have in the feed, for the page's sentences. */
export const VERBS_TOLD_IN_PROJECT: readonly string[] = Object.entries(TOLD_IN_PROJECT).flatMap(([action, told]: [string, Told]) => (typeof told === 'function' ? told({}, null).map((one) => one.verb) : [action]))

/** The projects that are told of this audit entry, and with which verb; none for an action of the organisation, or a file of its own knowledge. */
export function toldInProject(action: string, details: Record<string, unknown>, targetId: string | null): Array<{ projectId: string; verb: string }> {
  const told: Told | undefined = Object.hasOwn(TOLD_IN_PROJECT, action) ? TOLD_IN_PROJECT[action as keyof typeof TOLD_IN_PROJECT] : undefined
  if (!told) return []
  const rows = typeof told === 'function' ? told(details, targetId) : [{ projectId: details[told], verb: action }]
  return rows.flatMap(({ projectId, verb }) => {
    const id = uuidOf(projectId)
    return id ? [{ projectId: id, verb }] : []
  })
}

const GIT_HOSTS: ReadonlySet<string> = new Set(['github', 'gitlab', 'azure_devops', 'bitbucket'])

/** Who the feed names for an audit actor: a person, a program with a person's token, the host of a pull request, or the service. */
function sourceOf(actor: { type: string; id: string | null }): FeedSource {
  if (actor.type === 'user') return 'person'
  if (actor.type === 'api_token') return 'api'
  return actor.type === 'webhook' && actor.id && GIT_HOSTS.has(actor.id) ? (actor.id as PullRequestHost) : 'system'
}

export interface AuditedChange {
  actor: { type: string; id: string | null }
  target: { type: string; id: string }
  details: Record<string, unknown>
  feed?: FeedHint | undefined
}

/**
 * Writes the row of one project, and tells its open pages. An API token stands for the person whose it is. A project that is gone, as at the end
 * of its own deletion, is told nothing.
 */
export async function writeProjectFeed(tx: Tx | OrgTx, orgId: string, row: { projectId: string; verb: string }, change: AuditedChange): Promise<void> {
  const { target, details, feed } = change
  const actorId = feed?.actorUserId !== undefined ? uuidOf(feed.actorUserId) : change.actor.type === 'user' || change.actor.type === 'api_token' ? uuidOf(change.actor.id) : null
  const specId = target.type === 'spec' ? uuidOf(target.id) : uuidOf(details.spec_id)
  const documentId = target.type === 'spec_document' ? uuidOf(target.id) : uuidOf(details.document_id)
  const [written] = await tx.named('audit.project_feed.insert')<{ id: string }>`
    insert into spec_activity (org_id, project_id, actor_user_id, source, source_ref, chain_depth, verb, object_type, object_id, spec_id, document_id, object_name, data)
    select p.org_id, p.id,
           coalesce((select u.id from users u where u.id = ${actorId}::uuid),
                    (select coalesce(t.user_id, t.created_by) from api_tokens t where t.org_id = p.org_id and t.id = ${actorId}::uuid)),
           ${feed?.source ?? sourceOf(change.actor)}::text, ${feed?.sourceRef?.slice(0, 200) ?? null}::text, ${Math.max(0, Math.min(100, Math.trunc(feed?.chainDepth ?? 0)))}::int,
           ${row.verb}::text, ${target.type}::text, ${target.id}::text, (select s.id from specs s where s.org_id = p.org_id and s.id = ${specId}::uuid),
           ${documentId}::uuid, ${feed?.name?.slice(0, 200) || null}::text, ${details}::jsonb
    from spec_projects p where p.org_id = ${orgId} and p.id = ${row.projectId}
    returning id::text as id`
  if (written) await tx.named('audit.project_feed.notify')`select pg_notify(${PROJECT_FEED_CHANNEL}, ${`${row.projectId}:${written.id}`})`
}
