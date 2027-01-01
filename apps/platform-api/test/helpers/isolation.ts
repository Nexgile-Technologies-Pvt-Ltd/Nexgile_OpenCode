/**
 * The passes of the tenant-isolation suite (PLT-04 step 9), as functions that return the problems they find (an
 * empty list is a pass), so the suite's meta tests can show that a missing fixture or a leaking route is caught.
 *
 * - cross-organisation: each member of B (every role) calls each route with A's ids;
 * - mixed ids: B's owner calls each route that takes a resource id with B's organisation and A's resource id;
 * - signed out: every route that is not public, with no cookie and with a revoked session's cookie (a WebSocket route
 *   is answered by its listener code before the route binder, so its own suite covers these: PLT-08's
 *   gateway.integration.ts for `workspaces.rpc`);
 * - role matrix: A's own members call each organisation route whose action their role does not have. A route on a
 *   resource (a workspace, a spec project) is called by the members whom the resource's grant resolver refuses too,
 *   and must answer what the resolver decided (403, or 404 for a resource hidden from them); a member it grants the
 *   action is not called (the resource's own tests check its matrix, for example SPC-01's api.integration.ts).
 * Each call must answer the expected status, its body must hold none of A's values (ids, names, slugs, emails,
 * display names) and no row of A may change (an md5 of A's rows before and after).
 */
import { API_TOKEN_SCOPE_NAMES, ORG_ROLES, pathParamNames, responseKind, SpecDocumentKindSchema, type AnyRouteDef, type OrgRole, type RouteTable } from '@nexgile/platform-client'
import { isAction, type Action } from '../../src/authz/actions.ts'
import type { Decision } from '../../src/authz/authorize.ts'
import { roleAllows } from '../../src/authz/policy.ts'
import { isOrgAuthz, type HandlerDef } from '../../src/http/bind-routes.ts'
import type { Principal, RequestContext } from '../../src/http/context.ts'
import { packageForm } from './package-form.ts'
import type { FixtureRequest, FixtureSetup, IsolationFixture } from '../isolation-fixtures.ts'
import type { Answer, Person, TwoOrgContext, WorldApp } from './two-orgs.ts'

export interface PassInput {
  app: WorldApp
  routes: RouteTable
  fixtures: Record<string, IsolationFixture | undefined>
  ctx: TwoOrgContext
  /** The handlers the app runs (the role matrix reads each route's declared action). */
  handlers: Record<string, unknown>
}

export interface PassResult {
  problems: string[]
  calls: number
}

/** Route ids of `routes` without a fixture or an exemption with a reason. */
export function missingFixtures(routes: RouteTable, fixtures: Record<string, IsolationFixture | undefined>): string[] {
  return Object.keys(routes)
    .filter((id) => {
      const f = fixtures[id]
      if (!f) return true
      if ('exempt' in f && f.exempt !== undefined) return !(typeof f.exempt === 'string' && f.exempt.trim().length > 0)
      return typeof f.setup !== 'function'
    })
    .sort()
}

const ZERO = '00000000-0000-7000-8000-000000000000'

/** The method, path and body of a request to `route`; missing path parameters become an id nobody has. */
export function requestFor(route: AnyRouteDef, req: FixtureRequest): { method: string; path: string; body: unknown } {
  let path = route.path
  for (const name of pathParamNames(route.path)) path = path.replace(`:${name}`, encodeURIComponent(req.params?.[name] ?? ZERO))
  const query = req.query ? `?${new URLSearchParams(req.query).toString()}` : ''
  const body = req.body !== undefined ? req.body : route.form ? packageForm(new TextEncoder().encode('no archive')) : route.body ? {} : undefined
  return { method: route.method, path: `${path}${query}`, body }
}

/**
 * An md5 of every row of organisation A (with its keys and secrets), its members' people and sessions, and its jobs. `authz.denied` audit rows
 * are left out: a refused call records itself in A's audit log (the role matrix checks that it does).
 *
 * Spec documents and their versions count by id and `xmin` instead of their text: any write to a row, even one of the
 * same values, gives it a new `xmin`, and their Markdown is most of A's data (every project starts with the three
 * writing-rules skills, SSK-2), which reading twice a call for thousands of fixture projects made the suite overrun.
 * The audit log and the activity count the same way: thousands of rows that nothing ever changes once they are written.
 *
 * The rows are hashed without an order (#832): the count, and the XOR of each row's 64-bit `hashtextextended`. It
 * hashes the same rows and the same text as an md5 of the sorted rows did, and any change to one of them still changes
 * the snapshot, but it needs no sort and no string of all of A: about 6 times faster once A holds tens of thousands
 * of rows, which it does by the end of the passes (most of the suite's time was this snapshot, twice a call).
 */
