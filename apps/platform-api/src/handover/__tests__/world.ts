/** A made-up person who looks after something of every kind, for the integration tests of passing on (SGN-9). */
import { DEFAULT_APPROVAL_POLICY, type HandoverKind } from '@nexgile/platform-client'
import type { OrgsWorld, Person } from '../../../test/helpers/two-orgs.ts'
import { newWorkflow } from '../../specs/store.ts'
import { basePolicyOf, patchedPolicy, stepRulesOf, type PolicyPatch } from '../../specs/approval-policy.ts'

export type Admin = OrgsWorld['t']['admin']

const id = () => Bun.randomUUIDv7()
const pg = (ids: readonly string[]) => `{${ids.join(',')}}`
const SHA = 'a'.repeat(64)

export interface EverythingOf {
  orgId: string
  /** A project of somebody else, which `person` is an Editor of. */
  projectId: string
  person: Person
  /** Somebody beside them: a co-author, the other approver. */
  other: Person
}

/** How many of each kind the lists have to say, and the ids by kind. */
export type Everything = Partial<Record<HandoverKind, string[]>>

let n = 1000

export async function aSpec(sql: Admin, o: { orgId: string; projectId: string; title?: string; policy?: PolicyPatch }): Promise<{ id: string; documentId: string }> {
  const specId = id()
  const documentId = id()
  const policy = patchedPolicy(DEFAULT_APPROVAL_POLICY, o.policy ?? {})
  await sql`insert into specs (id, org_id, project_id, slug, title, type, workflow, approval_policy, approval_steps)
    values (${specId}, ${o.orgId}, ${o.projectId}, ${`spec-${++n}-${specId.slice(-6)}`}, ${o.title ?? `Invoices ${n}`}, 'feature', ${newWorkflow('feature', {}, Date.now())}::jsonb, ${basePolicyOf(policy)}::jsonb, ${stepRulesOf(policy)}::jsonb)`
  await sql`insert into spec_documents (id, org_id, project_id, spec_id, kind, title, markdown, markdown_sha256, size_bytes)
    values (${documentId}, ${o.orgId}, ${o.projectId}, ${specId}, 'requirements', 'Requirements', '', ${SHA}, 0)`
  return { id: specId, documentId }
}

/** A version of a document, written by these people; without any it is the first one, made by `createdBy`. */
export async function aVersion(sql: Admin, o: { orgId: string; projectId: string; documentId: string; authors: readonly string[]; at?: Date; createdBy?: string; kind?: string }): Promise<void> {
  await sql`insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, authors, created_by, created_at)
    values (${id()}, ${o.orgId}, ${o.documentId}, ${o.projectId}, ${o.kind ?? 'auto'}, '', ${SHA}, ${pg(o.authors)}::uuid[], ${o.createdBy ?? o.authors[0] ?? null}, ${o.at ?? new Date()})`
}

export async function aWorkItem(sql: Admin, o: { orgId: string; projectId: string; assignee: string | null; title?: string; status?: string }): Promise<string> {
  const item = id()
  await sql`insert into work_items (id, org_id, project_id, number, title, assignee_user_id, status) values (${item}, ${o.orgId}, ${o.projectId}, ${++n}, ${o.title ?? 'Send the invoice'}, ${o.assignee}, ${o.status ?? 'backlog'})`
  return item
}

/** A change request; `rule` names who decides in it (JSON), once it was sent. */
export async function aChangeRequest(sql: Admin, o: { orgId: string; projectId: string; state?: 'draft' | 'in_review' | 'decided'; rule: string; title?: string }): Promise<string> {
  const [request, state] = [id(), o.state ?? 'in_review']
  const [sent, decided] = [state !== 'draft', state === 'decided']
  await sql`insert into change_requests (id, org_id, project_id, number, state, title, policy, effect, sent_at, decision, decided_at, source, created_at, updated_at)
    values (${request}, ${o.orgId}, ${o.projectId}, ${++n}, ${state}, ${o.title ?? 'Pay by invoice'}, ${sent ? o.rule : null}::text::jsonb, ${sent ? '{}' : null}::text::jsonb, ${sent ? new Date() : null}, ${decided ? 'accepted' : null}, ${decided ? new Date() : null}, 'person', now(), now())`
  return request
}