export async function snapshotA(ctx: TwoOrgContext): Promise<string> {
  const a = ctx.orgA.id
  const [row] = await ctx.world.t.admin`
    select count(*)::text || ':' || coalesce(bit_xor(hashtextextended(t, 0)), 0)::text as h from (
      select 'o' || row_to_json(o)::text as t from organizations o where id = ${a}
      union all select 'm' || row_to_json(m)::text from memberships m where org_id = ${a}
      union all select 'i' || row_to_json(i)::text from invitations i where org_id = ${a}
      union all select 's' || row_to_json(s)::text from org_slugs s where org_id = ${a}
      union all select 'a' || e.id::text || ':' || e.xmin::text from audit_events e where org_id = ${a} and action <> 'authz.denied'
      union all select 'j' || row_to_json(j)::text from jobs j where org_id = ${a}
      union all select 'k' || row_to_json(k)::text from org_keys k where org_id = ${a}
      union all select 'c' || row_to_json(c)::text from secrets c where org_id = ${a}
      union all select 'w' || row_to_json(w)::text from workspace_keys w where org_id = ${a}
      union all select 'g' || row_to_json(g)::text from git_installations g where org_id = ${a}
      union all select 'r' || row_to_json(r)::text from repositories r where org_id = ${a}
      union all select 'p' || row_to_json(p)::text from git_install_attempts p where org_id = ${a}
      union all select 'u' || row_to_json(u)::text from users u where id in (select user_id from memberships where org_id = ${a})
      union all select 'x' || row_to_json(x)::text from user_sessions x where user_id in (select user_id from memberships where org_id = ${a})
      union all select 'sp' || row_to_json(t)::text from spec_projects t where org_id = ${a}
      union all select 'sm' || row_to_json(t)::text from spec_project_members t where org_id = ${a}
      union all select 'sr' || row_to_json(t)::text from spec_project_repositories t where org_id = ${a}
      union all select 'pa1' || row_to_json(t)::text from parity_plans t where org_id = ${a}
      union all select 'pa2' || row_to_json(t)::text from parity_items t where org_id = ${a}
      union all select 'pa3' || row_to_json(t)::text from parity_targets t where org_id = ${a}
      union all select 'pa4' || row_to_json(t)::text from parity_events t where org_id = ${a}
      union all select 'pa5' || row_to_json(t)::text from parity_proposals t where org_id = ${a}
      union all select 'pa6' || row_to_json(t)::text from parity_steps t where org_id = ${a}
      union all select 'pa7' || row_to_json(t)::text from parity_records t where org_id = ${a}
      union all select 'co1' || row_to_json(t)::text from cutover_plans t where org_id = ${a}
      union all select 'co2' || row_to_json(t)::text from cutover_steps t where org_id = ${a}
      union all select 'co3' || row_to_json(t)::text from cutover_runs t where org_id = ${a}
      union all select 'co4' || row_to_json(t)::text from cutover_entries t where org_id = ${a}
      union all select 'rv1' || row_to_json(t)::text from recovery_runs t where org_id = ${a}
      union all select 'rv2' || row_to_json(t)::text from recovery_areas t where org_id = ${a}
      union all select 'rv3' || row_to_json(t)::text from recovery_readings t where org_id = ${a}
      union all select 'dc1' || row_to_json(t)::text from depth_checks t where org_id = ${a}
      union all select 'sa1' || row_to_json(t)::text from several_answers t where org_id = ${a}
      union all select 'dc2' || row_to_json(t)::text from depth_check_requirements t where org_id = ${a}
      union all select 'pt1' || row_to_json(t)::text from page_takes t where org_id = ${a}
      union all select 'pt2' || row_to_json(t)::text from page_take_pages t where org_id = ${a}
      union all select 'pt3' || row_to_json(t)::text from page_sends t where org_id = ${a}
      union all select 'pc1' || row_to_json(t)::text from parity_closings t where org_id = ${a}
      union all select 'pc2' || row_to_json(t)::text from parity_closing_points t where org_id = ${a}
      union all select 'pc3' || row_to_json(t)::text from parity_closing_dates t where org_id = ${a}
      union all select 'pc4' || row_to_json(t)::text from parity_closing_checks t where org_id = ${a}
      union all select 'pm1' || row_to_json(t)::text from product_merges t where org_id = ${a}
      union all select 'pm2' || row_to_json(t)::text from product_merge_sides t where org_id = ${a}
      union all select 'pm3' || row_to_json(t)::text from product_merge_rows t where org_id = ${a}
      union all select 'pm4' || row_to_json(t)::text from product_merge_features t where org_id = ${a}
      union all select 'pr1' || row_to_json(t)::text from parity_runs t where org_id = ${a}
      union all select 'pr2' || row_to_json(t)::text from parity_run_rules t where org_id = ${a}
      union all select 'pr3' || row_to_json(t)::text from parity_run_groups t where org_id = ${a}
      union all select 'pr4' || row_to_json(t)::text from parity_run_sums t where org_id = ${a}
      union all select 'pr5' || row_to_json(t)::text from parity_run_rows t where org_id = ${a}
      union all select 'fr1' || row_to_json(t)::text from feature_rechecks t where org_id = ${a}
      union all select 'fr2' || row_to_json(t)::text from feature_recheck_items t where org_id = ${a}
      union all select 'pf1' || row_to_json(t)::text from project_forks t where org_id = ${a}
      union all select 'pf2' || row_to_json(t)::text from fork_comparisons t where org_id = ${a}
      union all select 'pf3' || row_to_json(t)::text from fork_comparison_items t where org_id = ${a}
      union all select 'fr3' || row_to_json(t)::text from feature_code_commits t where org_id = ${a}
      union all select 'ft1' || row_to_json(t)::text from feature_retirements t where org_id = ${a}
      union all select 'ft2' || row_to_json(t)::text from feature_retirement_work t where org_id = ${a}
      union all select 'os1' || row_to_json(t)::text from old_spec_plans t where org_id = ${a}
      union all select 'os2' || row_to_json(t)::text from old_spec_files t where org_id = ${a}
      union all select 'os3' || row_to_json(t)::text from old_spec_findings t where org_id = ${a}
      union all select 'os4' || row_to_json(t)::text from old_spec_rules t where org_id = ${a}
      union all select 'os5' || row_to_json(t)::text from old_spec_decisions t where org_id = ${a}
      union all select 'pw1' || row_to_json(t)::text from past_work t where org_id = ${a}
      union all select 'pw2' || row_to_json(t)::text from past_work_repositories t where org_id = ${a}
      union all select 'pw3' || row_to_json(t)::text from past_work_sources t where org_id = ${a}
      union all select 'pw4' || row_to_json(t)::text from past_work_items t where org_id = ${a}
      union all select 'pw5' || row_to_json(t)::text from past_work_phases t where org_id = ${a}
      union all select 'pw6' || row_to_json(t)::text from past_work_jobs t where org_id = ${a}
      union all select 'rr1' || row_to_json(t)::text from rule_reason_checks t where org_id = ${a}
      union all select 'rr2' || row_to_json(t)::text from rule_reason_repositories t where org_id = ${a}
      union all select 'rr3' || row_to_json(t)::text from rule_wishes t where org_id = ${a}
      union all select 'rr4' || row_to_json(t)::text from rule_reason_rules t where org_id = ${a}
      union all select 'rr5' || row_to_json(t)::text from rule_reason_pairs t where org_id = ${a}
      union all select 'rr6' || row_to_json(t)::text from rule_reason_jobs t where org_id = ${a}
      union all select 'cs1' || row_to_json(t)::text from code_sorts t where org_id = ${a}
      union all select 'cs2' || row_to_json(t)::text from code_sort_repositories t where org_id = ${a}
      union all select 'cs3' || row_to_json(t)::text from code_sort_files t where org_id = ${a}
      union all select 'cs4' || row_to_json(t)::text from code_sort_pieces t where org_id = ${a}
      union all select 'os1' || row_to_json(t)::text from old_systems t where org_id = ${a}
      union all select 'os2' || row_to_json(t)::text from old_system_repositories t where org_id = ${a}
      union all select 'cs5' || row_to_json(t)::text from code_sort_jobs t where org_id = ${a}
      union all select 'rv1' || row_to_json(t)::text from rule_verdicts t where org_id = ${a}
      union all select 'rv2' || row_to_json(t)::text from rule_verdict_jobs t where org_id = ${a}
      union all select 'rs1' || row_to_json(t)::text from rule_samples t where org_id = ${a}
      union all select 'rs2' || row_to_json(t)::text from rule_sample_layers t where org_id = ${a}
      union all select 'rs3' || row_to_json(t)::text from rule_sample_rules t where org_id = ${a}
      union all select 'rs4' || row_to_json(t)::text from rule_sample_people t where org_id = ${a}
      union all select 'rs5' || row_to_json(t)::text from rule_sample_grades t where org_id = ${a}
      union all select 'rs6' || row_to_json(t)::text from rule_sample_files t where org_id = ${a}
      union all select 'rs7' || row_to_json(t)::text from rule_sample_file_rows t where org_id = ${a}
      union all select 'wc1' || row_to_json(t)::text from word_changes t where org_id = ${a}
      union all select 'wc2' || row_to_json(t)::text from word_change_texts t where org_id = ${a}
      union all select 'wc3' || row_to_json(t)::text from word_change_jobs t where org_id = ${a}
      union all select 'vc1' || row_to_json(t)::text from value_changes t where org_id = ${a}
      union all select 'vc2' || row_to_json(t)::text from value_change_places t where org_id = ${a}
      union all select 'vc3' || row_to_json(t)::text from value_change_looks t where org_id = ${a}
      union all select 'oa1' || row_to_json(t)::text from outside_action_kinds t where org_id = ${a}
      union all select 'oa2' || row_to_json(t)::text from outside_action_accounts t where org_id = ${a}
      union all select 'oa3' || row_to_json(t)::text from outside_action_lists t where org_id = ${a}
      union all select 'oa4' || row_to_json(t)::text from outside_actions t where org_id = ${a}
      union all select 'of1' || row_to_json(t)::text from old_system_publications t where org_id = ${a}
      union all select 'of2' || row_to_json(t)::text from old_system_publication_files t where org_id = ${a}
      union all select 'fc1' || row_to_json(t)::text from feature_vectors t where org_id = ${a}
      union all select 'fc2' || row_to_json(t)::text from feature_looks t where org_id = ${a}
      union all select 'fc3' || row_to_json(t)::text from feature_look_pairs t where org_id = ${a}
      union all select 'fc4' || row_to_json(t)::text from feature_pair_refusals t where org_id = ${a}
      union all select 'fc5' || row_to_json(t)::text from feature_comparisons t where org_id = ${a}
      union all select 'fc6' || row_to_json(t)::text from feature_comparison_features t where org_id = ${a}
      union all select 'fc7' || row_to_json(t)::text from feature_comparison_rows t where org_id = ${a}
      union all select 'fc8' || row_to_json(t)::text from feature_comparison_cells t where org_id = ${a}
      union all select 'lp1' || row_to_json(t)::text from lost_programs t where org_id = ${a}
      union all select 'lp2' || row_to_json(t)::text from lost_program_screens t where org_id = ${a}
      union all select 'lp3' || row_to_json(t)::text from lost_program_tries t where org_id = ${a}
      union all select 'lp4' || row_to_json(t)::text from lost_program_notes t where org_id = ${a}
      union all select 'lp5' || row_to_json(t)::text from lost_program_sessions t where org_id = ${a}
      union all select 'me1' || row_to_json(t)::text from measurement_imports t where org_id = ${a}
      union all select 'me2' || row_to_json(t)::text from measurement_series t where org_id = ${a}
      union all select 'me3' || row_to_json(t)::text from requirement_source_measurements t where org_id = ${a}
      union all select 'sr1' || row_to_json(t)::text from shared_requirements t where org_id = ${a}
      union all select 'sr2' || row_to_json(t)::text from shared_requirement_versions t where org_id = ${a}
      union all select 'sr3' || row_to_json(t)::text from requirement_source_shared t where org_id = ${a}
      union all select 'vu1' || row_to_json(t)::text from vendor_inventories t where org_id = ${a}
      union all select 'vu2' || row_to_json(t)::text from vendor_objects t where org_id = ${a}
      union all select 'vu3' || row_to_json(t)::text from vendor_files t where org_id = ${a}
      union all select 'vu4' || row_to_json(t)::text from vendor_risks t where org_id = ${a}
      union all select 'vu5' || row_to_json(t)::text from vendor_upgrades t where org_id = ${a}
      union all select 'vu6' || row_to_json(t)::text from vendor_upgrade_notes t where org_id = ${a}
      union all select 'vu7' || row_to_json(t)::text from vendor_upgrade_findings t where org_id = ${a}
      union all select 'fo1' || row_to_json(t)::text from spec_folders t where org_id = ${a}
      union all select 'fo2' || row_to_json(t)::text from spec_folder_items t where org_id = ${a}
      union all select 'pl1' || row_to_json(t)::text from project_places t where org_id = ${a}
      union all select 'pl2' || row_to_json(t)::text from feature_place_states t where org_id = ${a}
      union all select 'pl3' || row_to_json(t)::text from feature_place_changes t where org_id = ${a}
      union all select 'rt1' || row_to_json(t)::text from repository_templates t where org_id = ${a}
      union all select 'rt2' || row_to_json(t)::text from repository_creations t where org_id = ${a}
      union all select 'gs1' || row_to_json(t)::text from org_git_settings t where org_id = ${a}
      union all select 'ss' || row_to_json(t)::text from specs t where org_id = ${a}
      union all select 'sd' || t.id::text || ':' || t.xmin::text from spec_documents t where org_id = ${a}
      union all select 'sv' || t.id::text || ':' || t.xmin::text from spec_document_versions t where org_id = ${a}
      union all select 'se' || row_to_json(t)::text from spec_exports t where org_id = ${a}
      union all select 'sy' || row_to_json(t)::text from spec_sync_states t where org_id = ${a}
      union all select 'sl' || row_to_json(t)::text from spec_document_links t where org_id = ${a}
      union all select 'sk' || row_to_json(t)::text from spec_document_link_checks t where org_id = ${a}
      union all select 'sk2' || row_to_json(t)::text from spec_document_link_repository_checks t where org_id = ${a}
      union all select 'sm2' || row_to_json(t)::text from spec_document_mentions t where org_id = ${a}
      union all select 'sc3' || row_to_json(t)::text from spec_design_components t where org_id = ${a}
      union all select 'sg3' || row_to_json(t)::text from spec_design_categories t where org_id = ${a}
      union all select 'sf1' || row_to_json(t)::text from spec_feature_links t where org_id = ${a}
      union all select 'sd4' || row_to_json(t)::text from spec_design_updates t where org_id = ${a}
      union all select 'sf2' || row_to_json(t)::text from feature_rules t where org_id = ${a}
      union all select 'sf3' || row_to_json(t)::text from spec_rule_changes t where org_id = ${a}
      union all select 'sq1' || row_to_json(t)::text from source_questions t where org_id = ${a}
      union all select 'rk1' || row_to_json(t)::text from rule_checks t where org_id = ${a}
      union all select 'rk2' || row_to_json(t)::text from rule_check_answers t where org_id = ${a}
      union all select 'ei1' || row_to_json(t)::text from expert_interviews t where org_id = ${a}
      union all select 'ei2' || row_to_json(t)::text from expert_questions t where org_id = ${a}
      union all select 'ei3' || row_to_json(t)::text from expert_statements t where org_id = ${a}
      union all select 'kr1' || row_to_json(t)::text from knowledge_recordings t where org_id = ${a}
      union all select 'kr2' || row_to_json(t)::text from knowledge_recording_parts t where org_id = ${a}
      union all select 'uf1' || row_to_json(t)::text from urgent_fixes t where org_id = ${a}
      union all select 'sw1' || row_to_json(t)::text from spec_workflow_runs t where org_id = ${a}
      union all select 'mr1' || row_to_json(t)::text from spec_migration_rehearsals t where org_id = ${a}
      union all select 'tc1' || row_to_json(t)::text from feedback_theme_cases t where org_id = ${a}
      union all select 'td1' || row_to_json(t)::text from feedback_theme_decisions t where org_id = ${a}
      union all select 'tv1' || row_to_json(t)::text from feedback_theme_verdicts t where org_id = ${a}
      union all select 'ta1' || row_to_json(t)::text from feedback_theme_answers t where org_id = ${a}
      union all select 'tl1' || row_to_json(t)::text from feedback_theme_lives t where org_id = ${a}
      union all select 'to1' || row_to_json(t)::text from feedback_told t where org_id = ${a}
      union all select 'to2' || row_to_json(t)::text from feedback_told_items t where org_id = ${a}
      union all select 'fr1' || row_to_json(t)::text from feedback_replies t where org_id = ${a}
      union all select 'fs1' || row_to_json(t)::text from feedback_senders t where org_id = ${a}
      union all select 'fs2' || row_to_json(t)::text from feedback_tests t where org_id = ${a}
      union all select 'fs3' || row_to_json(t)::text from feedback_mail_addresses t where org_id = ${a}
      union all select 'fa1' || row_to_json(t)::text from feedback_alarm_addresses t where org_id = ${a}
      union all select 'fa2' || row_to_json(t)::text from feedback_alarms t where org_id = ${a}
      union all select 'op1' || row_to_json(t)::text from open_points t where org_id = ${a}
      union all select 'op2' || row_to_json(t)::text from open_point_sides t where org_id = ${a}
      union all select 'op3' || row_to_json(t)::text from open_point_links t where org_id = ${a}
      union all select 'op4' || row_to_json(t)::text from open_point_events t where org_id = ${a}
      union all select 'op5' || row_to_json(t)::text from open_point_code t where org_id = ${a}
      union all select 'sa' || t.id::text || ':' || t.xmin::text from spec_activity t where org_id = ${a}
      union all select 'gu1' || (to_jsonb(t) - 'last_seen_at')::text from org_guests t where org_id = ${a}
      union all select 'gu2' || row_to_json(t)::text from org_guest_grants t where org_id = ${a}
      union all select 'gu3' || row_to_json(t)::text from guest_invitations t where org_id = ${a}
      union all select 'gu4' || row_to_json(t)::text from org_guest_settings t where org_id = ${a}
    ) rows`
  return (row as { h: string }).h
}

/** Values of A that no answer to B may hold. */
export async function valuesOfA(ctx: TwoOrgContext): Promise<string[]> {
  const a = ctx.orgA.id
  const rows = (await ctx.world.t.admin`
    select v from (
      select id::text as v from organizations where id = ${a}
      union all select name from organizations where id = ${a}
      union all select slug from org_slugs where org_id = ${a}
      union all select user_id::text from memberships where org_id = ${a}
      union all select primary_email::text from users where id in (select user_id from memberships where org_id = ${a})
      union all select display_name from users where id in (select user_id from memberships where org_id = ${a})
      union all select id::text from invitations where org_id = ${a}
      union all select email::text from invitations where org_id = ${a}
      union all select id::text from secrets where org_id = ${a}
      union all select name from secrets where org_id = ${a}
      union all select workspace_id::text from secrets where org_id = ${a}
      union all select value_hint from secrets where org_id = ${a}
      union all select id::text from git_installations where org_id = ${a}
      union all select account_login from git_installations where org_id = ${a}
      union all select id::text from repositories where org_id = ${a}
      union all select full_name from repositories where org_id = ${a}
      union all select id::text from user_sessions where user_id in (select user_id from memberships where org_id = ${a})
      union all select id::text from spec_projects where org_id = ${a}
      union all select name from spec_projects where org_id = ${a}
      union all select key from spec_projects where org_id = ${a}
      union all select description from spec_projects where org_id = ${a}
      union all select id::text from spec_project_repositories where org_id = ${a}
      union all select id::text from parity_plans where org_id = ${a}
      union all select id::text from parity_items where org_id = ${a}
      union all select id::text from repository_templates where org_id = ${a}
      union all select id::text from repository_creations where org_id = ${a}
      union all select id::text from specs where org_id = ${a}
      union all select slug from specs where org_id = ${a}
      union all select title from specs where org_id = ${a}
      union all select id::text from spec_documents where org_id = ${a}
      union all select distinct markdown_sha256 from spec_documents where org_id = ${a}
    ) v where v is not null and length(v) >= 6`) as Array<{ v: string }>
  return [...new Set(rows.map((r) => r.v.toLowerCase()))]
}