/** `deputy` stands in for `away` from one day to another, counted from today; in every project without `projectIds`. */
export async function aDeputy(sql: Admin, o: { orgId: string; away: string; deputy: string; days?: readonly [number, number]; projectIds?: readonly string[] }): Promise<string> {
  const row = id()
  const [from, until] = o.days ?? [-1, 30]
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10)
  await sql`insert into person_deputies (id, org_id, user_id, deputy_user_id, starts_on, ends_on, time_zone, starts_at, ends_at, project_ids)
    values (${row}, ${o.orgId}, ${o.away}, ${o.deputy}, ${day(from)}::date, ${day(until)}::date, 'UTC', ${`${day(from)}T00:00:00Z`}::timestamptz, ${`${day(until + 1)}T00:00:00Z`}::timestamptz, ${o.projectIds ? pg(o.projectIds) : null}::uuid[])`
  return row
}

/** One of everything, beside things of the same kinds that are done, deleted or somebody else's. */
/** The item follows a ticket of a Jira project whose sync is on (JSY-2); `owners` says which side sets each field. */
export async function followsTicket(sql: Admin, o: { orgId: string; projectId: string; itemId: string; owners: Record<string, 'jira' | 'none'> }): Promise<void> {
  const [tracker, link, number] = [id(), id(), ++n]
  await sql`insert into tracker_projects (id, org_id, project_id, kind, address, external_id, key, name, created_at, updated_at) values (${tracker}, ${o.orgId}, ${o.projectId}, 'jira_cloud', 'https://jira.test', ${String(number)}, ${`JX${number}`}, 'Jira', now(), now())`
  await sql`insert into tracker_sync (org_id, tracker_id, state, owners, updated_at) values (${o.orgId}, ${tracker}, 'on', ${o.owners}::jsonb, now())`
  await sql`insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin) values (${link}, ${o.orgId}, ${o.projectId}, ${o.itemId}, 'external', '{}', 'manual')`
  await sql`insert into tracker_links (id, org_id, tracker_id, project_id, item_id, link_id, external_id, key, created_at) values (${id()}, ${o.orgId}, ${tracker}, ${o.projectId}, ${o.itemId}, ${link}, ${number}, ${`JX${number}-1`}, now())`
}