/** Whether the text has the value. The fixtures number the names they make up: "a-secret-source-153" is not in "a-secret-source-1534". */
function has(text: string, value: string): boolean {
  if (!/-\d{1,6}$/.test(value)) return text.includes(value)
  for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) if (!/\d/.test(text.charAt(at + value.length))) return true
  return false
}

export function leaked(answer: Answer, values: readonly string[]): string[] {
  // A redirect's target is part of the answer too (the install callback, PLT-05).
  const text = `${answer.text}\n${answer.headers.get('location') ?? ''}`.toLowerCase()
  return values.filter((v) => has(text, v))
}

/** What a route's fixture made, and what A held then: its snapshot and the values that no answer may hold. */
interface Standing {
  s: FixtureSetup
  before: string
  values: readonly string[]
}

async function standingOf(ctx: TwoOrgContext, s: FixtureSetup): Promise<Standing> {
  return { s, before: await snapshotA(ctx), values: [...(await valuesOfA(ctx)), ...s.ids.map((id) => id.toLowerCase())] }
}

/**
 * What a route's fixture made, for several callers one after the other. `clean` says that the call before was refused and
 * left every row of A as it was: then what stands serves the next caller too. A fixture for each call made 13,000 of them
 * in a run, and with A the time of each snapshot grew: 43 minutes for 1,422 routes, which are 12 this way (#1119).
 */
function standingFor(fixture: IsolationFixture | undefined, ctx: TwoOrgContext): (clean: boolean) => Promise<Standing | null> {
  let standing: Standing | null = null
  return async (clean) => {
    if (clean && standing) return standing
    const s = await setupOf(fixture, ctx)
    return (standing = s && (await standingOf(ctx, s)))
  }
}

async function check(
  input: PassInput,
  label: string,
  who: Person | null | { bearer: string },
  route: AnyRouteDef,
  req: FixtureRequest,
  expected: number,
  { before, values }: Standing,
): Promise<string[]> {
  const { method, path, body } = requestFor(route, req)
  const answer = who && 'bearer' in who ? await input.app.call(null, method, path, body, { authorization: `Bearer ${who.bearer}` }) : await input.app.call(who, method, path, body)
  const problems: string[] = []
  if (answer.status !== expected) problems.push(`${route.id} [${label}]: ${method} ${path} answered ${answer.status}, expected ${expected} (${answer.text.slice(0, 200)})`)
  const found = leaked(answer, values)
  if (found.length > 0) problems.push(`${route.id} [${label}]: the answer holds A's ${found.slice(0, 3).join(', ')}`)
  if ((await snapshotA(input.ctx)) !== before) problems.push(`${route.id} [${label}]: a row of A changed`)
  return problems
}

async function setupOf(fixture: IsolationFixture | undefined, ctx: TwoOrgContext): Promise<FixtureSetup | null> {
  return fixture && typeof fixture.setup === 'function' ? fixture.setup(ctx) : null
}

/** B's members (every role) call every route with A's ids. */
export async function crossOrgPass(input: PassInput, roles: readonly OrgRole[] = ORG_ROLES): Promise<PassResult> {
  const problems: string[] = []
  let calls = 0
  for (const [id, route] of Object.entries(input.routes)) {
    if (!setupOfExists(input.fixtures[id])) continue
    const stand = standingFor(input.fixtures[id], input.ctx)
    let clean = true
    for (const role of roles) {
      const standing = (await stand(clean)) as Standing
      const { s } = standing
      const found = await check(input, `B ${role}`, input.ctx.members.B[role], route, s.input, s.expect ?? 404, standing)
      problems.push(...found)
      // a route that answers something else than "not found" may have used what the fixture made
      clean = found.length === 0 && s.expect === undefined
      calls++
    }
  }
  return { problems, calls }
}

/**
 * PLT-14: B's API tokens (a personal token of B's owner and an admin service token, each with every scope) call every
 * `session_or_token` route with A's ids, as B's people do in the cross-organisation pass: what B's owner would get
 * (404 for A's organisation), nothing of A in the answer, no row of A changed. Where no API token has the scope, 403 for any id.
 */
export async function tokenPass(input: PassInput, tokens: Record<string, string>): Promise<PassResult> {
  const problems: string[] = []
  let calls = 0
  for (const [id, route] of Object.entries(input.routes)) {
    if (route.auth !== 'session_or_token' || !setupOfExists(input.fixtures[id])) continue
    const stand = standingFor(input.fixtures[id], input.ctx)
    // CLI-2: a route that no API token has a scope for (threads.answer) refuses every token before it looks at an id
    const refusal = (route.scopes ?? []).some((scope) => (API_TOKEN_SCOPE_NAMES as readonly string[]).includes(scope)) ? 404 : 403
    let clean = true
    for (const [label, bearer] of Object.entries(tokens)) {
      const standing = (await stand(clean)) as Standing
      const { s } = standing
      const found = await check(input, `B ${label} token`, { bearer }, route, s.input, s.expect ?? refusal, standing)
      problems.push(...found)
      clean = found.length === 0 && s.expect === undefined
      calls++
    }
  }
  return { problems, calls }
}

function setupOfExists(f: IsolationFixture | undefined): boolean {
  return !!f && typeof f.setup === 'function'
}

/** B's owner calls each route that takes a resource id with B's organisation and A's resource id: 404, nothing of A. */
export async function mixedIdsPass(input: PassInput): Promise<PassResult> {
  const problems: string[] = []
  let calls = 0
  for (const [id, route] of Object.entries(input.routes)) {
    const s = await setupOf(input.fixtures[id], input.ctx)
    if (!s?.mixed) continue
    problems.push(...(await check(input, 'mixed ids, B owner', input.ctx.members.B.owner, route, s.mixed, 404, await standingOf(input.ctx, s))))
    calls++
  }
  return { problems, calls }
}