export async function everything(sql: Admin, { orgId, projectId, person, other }: EverythingOf): Promise<Everything> {
  const me = person.userId
  const out: Everything = {}
  const add = (kind: HandoverKind, thing: string) => (out[kind] ??= []).push(thing)

  // a project whose only Owner they are, and one with a second Owner
  for (const owners of [[me], [me, other.userId]]) {
    const own = id()
    // the check "a project has an Owner" is deferred to the end of the transaction
    await sql.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${own}, ${orgId}, ${`K${(++n).toString(36).toUpperCase()}`}, ${`Kim's ${n}`}, 'private', ${me})`
      for (const userId of owners) await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${orgId}, ${own}, ${userId}, 'owner')`
    })
    if (owners.length === 1) add('project', own)
  }

  // specs: mostly theirs, mostly the other's, theirs two years ago
  const mine = await aSpec(sql, { orgId, projectId })
  for (const authors of [[me], [me, other.userId], [me]]) await aVersion(sql, { orgId, projectId, documentId: mine.documentId, authors })
  add('spec', mine.id)
  const theirs = await aSpec(sql, { orgId, projectId })
  for (const authors of [[other.userId], [me, other.userId]]) await aVersion(sql, { orgId, projectId, documentId: theirs.documentId, authors })
  const old = await aSpec(sql, { orgId, projectId })
  await aVersion(sql, { orgId, projectId, documentId: old.documentId, authors: [me], at: new Date(Date.now() - 400 * 86_400_000) })
  const feature = id()
  await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${feature}, ${orgId}, ${projectId}, 'feature', ${`feature-${++n}`}, 'Paying by card', '', ${SHA}, 0)`
  await aVersion(sql, { orgId, projectId, documentId: feature, authors: [me] })
  add('feature', feature)
  const design = id()
  await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${design}, ${orgId}, ${projectId}, 'system_design', ${`design-${++n}`}, 'How we pay', '', ${SHA}, 0)`
  await aVersion(sql, { orgId, projectId, documentId: design, authors: [me] })
  add('design', design)

  // a spec whose approvals name them, and an open request for one
  const step = (stepId: string, order: number, approvers: string[]) => ({ id: stepId, name: stepId, order, approverRoles: [], approvers, required: 1 })
  const named = await aSpec(sql, { orgId, projectId, policy: { steps: [step('legal', 1, [me, other.userId]), step('money', 2, [other.userId])] } })
  add('approval_step', named.id)
  const listed = await aSpec(sql, { orgId, projectId, policy: { approvers: [me, other.userId] } })
  add('approval_step', listed.id)
  const asked = await aSpec(sql, { orgId, projectId })
  await sql`insert into spec_review_requests (id, org_id, project_id, spec_id, phase, requested_by, requested_of) values (${id()}, ${orgId}, ${projectId}, ${asked.id}, 'requirements', ${other.userId}, ${pg([me])}::uuid[])`
  add('review_request', `${asked.id}:requirements`)

  add('work_item', await aWorkItem(sql, { orgId, projectId, assignee: me }))
  add('work_item', await aWorkItem(sql, { orgId, projectId, assignee: me, status: 'in_progress' }))
  await aWorkItem(sql, { orgId, projectId, assignee: me, status: 'done' })
  await aWorkItem(sql, { orgId, projectId, assignee: other.userId })

  for (const kind of ['contradiction', 'assumption'] as const) {
    const point = id()
    await sql`insert into open_points (id, org_id, project_id, number, kind, state, title, source, owner_user_id) values (${point}, ${orgId}, ${projectId}, ${++n}, ${kind}, 'open', 'Net or gross?', 'person', ${me})`
    add(kind === 'assumption' ? 'assumption' : 'open_point', point)
  }

  const list = id()
  const demand = id()
  await sql`insert into demand_lists (id, org_id, project_id, name, kind) values (${list}, ${orgId}, ${projectId}, ${`Tender ${++n}`}, 'tender')`
  await sql`insert into demands (id, org_id, list_id, edition, position, number_key, body, text_key, kind, status, source) values (${demand}, ${orgId}, ${list}, 1, 1, '1', 'It prints.', ${SHA}, 'must', 'listed', 'person')`
  await sql`insert into demand_answers (org_id, project_id, demand_id, state, answer, reason, owner_user_id) values (${orgId}, ${projectId}, ${demand}, 'open', '', '', ${me})`
  add('demand', `${projectId}:${demand}`)

  for (const project of [projectId, null]) {
    const term = id()
    await sql`insert into spec_terms (id, org_id, project_id, term, term_key, language, state, source, owner_user_id) values (${term}, ${orgId}, ${project}, ${`Invoice ${++n}`}, ${`invoice ${n}`}, 'en', 'agreed', 'person', ${me})`
    add('term', term)
  }
  for (const project of [projectId, null]) {
    const file = id()
    await sql`insert into knowledge_files (id, org_id, project_id, name, kind, status, owner_user_id) values (${file}, ${orgId}, ${project}, ${`Prices ${++n}.md`}, 'file', 'ready', ${me})`
    add('knowledge_file', file)
  }

  const theme = id()
  await sql`insert into feedback_themes (id, org_id, project_id, number, title, assignee_id, status) values (${theme}, ${orgId}, ${projectId}, ${++n}, 'Cheaper shipping', ${me}, 'planned')`
  add('theme', theme)
  const bug = id()
  await sql`insert into test_bugs (id, org_id, project_id, number, description, assignee_id) values (${bug}, ${orgId}, ${projectId}, ${++n}, 'The total is wrong', ${me})`
  add('bug', bug)
  const testCase = id()
  await sql`insert into test_cases (id, org_id, project_id, number, title, steps, default_assignee_id) values (${testCase}, ${orgId}, ${projectId}, ${++n}, 'Print it', '[{"action": "Print", "expected": "Paper"}]', ${me})`
  add('test_case', testCase)
  const run = id()
  await sql`insert into test_runs (id, org_id, project_id, name, owner_id) values (${run}, ${orgId}, ${projectId}, 'Release 4', ${me})`
  add('test_run', run)
  const execution = id()
  await sql`insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_steps, tester_id) values (${execution}, ${orgId}, ${projectId}, ${run}, ${testCase}, 1, 1, 'Print it', '[{"action": "Print", "expected": "Paper"}]', ${me})`
  add('test_to_run', execution)
  const fix = id()
  await sql`insert into urgent_fixes (id, org_id, project_id, body, origin, recorded_at, due_on, updated_at, owner_user_id) values (${fix}, ${orgId}, ${projectId}, 'The server was down', 'person', now(), current_date + 5, now(), ${me})`
  add('urgent_fix', fix)
  const difference = id()
  await sql`insert into drift_differences (id, org_id, project_id, number, question, sides, since, responsible_user_id, responsible_why, created_at, updated_at) values (${difference}, ${orgId}, ${projectId}, 7, 'How long is a basket kept?', '{requirement,code}', now(), ${me}, 'drift_settings', now(), now())`
  add('difference', difference)
  const plan = id()
  const parity = id()
  await sql`insert into parity_plans (id, org_id, project_id, name, old_project_name) values (${plan}, ${orgId}, ${projectId}, 'The old shop', 'Shop 1')`
  await sql`insert into parity_items (id, org_id, project_id, plan_id, level, position, state, decision, reason, decided_by, decided_at, judged, second_id) values (${parity}, ${orgId}, ${projectId}, ${plan}, 'feature', 1, 'open', 'dropped', 'Nobody used it', ${other.userId}, now(), '{}', ${me})`
  add('parity_check', parity)
  const switchOver = id()
  const copying = id()
  await sql`insert into cutover_plans (id, org_id, project_id, name, time_zone, starts_at, ends_at) values (${switchOver}, ${orgId}, ${projectId}, 'The weekend', 'UTC', '2027-03-06T08:00', '2027-03-07T20:00')`
  await sql`insert into cutover_steps (id, org_id, project_id, plan_id, position, kind, name, owner_id, minutes) values (${copying}, ${orgId}, ${projectId}, ${switchOver}, 0, 'work', 'Copy the orders', ${me}, 30)`
  add('cutover_step', copying)
  const closing = id()
  const archive = id()
  await sql`insert into parity_closings (id, org_id, project_id, plan_id) values (${closing}, ${orgId}, ${projectId}, ${plan})`
  await sql`insert into parity_closing_points (id, org_id, project_id, closing_id, kind, made_by, name, owner_id) values (${archive}, ${orgId}, ${projectId}, ${closing}, 'data_keep', 'person', 'The invoices', ${me})`
  add('closing_point', archive)
  const ending = id()
  const fax = id()
  await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${fax}, ${orgId}, ${projectId}, 'feature', ${`fax-${++n}`}, 'Orders by fax', '', ${SHA}, 0)`
  await sql`insert into feature_retirements (id, org_id, project_id, document_id, state, reason, retire_on, touched, told, approver_id, asked_by, asked_at, updated_at)
    values (${ending}, ${orgId}, ${projectId}, ${fax}, 'waiting', 'Nobody orders by fax', '2027-03-31', 'Three customers', 'By letter', ${me}, ${other.userId}, now(), now())`
  add('feature_retirement', ending)
  const merger = id()
  const till = id()
  await sql`insert into product_merges (id, org_id, project_id, name) values (${merger}, ${orgId}, ${projectId}, 'One shop')`
  await sql`insert into product_merge_rows (id, org_id, project_id, merge_id, name, choice, reason, decided_at, owner_id) values (${till}, ${orgId}, ${projectId}, ${merger}, 'Till', 'new', 'Fewer steps', now(), ${me})`
  add('merge_row', till)
  const asks = id()
  const check = id()
  await sql`insert into feature_rules (id, org_id, project_id, document_id, ref, text, text_key, section, position) values (${asks}, ${orgId}, ${projectId}, ${feature}, ${`REQ-PAY-${++n}`}, 'A card is charged once', ${SHA}, 'requirements', 1)`
  await sql`insert into rule_checks (id, org_id, project_id, document_id, rule_id, expert_user_id, wording, wording_key, evidence_key, sent_by, sent_at) values (${check}, ${orgId}, ${projectId}, ${feature}, ${asks}, ${me}, 'A card is charged once', ${SHA}, ${'0'.repeat(32)}, ${other.userId}, now())`
  add('rule_check', check)
  await sql`insert into spec_security_contacts (org_id, project_id, user_id, created_at) values (${orgId}, ${projectId}, ${me}, now())`
  add('security_contact', projectId)
  await sql`update spec_projects set settings = jsonb_set(settings, '{requests}', ${{ allowed: true, personId: me }}::jsonb) where id = ${projectId}`
  add('request_contact', projectId)
  for (const shared of [true, false]) {
    const view = id()
    await sql`insert into spec_saved_views (id, org_id, project_id, owner_user_id, name, kind, shared) values (${view}, ${orgId}, ${projectId}, ${me}, ${shared ? 'Open work' : 'My secret list'}, 'table', ${shared})`
    if (shared) add('saved_view', view)
  }

  const template = id()
  await sql`insert into approval_policy_templates (id, org_id, name, policy, steps, updated_at) values (${template}, ${orgId}, ${`Legal ${++n}`}, ${basePolicyOf(patchedPolicy(DEFAULT_APPROVAL_POLICY, { approvers: [me] }))}::jsonb, null, now() - interval '1 day')`
  add('approval_template', template)
  const file = id()
  const standard = id()
  const rule = id()
  await sql`insert into knowledge_files (id, org_id, name, kind, status) values (${file}, ${orgId}, ${`Colours ${++n}.md`}, 'file', 'ready')`
  await sql`insert into design_standards (id, org_id, file_id, owner_id, created_at) values (${standard}, ${orgId}, ${file}, ${me}, now())`
  await sql`insert into design_standard_rules (id, org_id, standard_id, number, position, text, level, owner_id, changed_at, created_at) values (${rule}, ${orgId}, ${standard}, '1.1', 1, 'Buttons are blue', 'must', ${me}, now(), now())`
  add('standard', standard)
  add('standard_rule', rule)

  // one of a project in the bin is nobody's work
  for (const [title, at] of [['Refunds', null], ['Old refunds', new Date()]] as const) {
    const [studio, set] = [id(), id()]
    await sql`insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes, created_by, deleted_at) values (${studio}, ${orgId}, ${title}, 1, 0, 0, 0, ${me}, ${at})`
    await sql`insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, owner_id, secret) values (${set}, ${orgId}, ${studio}, 'Last year', 'rule', 'refund-allowed', ${me}, ${'s'.repeat(64)})`
    if (at === null) add('studio_test_set', set)
    await sql`insert into studio_registry_notes (org_id, project_id, agent, owner_id, changed_at) values (${orgId}, ${studio}, 'refund-helper', ${me}, now())`
    if (at === null) add('studio_agent', `${studio}:refund-helper`)
  }

  const [outside, skill, table] = [id(), id(), id()]
  await sql`insert into studio_registry_outside (org_id, id, name, platform, purpose, does, sees, owner_id, created_at, changed_at) values (${orgId}, ${outside}, ${`Travel ${++n}`}, 'Another platform', 'Books trips', 'acts', 'Names', ${me}, now(), now())`
  add('studio_outside_agent', outside)
  await sql`insert into studio_texts (id, org_id, name, version, owner_id) values (${skill}, ${orgId}, ${`refund-talk-${++n}`}, 1, ${me})`
  add('studio_skill', skill)
  await sql`insert into studio_decision_tables (id, org_id, name, version, owner_id) values (${table}, ${orgId}, ${`refunds-${++n}`}, 1, ${me})`
  add('studio_decision_table', table)

  const knowledge = id()
  const ai = id()
  const git = id()
  await sql`insert into knowledge_connections (id, org_id, kind, name, config, credential_encrypted, created_by) values (${knowledge}, ${orgId}, 'confluence_cloud', ${`Wiki ${++n}`}, '{}', ${Buffer.from('x')}, ${me})`
  await sql`insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, key_ciphertext, key_last4, created_by) values (${ai}, ${orgId}, ${`ai-${++n}`}, 'Our key', 'anthropic', 'anthropic', ${Buffer.from('x')}, 'abcd', ${me})`
  await sql`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, installed_by) values (${git}, ${orgId}, 'github', ${String(++n)}, ${`acme-${n}`}, 'Organization', ${me})`
  for (const c of [`knowledge:${knowledge}`, `ai:${ai}`, `git:${git}`]) add('connection', c)
  // a weakness in the code (SCN-1), one that is repaired, and one of a repository that is not connected any more
  for (const [state, removedAt] of [['confirmed', null], ['repaired', null], ['new', new Date()]] as const) {
    const [repository, finding] = [id(), id()]
    await sql`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at, removed_at) values (${repository}, ${orgId}, ${git}, 'github', ${String(++n)}, ${`acme/shop-${n}`}, 'main', true, 'https://github.com/acme/shop', 'https://github.com/acme/shop.git', now(), ${removedAt})`
    await sql`insert into security_findings (org_id, id, repository_id, area, kind, severity, confidence, title, told_by, group_key, state, state_at, assignee_id, first_seen_at, last_seen_at, opened_at, closed_at, changed_at)
      values (${orgId}, ${finding}, ${repository}, 'security', 'sql_injection', 'high', 'sure', 'A query is put together out of texts', 'own_scan:own_scan', 'security:sql_injection', ${state}, now(), ${me}, now(), now(), now(), ${state === 'repaired' ? new Date() : null}, now())`
    if (state === 'confirmed' && removedAt === null) add('code_finding', finding)
  }
  const source = id()
  await sql`insert into company_sources (org_id, id, name, system, root_id, owner_id, created_by, created_at, updated_at) values (${orgId}, ${source}, ${`ERP ${++n}`}, 'sqlserver', ${source}, ${me}, ${me}, now(), now())`
  add('company_source', source)
  // where the platform keeps imported databases: nobody has to look after it
  await sql`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, installed_by) values (${id()}, ${orgId}, 'import', ${`import-${++n}`}, 'imports', 'Organization', ${me})`

  const workspace = id()
  await sql`insert into workspaces (id, org_id, name, owner_user_id, provider, state, desired_state) values (${workspace}, ${orgId}, ${`Kim's workspace ${n}`}, ${me}, 'fake', 'stopped', 'stopped')`
  await sql`insert into workspace_access (workspace_id, org_id, user_id, role) values (${workspace}, ${orgId}, ${me}, 'owner')`
  add('workspace', workspace)

  // a change request that waits for them, and ones that they decided, that nobody has sent, and that is over
  const decidedBy = (approvers: string[]) => JSON.stringify({ steps: [{ id: 's1', name: 'Business', order: 1, approvers, approverRoles: [], required: 1 }], allowSamePerson: false })
  for (const [state, approvers, decided] of [['in_review', [me], false], ['in_review', [me, other.userId], true], ['in_review', [other.userId], false], ['draft', [me], false], ['decided', [me], false]] as const) {
    const request = await aChangeRequest(sql, { orgId, projectId, state, rule: decidedBy([...approvers]) })
    if (decided) await sql`insert into change_request_decisions (id, org_id, project_id, request_id, step_id, decision, reason, user_id, source, created_at) values (${id()}, ${orgId}, ${projectId}, ${request}, 's1', 'accepted', 'Yes.', ${me}, 'person', now())`
    else if (state === 'in_review' && approvers[0] === me) add('change_request', request)
  }

  // Nia is away for a month and they stand in; what is over, and who stands in for them, is nobody's work
  const nia = id()
  await sql`insert into users (id, primary_email, email_verified, display_name) values (${nia}, ${`nia-${nia}@a.test`}, true, 'Nia Example')`
  await sql`insert into memberships (org_id, user_id, role) values (${orgId}, ${nia}, 'editor')`
  add('deputy', await aDeputy(sql, { orgId, away: nia, deputy: me }))
  await aDeputy(sql, { orgId, away: nia, deputy: me, days: [-40, -10] })
  await aDeputy(sql, { orgId, away: me, deputy: nia })
  return out
}