/** A request on the internal listener with the person's cookie (or none), as `WorldApp.call` does on the public one. */
async function internalCall(app: PassInput['app'], who: Pick<Person, 'cookie' | 'csrfToken'> | null, method: string, path: string, body: unknown): Promise<{ status: number; body: any; headers?: Headers }> {
  const headers: Record<string, string> = who ? { cookie: who.cookie, 'x-csrf-token': who.csrfToken } : {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await app.request(path, { listener: 'internal', method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
  const text = await res.text()
  try {
    return { status: res.status, body: text ? JSON.parse(text) : {} }
  } catch {
    return { status: res.status, body: {} }
  }
}

/** The code of a refusal. A company's directory reads SCIM's own form, which has the status and no code (modules/directory/scim.ts). */
const codeOf = (body: any): string | undefined => body?.error?.code ?? (body?.schemas?.[0] === 'urn:ietf:params:scim:api:messages:2.0:Error' && body.status === '401' ? 'unauthenticated' : undefined)

/**
 * Every route that is not public answers 401 `unauthenticated` without a cookie and with a revoked session's cookie (a
 * webhook whose fixture declares `signedOut`: that answer instead; a route whose setup declares `signedOutRedirect`:
 * that redirect).
 */
export async function signedOutPass(input: PassInput, revoked: Pick<Person, 'cookie' | 'csrfToken'>): Promise<PassResult> {
  const problems: string[] = []
  let calls = 0
  for (const [id, route] of Object.entries(input.routes)) {
    if (route.auth === 'public' || responseKind(route) === 'websocket') continue
    const fixture = input.fixtures[id]
    const s = await setupOf(fixture, input.ctx)
    // a webhook's own refusal of a call without its credential, when it is not 401 (the fixture says which)
    const signedOut = fixture && 'signedOut' in fixture ? fixture.signedOut : undefined
    const want = signedOut ? { status: signedOut.status, code: signedOut.code } : { status: 401, code: 'unauthenticated' }
    for (const [label, who] of [
      ['no cookie', null],
      ['revoked session', revoked],
    ] as const) {
      const { method, path, body } = requestFor(route, signedOut?.request ?? s?.input ?? {})
      // Runner and operator routes live on the internal listener (the public one answers 404): a cookie is neither a
      // runner credential nor the operator token.
      const answer = route.auth === 'runner' || route.auth === 'operator' ? await internalCall(input.app, who, method, path, body) : await input.app.call(who, method, path, body)
      calls++
      const redirect = s?.signedOutRedirect
      if (redirect) {
        if (answer.status !== redirect.status || answer.headers?.get('location') !== redirect.location) {
          problems.push(`${id} [${label}]: ${method} ${path} answered ${answer.status} ${answer.headers?.get('location') ?? ''}, expected ${redirect.status} ${redirect.location}`)
        }
      } else if (answer.status !== want.status || codeOf(answer.body) !== want.code) {
        problems.push(`${id} [${label}]: ${method} ${path} answered ${answer.status} ${codeOf(answer.body) ?? ''}, expected ${want.status} ${want.code}`)
      }
    }
  }
  return { problems, calls }
}

/**
 * What `authorize()` decides for `who` on the resource a route declares (null for a route without one): the grant
 * resolver of the resource's type answers, as in a request.
 */
async function grantDecision(input: PassInput, handler: unknown, req: FixtureRequest, who: Person, action: Action): Promise<Decision | null> {
  const authz = (handler as HandlerDef | undefined)?.authz
  if (!isOrgAuthz(authz) || !authz.resource) return null
  const resource = authz.resource({ params: req.params ?? {}, query: req.query ?? {}, body: req.body } as never)
  if (!resource) return null
  const orgId = input.ctx.orgA.id
  const principal = { kind: 'user', userId: who.userId, sessionId: who.sessionId } as Principal
  return input.ctx.world.t.db.withOrg(orgId, (tx) => input.ctx.world.deps.authorizer.check(tx, principal, action, { orgId, resource }), { userId: who.userId })
}

/** The action an organisation route asks about for `input` from `who` (null for routes that are not organisation routes). */
export function routeAction(handler: unknown, req: FixtureRequest, who: Person): Action | null {
  const authz = (handler as HandlerDef | undefined)?.authz
  if (!isOrgAuthz(authz)) return null
  const fakeCtx = { principal: { kind: 'user', userId: who.userId, sessionId: who.sessionId } } as unknown as RequestContext
  const action = typeof authz.action === 'function' ? authz.action({ params: req.params ?? {}, query: req.query ?? {}, body: req.body } as never, fakeCtx) : authz.action
  return isAction(action) ? action : null
}

async function deniedRowsOfA(ctx: TwoOrgContext, actorId: string, action: Action): Promise<number> {
  const [row] = await ctx.world.t.admin`
    select count(*)::int as n from audit_events
    where org_id = ${ctx.orgA.id} and actor_id = ${actorId} and action = 'authz.denied' and outcome = 'denied' and details->>'action' = ${action}`
  return (row as { n: number }).n
}

/** Nor is a place closed for somebody because the set-up of an earlier route made A go by what each person may read at the Git host (CTL-5). */
async function everybodyByTheList(ctx: TwoOrgContext): Promise<void> {
  const changed = await ctx.world.t.admin`update org_git_settings set repositories_by = 'list' where org_id = ${ctx.orgA.id} and repositories_by = 'person' returning org_id`
  if (changed.length > 0) await ctx.world.deps.rights.settle(ctx.orgA.id)
}

/** A's own members call each organisation route whose action their role does not have: 403, and nothing changes. */
export async function roleMatrixPass(input: PassInput): Promise<PassResult & { pairs: string[] }> {
  const problems: string[] = []
  const pairs: string[] = []
  let calls = 0
  for (const [id, route] of Object.entries(input.routes)) {
    if (route.scope !== 'org') continue
    // a role of the organisation's own that the set-up of an earlier route gave to somebody (CTL-3) is not what their role may do
    await input.ctx.world.t.admin`delete from org_role_grants where org_id = ${input.ctx.orgA.id}`
    await everybodyByTheList(input.ctx)
    const stand = standingFor(input.fixtures[id], input.ctx)
    let clean = true
    for (const role of ORG_ROLES) {
      const who = input.ctx.members.A[role]
      const standing = await stand(clean)
      if (!standing) continue
      // where a set-up let the Git host say what each person may read (CTL-5), the places of A's people close at their first call: no role decides that, and no route
      const byHost = await input.ctx.world.t.admin`delete from org_git_settings where org_id = ${input.ctx.orgA.id} and repositories_by = 'person' returning org_id`
      if (byHost.length > 0) standing.before = await snapshotA(input.ctx)
      const { s, before } = standing
      clean = true
      const action = routeAction(input.handlers[id], s.input, who)
      if (!action) {
        problems.push(`${id}: no declared action`)
        break
      }
      if (roleAllows(role, action)) continue
      const grant = await grantDecision(input, input.handlers[id], s.input, who, action)
      if (grant?.allow) continue
      const expected = grant ? grant.status : 403
      pairs.push(`${id}:${role}`)
      const deniedBefore = await deniedRowsOfA(input.ctx, who.userId, action)
      const { method, path, body } = requestFor(route, s.input)
      const answer = await input.app.call(who, method, path, body)
      calls++
      const found: string[] = []
      if (answer.status !== expected) found.push(`${id} [A ${role}, ${action}]: answered ${answer.status}, expected ${expected}`)
      if ((await snapshotA(input.ctx)) !== before) found.push(`${id} [A ${role}]: a row of A changed`)
      if ((await deniedRowsOfA(input.ctx, who.userId, action)) !== deniedBefore + 1) found.push(`${id} [A ${role}]: no authz.denied row in A's audit log`)
      problems.push(...found)
      clean = found.length === 0
    }
    // a role of their own (CTL-3) that a fixture gave to one of them ends with its route: it opens more than the role that is measured here
    await input.ctx.world.t.admin`delete from org_roles where org_id = ${input.ctx.orgA.id}`
  }
  return { problems, calls, pairs }
}

/** The ids of the routes whose handler lets a guest of the organisation in (`authz.guests`, SGN-2), sorted. */
export function guestRoutes(handlers: Record<string, unknown>): string[] {
  return Object.entries(handlers as Record<string, HandlerDef>)
    .filter(([, h]) => isOrgAuthz(h.authz) && h.authz.guests === true)
    .map(([id]) => id)
    .sort()
}

/**
 * SGN-2: a guest of A calls every route with A's ids. `give` runs before each call and hands them every document A has
 * by then, so a route that answers them does so because it lets guests in, and not because the ids were somebody
 * else's. Only the routes of `named` may; every other one answers what somebody of no organisation gets (404, or the
 * fixture's answer for a route about the caller's own data), tells nothing of A and changes nothing.
 */
export async function guestPass(input: PassInput, guest: Person, give: () => Promise<void>, named: ReadonlySet<string>): Promise<PassResult> {
  const problems: string[] = []
  let calls = 0
  for (const [id, route] of Object.entries(input.routes)) {
    if (named.has(id) || !setupOfExists(input.fixtures[id])) continue
    const s = (await setupOf(input.fixtures[id], input.ctx)) as FixtureSetup
    await give()
    problems.push(...(await check(input, 'guest of A', guest, route, s.input, s.expectOfNoOrg ?? s.expect ?? 404, await standingOf(input.ctx, s))))
    calls++
  }
  return { problems, calls }
}

/** Tables whose rows are no trace of what is outside somebody's part of a project: the part itself, who works there, and the project's states. */
const NOT_OUTSIDE = new Set(['spec_project_area_members', 'spec_project_area_features', 'spec_project_members', 'spec_work_item_statuses', 'org_guest_grants', 'guest_invitations'])
/** Columns that say what a row is about. */
const TELLING = ['id', 'title', 'name', 'slug', 'body', 'markdown', 'quote', 'question', 'reason', 'instruction']

/** What only the schema says, by the connection of a test's database: it is the same for each of the 2,500 routes, and asking each time took a third of the whole walk. */
const ofTheSchema = new WeakMap<object, Map<string, Promise<unknown>>>()
function onceFor<T>(ctx: TwoOrgContext, name: string, read: () => Promise<T>): Promise<T> {
  const { admin } = ctx.world.t
  const known = ofTheSchema.get(admin) ?? new Map<string, Promise<unknown>>()
  ofTheSchema.set(admin, known)
  if (!known.has(name)) known.set(name, read())
  return known.get(name) as Promise<T>
}

/** What the projects of A hold of which `supplierId` sees a part (null: all of them; what is the organisation's is everybody's), beside `own` (that part): ids, and the first words of what each row says. */
export async function outsideValuesOfA(ctx: TwoOrgContext, supplierId: string | null, own: ReadonlySet<string>): Promise<string[]> {
  const { admin } = ctx.world.t
  const columns = await onceFor(ctx, 'columns of projects', async () => (await admin`
    select c.table_name as "table", c.column_name as "column" from information_schema.columns c
    where c.table_schema = 'public' and c.column_name in (select jsonb_array_elements_text(${TELLING}::jsonb))
      and exists (select 1 from information_schema.columns p where p.table_schema = 'public' and p.table_name = c.table_name and p.column_name = 'project_id' and p.data_type = 'uuid')
      and exists (select 1 from information_schema.columns o where o.table_schema = 'public' and o.table_name = c.table_name and o.column_name = 'org_id')`) as Array<{ table: string; column: string }>)
  const parts = columns
    .filter((c) => !NOT_OUTSIDE.has(c.table))
    .map((c) => `select left(split_part(t.${c.column}::text, E'\\n', 1), 80) as v from ${c.table} t where t.org_id = '${ctx.orgA.id}' and t.project_id ${supplierId === null ? "in (select p.id from spec_projects p where p.kind <> 'org_knowledge')" : `in (select a.project_id from spec_project_area_members a where a.user_id = '${supplierId}')`}`)
  const rows = (await admin.unsafe(`select distinct lower(v) as v from (${parts.join(' union all ')}) x where v is not null and length(v) >= 8`)) as Array<{ v: string }>
  // "Requirements" is what most such documents are called, and a kind of document besides
  return rows.map((r) => r.v).filter((v) => !own.has(v) && !(SpecDocumentKindSchema.options as readonly string[]).includes(v))
}

export interface TouchedRow {
  table: string
  projectId: string
  /** The row as it was before or after the change, as JSON in lower case. */
  row: string
}

/** From now on, each row with a `project_id` that anybody writes, changes or deletes is written down; the answer reads those that came since it was last asked. */
export async function watchProjects(ctx: TwoOrgContext): Promise<() => Promise<TouchedRow[]>> {
  const { admin } = ctx.world.t
  await admin.unsafe(`
    create table test_touched (n bigserial primary key, at_table text not null, project_id uuid, row text not null);
    create function test_touch() returns trigger language plpgsql security definer as $$ begin
      if tg_op <> 'INSERT' then insert into test_touched (at_table, project_id, row) values (tg_table_name, old.project_id, lower(to_jsonb(old)::text)); end if;
      if tg_op <> 'DELETE' then insert into test_touched (at_table, project_id, row) values (tg_table_name, new.project_id, lower(to_jsonb(new)::text)); end if;
      return null;
    end $$;
    do $$ declare t regclass; begin
      for t in select c.oid from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'project_id' and a.atttypid = 'uuid'::regtype
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relispartition and c.relname <> 'test_touched'
      loop execute format('create trigger test_touch after insert or update or delete on %s for each row execute function test_touch()', t); end loop;
    end $$`)
  return async () => (await admin`with taken as (delete from test_touched returning n, at_table, project_id, row) select at_table as "table", project_id as "projectId", row from taken where project_id is not null order by n`) as TouchedRow[]
}

/** Rows of an organisation that are no trace of it for a guest who works in its projects: what is theirs, and what every project's pages say. */
const NOT_OF_THE_ORG = new Set(['org_slugs', 'org_guests', 'api_tokens', 'notifications', 'jobs', 'email_outbox', 'org_guest_reads', 'objects', 'knowledge_files', 'knowledge_chunks', 'knowledge_links'])

/** The tables without a `project_id` whose every row hangs on a row of a project all the same: comments, the versions of a file, … */
async function hangingOnProjects(ctx: TwoOrgContext): Promise<ReadonlySet<string>> {
  const rows = (await ctx.world.t.admin`
    with recursive of_a_project (oid) as (
      select c.oid from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
        and (c.relname = 'spec_projects' or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'project_id' and a.attnotnull))
      union
      select k.conrelid from pg_constraint k join of_a_project p on k.confrelid = p.oid
      where k.contype = 'f' and not exists (select 1 from pg_attribute a where a.attrelid = k.conrelid and a.attnum = any (k.conkey) and not a.attnotnull)
    )
    select distinct p.oid::regclass::text as name from of_a_project p`) as Array<{ name: string }>
  return new Set(rows.map((r) => r.name))
}

/**
 * SGN-10: what A holds that is not in a table of its projects: its people's addresses, connections, tokens, settings, workspaces, …
 * For a guest of all of its projects (`ofEveryProject`), without what hangs on one of them.
 */
export async function orgValuesOfA(ctx: TwoOrgContext, guestId: string, ofEveryProject = false): Promise<string[]> {
  const { admin } = ctx.world.t
  const theirs = ofEveryProject ? await onceFor(ctx, 'hanging on projects', () => hangingOnProjects(ctx)) : new Set<string>()
  const columns = await onceFor(ctx, 'columns of the organisation', async () => (await admin`
    select c.table_name as "table", c.column_name as "column" from information_schema.columns c
    where c.table_schema = 'public' and c.column_name in (select jsonb_array_elements_text(${[...TELLING, 'email', 'label', 'login', 'domain']}::jsonb))
      and not exists (select 1 from information_schema.columns p where p.table_schema = 'public' and p.table_name = c.table_name and p.column_name = 'project_id')
      and exists (select 1 from information_schema.columns o where o.table_schema = 'public' and o.table_name = c.table_name and o.column_name = 'org_id')`) as Array<{ table: string; column: string }>)
  const parts = columns
    .filter((c) => !NOT_OF_THE_ORG.has(c.table) && !theirs.has(c.table))
    .map((c) => `select left(split_part(t.${c.column}::text, E'\\n', 1), 80) as v from ${c.table} t where t.org_id = '${ctx.orgA.id}'`)
  const people = `select u.primary_email::text from users u join memberships m on m.user_id = u.id where m.org_id = '${ctx.orgA.id}' and u.id <> '${guestId}'`
  const rows = (await admin.unsafe(`select distinct lower(v) as v from (${[...parts, people].join(' union all ')}) x where v is not null and length(v) >= 8`)) as Array<{ v: string }>
  return rows.map((r) => r.v)
}

/** The type of the resource a route of an organisation asks about, for this request; null when it asks about none. */
function resourceTypeOf(handler: unknown, req: FixtureRequest): string | null {
  const authz = (handler as HandlerDef | undefined)?.authz
  if (!isOrgAuthz(authz) || !authz.resource) return null
  return authz.resource({ params: req.params ?? {}, query: req.query ?? {}, body: req.body } as never)?.type ?? null
}

/** Resources that are not of a project: a role on a part of one says nothing about them. */
const NOT_OF_A_PROJECT = new Set(['workspace', 'knowledge_org', 'knowledge_connection'])

/**
 * SGN-7: a supplier, who has a role on one new feature of each project of A, calls every route of the organisation with A's ids.
 * `give` runs before each call. A route of a project that is not in `open` answers 404, as to a member without a role; an open one
 * answers whatever it likes that says nothing of the rest of the project. No answer is an error of the service.
 *
 * SGN-10: a guest with a role on whole projects walks the same way, with two differences (`guest`): the routes that are no project's
 * are closed to them too, and what an answer must not say is what `guest` returns.
 *
 * A colleague of another team (`colleague`) is a member with a role on projects of their own and none on these: the routes that are no
 * project's answer them as they answer everybody, and none of them may say what `colleague` returns. It gets what the route's fixture
 * just made and may return that with what it knows from before: what an answer tells of is looked up again, with null for all of now.
 */
export async function areaPass(input: PassInput, supplier: Person, give: () => Promise<ReadonlySet<string>>, open: ReadonlySet<string>, guest?: () => Promise<string[]>, colleague?: (made: readonly string[] | null) => Promise<string[]>): Promise<PassResult & { closed: number; answered: string[] }> {
  const problems: string[] = []
  const answered: string[] = []
  let calls = 0
  let closed = 0
  for (const [id, route] of Object.entries(input.routes)) {
    if (route.scope !== 'org') continue
    const s = await setupOf(input.fixtures[id], input.ctx)
    if (!s) continue
    const own = await give()
    const outside = colleague ? await colleague(s.ids) : guest ? await guest() : await outsideValuesOfA(input.ctx, supplier.userId, own)
    const before = await snapshotA(input.ctx)
    const { method, path, body } = requestFor(route, s.input)
    const answer = await input.app.call(supplier, method, path, body)
    calls++
    const type = resourceTypeOf(input.handlers[id], s.input)
    // what the request itself said is no news to them
    const said = `${path}\n${JSON.stringify(body ?? null)}`.toLowerCase()
    let found = leaked(answer, outside).filter((v) => !said.includes(v))
    if (colleague && found.length > 0) found = leaked(answer, await colleague(null)).filter((v) => !said.includes(v))
    const at = `${id}: ${method} ${path}`
    if (answer.status >= 500 && answer.body?.error?.code === 'internal') problems.push(`${at} answered ${answer.status} (${answer.text.slice(0, 160)})`)
    if (found.length > 0) problems.push(`${at} tells of ${found.slice(0, 3).join(', ')}`)
    if ((guest || (type !== null && !NOT_OF_A_PROJECT.has(type))) && !open.has(id)) {
      closed++
      if (answer.status !== 404) problems.push(`${at} [${type ?? 'org'}] answered ${answer.status}, expected 404 (${answer.text.slice(0, 160)})`)
      if ((await snapshotA(input.ctx)) !== before) problems.push(`${at}: a row of A changed`)
    } else if (answer.status < 300) answered.push(id)
  }
  return { problems, calls, closed, answered }
}
