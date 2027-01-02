/**
 * DSI-2: the `specs.standards.*` routes (`packages/platform-client/src/schemas/specs-standards.ts`): which knowledge
 * files are the company's standards, their rules and who owns them, what a design does with each rule, and a project's
 * exceptions. What they do is in rules.ts, checks.ts and exceptions.ts.
 *
 * Every member reads the rules, as every member reads the organisation's knowledge files; Owners and Admins of the
 * organisation change them. The overview shows a rule's owner their own rules, and designs only of projects the caller
 * may open: the others are counted. Changes write audit rows of their own (`audit.ts`), with ids only.
 */
import type { OrgTx } from '@nexgile/db'
import {
  STANDARDS_API_LIMITS,
  type DesignStandards,
  type DesignStandardRow,
  type ProjectStandards,
  type SPECS_STANDARDS_ROUTES,
  type Standards,
  type StandardsDueDesign,
  type StandardsFileProblem,
  type StandardsOverview,
  type StandardsSettingsBody,
  type UpdateStandardRuleBody,
} from '@nexgile/platform-client'
import type { StandardVerdict } from '@nexgile/spec-model/standards'
import { orgScope } from '../authz/authorize.ts'
import type { Who } from '../authz/own-roles.ts'
import { memberAllows } from '../authz/policy.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { requireUnchanged } from '../http/unchanged.ts'
import { isShared } from '../knowledge/shared/rule.ts'
import { defaultHasNoPrice } from '../modules/ai-settings/model-words.ts'
import { agentJobsEnvOf } from '../specs/agent-jobs/env.ts'
import { configuredAgentJobsEnv, type AgentJobsEnv } from '../specs/agent-jobs/service.ts'
import { allowedSpecsActions, findLiveProject, viewableProjectCondition } from '../specs/authz.ts'
import { actorOf, documentResource, projectResource, READS, traceProject, WRITES } from '../specs/http.ts'
import type { SpecsChangeActor } from '../specs/store.ts'
import { recordInProject } from './activity.ts'
import { audit, standardsEnv, type StandardsEnv } from './audit.ts'
import { checkCapUsd, CHECKS_PER_HOUR, CURRENT, findDesign, registerStandardsCheckKind, standardsSpendToday, startCheck, type DesignRow } from './checks.ts'
import { askException, COVERS, decideException, exceptionJson, exceptionsOverview, mayDecideFor, projectExceptions, readException, requireException, utcDayOf, withdrawException, type Reader } from './exceptions.ts'
import { DESIGN_TITLE, FOR_PROJECT, FROM_RULES, invalid, lockStandards, person, readStandardsFile, RULE_COLUMNS, RULE_ORDER, ruleRef, standardsSettings, type RuleColumns } from './rules.ts'

type R = typeof SPECS_STANDARDS_ROUTES
const L = STANDARDS_API_LIMITS
const manages = (who: Who): boolean => memberAllows(who, 'org.update')

/** A text array as one parameter. */
const textArray = (tx: OrgTx, values: readonly string[]) => tx.fragment`array(select jsonb_array_elements_text(${JSON.stringify(values)}::text::jsonb))`

async function requireMember(tx: OrgTx, userId: string): Promise<void> {
  const [row] = await tx.named('standards.member')<{ one: number }>`select 1 as one from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
  if (!row) throw new ApiError('not_org_member')
}

// ── the organisation's standards ────────────────────────────────────────────

/** Designs that break each rule now (their exceptions left out), and the exceptions that count, by rule. */
async function countsOfRules(tx: OrgTx, today: string): Promise<{ broken: Map<string, number>; exceptions: Map<string, number> }> {
  const broken = await tx.named('standards.broken_counts')<{ ruleId: string; n: number }>`
    select x.rule_id as "ruleId", count(*)::int as n
    from design_standard_results x
    join spec_documents d on d.org_id = x.org_id and d.id = x.document_id and d.deleted_at is null
    join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null
    left join specs sp on sp.org_id = d.org_id and sp.id = d.spec_id
    join design_standard_rules r on r.org_id = x.org_id and r.id = x.rule_id
    where x.org_id = ${tx.orgId} and x.verdict = 'breaks' and (d.spec_id is null or sp.deleted_at is null) and ${FOR_PROJECT(tx)}
      and not exists (select 1 from design_standard_exceptions e where e.org_id = x.org_id and e.rule_id = x.rule_id and e.project_id = d.project_id and (e.document_id is null or e.document_id = d.id) and ${COVERS(tx, today)})
    group by x.rule_id`
  const exceptions = await tx.named('standards.exception_counts')<{ ruleId: string; n: number }>`
    select e.rule_id as "ruleId", count(*)::int as n from design_standard_exceptions e
    join spec_projects p on p.org_id = e.org_id and p.id = e.project_id and p.archived_at is null
    where e.org_id = ${tx.orgId} and ${COVERS(tx, today)} group by e.rule_id`
  return { broken: new Map(broken.map((b) => [b.ruleId, b.n])), exceptions: new Map(exceptions.map((e) => [e.ruleId, e.n])) }
}

async function standardsJson(tx: OrgTx, who: Who, now: number): Promise<Standards> {
  const settings = await standardsSettings(tx)
  const files = await tx.named('standards.files')<{ id: string; fileId: string; name: string; status: 'reading' | 'ready' | 'unreadable'; ownerId: string | null; ownerName: string | null; problems: StandardsFileProblem[]; readAt: Date | null }>`
    select s.id, s.file_id as "fileId", f.name, s.status, u.id as "ownerId", u.display_name as "ownerName", s.problems, s.read_at as "readAt"
    from design_standards s
    join knowledge_files f on f.org_id = s.org_id and f.id = s.file_id and f.project_id is null and f.status <> 'deleted'
    left join memberships m on m.org_id = s.org_id and m.user_id = s.owner_id
    left join users u on u.id = m.user_id
    where s.org_id = ${tx.orgId} order by f.name, s.id`
  const rules = files.length === 0 ? [] : await tx.named('standards.rules')<RuleColumns & { standardId: string; kinds: string[]; ownOwner: boolean; changedAt: Date }>`
    select ${RULE_COLUMNS(tx)}, s.id as "standardId", r.kinds, rm.user_id is not null as "ownOwner", r.changed_at as "changedAt" from ${FROM_RULES(tx)}
    where r.org_id = ${tx.orgId} and r.retired_at is null order by ${RULE_ORDER(tx)}`
  const counts = files.length === 0 ? null : await countsOfRules(tx, utcDayOf(now))
  return {
    enabled: settings.enabled,
    dailyCostUsd: settings.dailyCostUsd,
    kinds: settings.kinds,
    version: settings.version,
    mayManage: manages(who),
    files: files.map((f) => ({
      id: f.id,
      fileId: f.fileId,
      name: f.name,
      status: f.status,
      owner: person(f.ownerId, f.ownerName),
      problems: f.problems,
      readAt: f.readAt?.toISOString() ?? null,
      rules: rules
        .filter((r) => r.standardId === f.id)
        .map((r) => ({ ...ruleRef(r), kinds: r.kinds, ownOwner: r.ownOwner, changedAt: r.changedAt.toISOString(), broken: counts?.broken.get(r.ruleId) ?? 0, exceptions: counts?.exceptions.get(r.ruleId) ?? 0 })),
    })),
  }
}

async function saveSettings(tx: OrgTx, env: StandardsEnv, actor: SpecsChangeActor, body: StandardsSettingsBody): Promise<void> {
  await lockStandards(tx)
  const before = await standardsSettings(tx)
  if (before.version !== body.version) throw new ApiError('version_conflict', undefined, { details: { version: before.version } })
  const gone = before.kinds.filter((k) => !body.kinds.includes(k))
  if (gone.length > 0) {
    // a rule for that kind only would be for every project without it: the person decides about each first
    const used = await tx.named('standards.kinds_used')<{ kind: string }>`
      select k as kind from unnest(${textArray(tx, gone)}) as k
      where exists (select 1 from design_standard_rules r where r.org_id = ${tx.orgId} and r.retired_at is null and k = any(r.kinds)) or exists (select 1 from spec_projects p where p.org_id = ${tx.orgId} and k = any(p.standards_kinds))`
    if (used.length > 0) throw new ApiError('conflict', 'A kind of project that rules or projects have cannot be taken away.', { details: { reason: 'kind_in_use', kinds: used.map((u) => u.kind) } })
  }
  const at = new Date(env.now())
  const enabledAt = body.enabled ? (before.enabled ? before.enabledAt : at) : before.enabledAt
  await tx.named('standards.settings_save')`
    insert into design_standard_settings (org_id, enabled, enabled_at, daily_cost_usd, kinds, version, updated_by, updated_at)
    values (${tx.orgId}, ${body.enabled}, ${enabledAt}, ${body.dailyCostUsd}, ${textArray(tx, body.kinds)}, 1, ${actor.userId}, ${at})
    on conflict (org_id) do update set enabled = excluded.enabled, enabled_at = excluded.enabled_at, daily_cost_usd = excluded.daily_cost_usd, kinds = excluded.kinds,
      version = design_standard_settings.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  await audit(tx, env, actor, 'specs.standards.settings_changed', tx.orgId, { enabled: body.enabled, dailyCostUsd: body.dailyCostUsd, kinds: body.kinds.length })
}

async function addFile(tx: OrgTx, env: StandardsEnv, actor: SpecsChangeActor, fileId: string, ownerId: string): Promise<void> {
  await lockStandards(tx)
  await requireMember(tx, ownerId)
  const [file] = await tx.named('standards.add_file')<{ marked: boolean; restricted: boolean }>`
    select exists (select 1 from design_standards s where s.org_id = f.org_id and s.file_id = f.id) as marked, f.access_state <> 'open' or ${isShared(tx)} as restricted
    from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${fileId} and f.project_id is null and f.status <> 'deleted'`
  if (!file) throw invalid('body.fileId', "is not a knowledge file of the organisation")
  // SRC-6: every project reads the rules
  if (file.restricted) throw new ApiError('conflict', 'Not everyone in the organisation may read this file, and everyone reads its rules.', { details: { reason: 'file_restricted' } })
  if (file.marked) throw new ApiError('conflict', 'This file is one of the standards already.', { details: { reason: 'already_added' } })
  const [count] = await tx.readFilesAs('platform', () => tx.named('standards.files_count')<{ n: number }>`
    select count(*)::int as n from design_standards s join knowledge_files f on f.org_id = s.org_id and f.id = s.file_id and f.status <> 'deleted' where s.org_id = ${tx.orgId}`)
  if ((count?.n ?? 0) >= L.files) throw new ApiError('limit_reached', `At most ${L.files} files can be standards.`, { details: { limit: 'standards_files', max: L.files } })
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await tx.named('standards.file_insert')`
    insert into design_standards (id, org_id, file_id, owner_id, created_by, created_at) values (${id}, ${tx.orgId}, ${fileId}, ${ownerId}, ${actor.userId}, ${at})`
  await readStandardsFile(tx, id, at)
  await audit(tx, env, actor, 'specs.standards.file_added', id, { standardId: id, fileId, ownerId })
}

async function changeOwner(tx: OrgTx, env: StandardsEnv, actor: SpecsChangeActor, standardId: string, ownerId: string): Promise<void> {
  const [row] = await tx.named('standards.owner_of')<{ fileId: string }>`select file_id as "fileId" from design_standards where org_id = ${tx.orgId} and id = ${standardId}`
  if (!row) throw new ApiError('not_found')
  await requireMember(tx, ownerId)
  await tx.named('standards.owner_save')`update design_standards set owner_id = ${ownerId} where org_id = ${tx.orgId} and id = ${standardId}`
  await audit(tx, env, actor, 'specs.standards.owner_changed', standardId, { standardId, fileId: row.fileId, ownerId })
}

async function removeFile(tx: OrgTx, env: StandardsEnv, actor: SpecsChangeActor, standardId: string): Promise<void> {
  await lockStandards(tx)
  const [row] = await tx.named('standards.file_delete')<{ fileId: string }>`delete from design_standards where org_id = ${tx.orgId} and id = ${standardId} returning file_id as "fileId"`
  if (!row) throw new ApiError('not_found')
  await audit(tx, env, actor, 'specs.standards.file_removed', standardId, { standardId, fileId: row.fileId })
}

async function changeRule(tx: OrgTx, env: StandardsEnv, actor: SpecsChangeActor, ruleId: string, body: UpdateStandardRuleBody): Promise<void> {
  await lockStandards(tx)
  const [rule] = await tx.named('standards.rule_lock')<{ standardId: string; fileId: string; kinds: string[] }>`
    select standard_id as "standardId", kinds, (select s.file_id from design_standards s where s.org_id = ${tx.orgId} and s.id = standard_id) as "fileId" from design_standard_rules where org_id = ${tx.orgId} and id = ${ruleId} and retired_at is null for update`
  if (!rule) throw new ApiError('not_found')
  if (body.kinds) requireUnchanged(body.expected, { kinds: rule.kinds })
  if (body.ownerId) await requireMember(tx, body.ownerId)
  if (body.kinds) {
    const { kinds } = await standardsSettings(tx)
    if (body.kinds.some((k) => !kinds.includes(k))) throw invalid('body.kinds', "names a kind that is not one of the organisation's")
  }
  // the words did not change, so results stay: a rule for fewer projects only leaves the lists of the others
  await tx.named('standards.rule_save')`
    update design_standard_rules set
      level = ${body.level ?? tx.fragment`level`}, level_set = level_set or ${body.level !== undefined},
      kinds = ${body.kinds ? textArray(tx, [...new Set(body.kinds)]) : tx.fragment`kinds`},
      owner_id = ${body.ownerId === undefined ? tx.fragment`owner_id` : body.ownerId}
    where org_id = ${tx.orgId} and id = ${ruleId}`
  await audit(tx, env, actor, 'specs.standards.rule_changed', rule.standardId, {
    standardId: rule.standardId,
    fileId: rule.fileId,
    ruleId,
    ...(body.level ? { level: body.level } : {}),
    ...(body.kinds ? { kinds: body.kinds.length } : {}),
    ...(body.ownerId !== undefined ? { ownerId: body.ownerId } : {}),
  })
}

// ── the overview ────────────────────────────────────────────────────────────

async function overviewJson(tx: OrgTx, reader: Reader & { who: Who }, jobs: AgentJobsEnv): Promise<StandardsOverview> {
  const settings = await standardsSettings(tx)
  const all = manages(reader.who)
  const mine = all ? tx.fragment`true` : tx.fragment`ow.id = ${reader.userId}`
  const rules = await tx.named('standards.overview_rules')<RuleColumns>`select ${RULE_COLUMNS(tx)} from ${FROM_RULES(tx)} where r.org_id = ${tx.orgId} and r.retired_at is null and ${mine} order by ${RULE_ORDER(tx)}`
  const spent = all ? await standardsSpendToday(tx, reader.now) : 0
  const base = {
    spentTodayUsd: all ? spent : null,
    limitReached: all && settings.enabled && checkCapUsd(jobs, settings.dailyCostUsd, spent) === null,
    ...(all && (await defaultHasNoPrice(tx)) ? { withoutPrice: true } : {}),
  }
  if (rules.length === 0 && !all) return { view: 'none', mostBroken: [], requests: [], ending: [], again: [], againMore: 0, ...base }
  const counts = await countsOfRules(tx, utcDayOf(reader.now))
  const mostBroken = rules
    .map((r) => ({ rule: ruleRef(r), designs: counts.broken.get(r.ruleId) ?? 0, exceptions: counts.exceptions.get(r.ruleId) ?? 0 }))
    .filter((r) => r.designs > 0)
    .sort((a, b) => b.designs - a.designs)
  const { requests, ending, more: left } = await exceptionsOverview(tx, reader)
  const { again, more } = settings.enabled ? await lookAgain(tx, reader, mine) : { again: [], more: 0 }
  return { view: all ? 'all' : 'own', mostBroken: mostBroken.slice(0, L.overviewRows), requests: requests.map((e) => exceptionJson(e, reader)), ending: ending.map((e) => exceptionJson(e, reader)), again, againMore: more, more: { mostBroken: Math.max(0, mostBroken.length - L.overviewRows), ...left }, ...base }
}

/** Designs that were checked before and have a rule that is new or has new words since. */
async function lookAgain(tx: OrgTx, reader: { userId: string; who: Who }, mine: ReturnType<OrgTx['fragment']>): Promise<{ again: StandardsDueDesign[]; more: number }> {
  interface Row extends Omit<StandardsDueDesign, 'document' | 'project' | 'rules'> {
    id: string
    title: string
    kind: 'design' | 'system_design'
    name: string | null
    key: string
    projectName: string
    visible: boolean
    rules: Array<{ id: string; standard: string; number: string }>
  }
  const rows = await tx.named('standards.look_again')<Row>`
    select d.id, ${DESIGN_TITLE(tx)} as title, d.kind, d.name, p.key, p.name as "projectName", ds.slug as "specSlug", coalesce(${viewableProjectCondition(tx, reader.who)}, false) as visible,
      jsonb_agg(jsonb_build_object('id', r.id, 'standard', f.name, 'number', r.number) order by ${RULE_ORDER(tx)}) as rules,
      exists (select 1 from design_standard_checks c where c.org_id = d.org_id and c.document_id = d.id and c.status = 'running') as running
    from spec_documents d
    join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null and p.kind not in ('org_knowledge', 'private')
    left join spec_project_members pm on pm.org_id = d.org_id and pm.project_id = p.id and pm.user_id = ${reader.userId}
    left join specs ds on ds.org_id = d.org_id and ds.id = d.spec_id
    join ${FROM_RULES(tx)} on r.org_id = d.org_id
    left join design_standard_results x on x.org_id = d.org_id and x.document_id = d.id and x.rule_id = r.id
    where d.org_id = ${tx.orgId} and d.kind in ('design', 'system_design') and d.deleted_at is null and (d.spec_id is null or ds.deleted_at is null)
      and exists (select 1 from design_standard_results b where b.org_id = d.org_id and b.document_id = d.id)
      and ${FOR_PROJECT(tx)} and (x.rule_id is null or x.rule_revision <> r.revision) and ${mine}
    group by d.id, p.id, pm.role, ds.slug, ds.title
    order by d.updated_at desc, d.id`
  const seen = rows.filter((r) => r.visible).slice(0, L.overviewRows)
  return {
    again: seen.map((r) => ({ document: { id: r.id, title: r.title, kind: r.kind, name: r.name }, project: { key: r.key, name: r.projectName }, specSlug: r.specSlug, rules: r.rules, running: r.running })),
    more: rows.length - seen.length,
  }
}

// ── a design ────────────────────────────────────────────────────────────────

interface DesignRuleRow extends RuleColumns {
  verdict: StandardVerdict | null
  passage: string | null
  why: string | null
  doubt: DesignStandardRow['doubt']
  current: boolean
  checkedAt: Date | null
  threadId: string | null
  exceptionId: string | null
  exceptionUntil: string | null
  exceptionForProject: boolean | null
  requested: boolean
}

async function designJson(tx: OrgTx, design: DesignRow, userId: string, now: number): Promise<DesignStandards> {
  const settings = await standardsSettings(tx)
  const project = await findLiveProject(tx, design.projectId)
  const allowed = project ? (await allowedSpecsActions(tx, { userId }, project)).allowed : []
  const none = { breaksMust: 0, breaksShould: 0, excepted: 0, unclear: 0, keeps: 0, notApplicable: 0, unchecked: 0 }
  const mayAsk = allowed.includes('document.edit')
  if (!settings.enabled) return { state: 'off', reason: null, checkedAt: null, mayCheck: false, mayAsk: false, rows: [], counts: none }
  const today = utcDayOf(now)
  const rows = await tx.named('standards.design_rules')<DesignRuleRow>`
    select ${RULE_COLUMNS(tx)}, x.verdict, x.passage, x.why, x.doubt, coalesce(${CURRENT(tx)}, false) as current, x.checked_at as "checkedAt", x.thread_id as "threadId",
      ex.id as "exceptionId", to_char(ex.until, 'YYYY-MM-DD') as "exceptionUntil", ex.document_id is null as "exceptionForProject",
      exists (select 1 from design_standard_exceptions q where q.org_id = d.org_id and q.rule_id = r.id and q.project_id = d.project_id and (q.document_id is null or q.document_id = d.id) and q.state = 'requested') as requested
    from spec_documents d
    join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    join ${FROM_RULES(tx)} on r.org_id = d.org_id
    left join design_standard_results x on x.org_id = d.org_id and x.document_id = d.id and x.rule_id = r.id
    left join lateral (
      select e.id, e.until, e.document_id from design_standard_exceptions e
      where e.org_id = d.org_id and e.rule_id = r.id and e.project_id = d.project_id and (e.document_id is null or e.document_id = d.id) and ${COVERS(tx, today)} order by e.until desc limit 1) ex on true
    where d.org_id = ${tx.orgId} and d.id = ${design.id} and ${FOR_PROJECT(tx)}
    order by ${RULE_ORDER(tx)}`
  const [last] = await tx.named('standards.last_check')<{ status: 'running' | 'done' | 'failed'; reason: string | null; dead: boolean }>`
    select c.status, coalesce(c.reason, j.error_code, j.status) as reason, c.status = 'running' and (j.id is null or j.finished_at is not null) as dead
    from design_standard_checks c left join agent_jobs j on j.org_id = c.org_id and j.id = c.job_id
    where c.org_id = ${tx.orgId} and c.document_id = ${design.id} order by c.created_at desc, c.id desc limit 1`
  const counts = { ...none }
  for (const r of rows) {
    if (!r.verdict) counts.unchecked++
    else if (r.verdict === 'breaks' && r.exceptionId) counts.excepted++
    else if (r.verdict === 'breaks') counts[r.level === 'must' ? 'breaksMust' : 'breaksShould']++
    else if (r.verdict === 'unclear') counts.unclear++
    else counts[r.verdict === 'keeps' ? 'keeps' : 'notApplicable']++
  }
  const asked = rows.filter((r) => r.checkedAt)
  const complete = rows.every((r) => r.current)
  const failed = !complete && (last?.status === 'failed' || (last?.dead ?? false))
  const state: DesignStandards['state'] =
    rows.length === 0 ? 'no_rules' : last?.status === 'running' && !last.dead ? 'running' : failed ? 'failed' : complete ? 'checked' : asked.length === 0 ? 'unchecked' : 'outdated'
  return {
    state,
    reason: state === 'failed' ? (last?.reason ?? null) : null,
    checkedAt: asked.length > 0 ? new Date(Math.max(...asked.map((r) => r.checkedAt!.getTime()))).toISOString() : null,
    mayCheck: rows.length > 0 && allowed.includes('document.comment'),
    mayAsk,
    counts,
    rows: rows.map((r) => ({
      rule: ruleRef(r),
      verdict: r.verdict,
      passage: r.passage,
      why: r.why,
      doubt: r.doubt,
      outdated: r.verdict !== null && !r.current,
      checkedAt: r.checkedAt?.toISOString() ?? null,
      threadId: r.threadId,
      exception: r.exceptionId ? { id: r.exceptionId, until: r.exceptionUntil!, forProject: r.exceptionForProject ?? false } : null,
      requested: r.requested,
    })),
  }
}

// ── a project ───────────────────────────────────────────────────────────────

async function projectKinds(tx: OrgTx, projectId: string): Promise<string[]> {
  const [row] = await tx.named('standards.project_kinds')<{ kinds: string[] }>`select standards_kinds as kinds from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return row?.kinds ?? []
}

async function projectJson(tx: OrgTx, projectId: string, reader: Reader): Promise<ProjectStandards> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { allowed } = await allowedSpecsActions(tx, { userId: reader.userId }, project)
  const settings = await standardsSettings(tx)
  const rules = await tx.named('standards.project_rules')<RuleColumns>`
    select ${RULE_COLUMNS(tx)} from ${FROM_RULES(tx)} join spec_projects p on p.org_id = r.org_id and p.id = ${projectId} where r.org_id = ${tx.orgId} and ${FOR_PROJECT(tx)} order by ${RULE_ORDER(tx)}`
  const exceptions = await projectExceptions(tx, projectId, utcDayOf(reader.now))
  const manage = allowed.includes('project.manage')
  const who: Reader = { ...reader, adminOf: new Set(manage ? [projectId] : []) }
  return {
    enabled: settings.enabled,
    allKinds: settings.kinds,
    kinds: await projectKinds(tx, projectId),
    mayChangeKinds: manage,
    mayAsk: allowed.includes('document.edit'),
    rules: rules.map(ruleRef),
    exceptions: exceptions.map((e) => exceptionJson(e, who)),
  }
}

async function setKinds(tx: OrgTx, env: StandardsEnv, actor: SpecsChangeActor, projectId: string, kinds: readonly string[], expected?: readonly string[]): Promise<void> {
  await lockStandards(tx)
  requireUnchanged(expected, await projectKinds(tx, projectId))
  const settings = await standardsSettings(tx)
  if (kinds.some((k) => !settings.kinds.includes(k))) throw invalid('body.kinds', "names a kind that is not one of the organisation's")
  const wanted = settings.kinds.filter((k) => kinds.includes(k))
  await tx.named('standards.project_kinds_save')`update spec_projects set standards_kinds = ${textArray(tx, wanted)} where org_id = ${tx.orgId} and id = ${projectId}`
  await recordInProject(tx, env, actor, 'specs.standards.project_kinds_changed', { projectId }, projectId, { projectId, kinds: wanted.length })
}

// ── handlers ────────────────────────────────────────────────────────────────

const OWN_AUDIT = 'the standards write their own audit rows (specs.standards.*) in the transaction of each change'

export function standardsHandlers(deps: AppDeps): Handlers<R> {
  registerStandardsCheckKind()
  const env = standardsEnv(deps)
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  let own: AgentJobsEnv | null = null
  const jobs = (): AgentJobsEnv => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps))
  const read = { action: 'org.read', orgFrom: 'params.orgId' } as const
  const manage = { action: 'org.update', orgFrom: 'params.orgId' } as const
  const readerOf = (ctx: Parameters<typeof orgScope>[0]) => ({ userId: actorOf(ctx).userId, who: orgScope(ctx).standing, now: deps.now() })
  const all = (ctx: Parameters<typeof orgScope>[0]) => standardsJson(orgScope(ctx).tx, orgScope(ctx).standing, deps.now())
  const design = async (tx: OrgTx, documentId: string): Promise<DesignRow> => {
    const row = await findDesign(tx, documentId)
    if (!row) throw new ApiError('not_found', 'This document is not a design.')
    return row
  }
  return {
    'specs.standards.get': { authz: read, rateLimit: READS, audit: null, handle: (ctx) => all(ctx) },
    'specs.standards.settings': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        await saveSettings(orgScope(ctx).tx, env, actorOf(ctx), body)
        return all(ctx)
      },
    },
    'specs.standards.add': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const actor = actorOf(ctx)
        await addFile(orgScope(ctx).tx, env, actor, body.fileId, body.ownerId ?? actor.userId)
        return all(ctx)
      },
    },
    'specs.standards.update': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await changeOwner(orgScope(ctx).tx, env, actorOf(ctx), params.standardId, body.ownerId)
        return all(ctx)
      },
    },
    'specs.standards.remove': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await removeFile(orgScope(ctx).tx, env, actorOf(ctx), params.standardId)
        return undefined
      },
    },
    'specs.standards.updateRule': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await changeRule(orgScope(ctx).tx, env, actorOf(ctx), params.ruleId, body)
        return all(ctx)
      },
    },
    'specs.standards.overview': { authz: read, rateLimit: READS, audit: null, handle: (ctx) => overviewJson(orgScope(ctx).tx, readerOf(ctx), jobs()) },
    'specs.standards.design': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await design(tx, params.documentId)
        traceProject(ctx, row.projectId)
        return designJson(tx, row, actorOf(ctx).userId, deps.now())
      },
    },
    'specs.standards.check': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: [WRITES, { key: 'user', limit: CHECKS_PER_HOUR, windowSeconds: 3600 }],
      audit: { none: 'the agent job of the check writes its own audit row (specs.agent_job.requested)' },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await design(tx, params.documentId)
        traceProject(ctx, row.projectId)
        if (!row.markdown.trim()) throw new ApiError('conflict', 'This design is empty.', { details: { reason: 'empty_design' } })
        await startCheck(jobs(), tx, { design: row, cause: 'person', requestedBy: actorOf(ctx).userId })
        return designJson(tx, row, actorOf(ctx).userId, deps.now())
      },
    },
    'specs.standards.project': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => projectJson(orgScope(ctx).tx, params.projectId, readerOf(ctx)),
    },
    'specs.standards.setKinds': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await setKinds(tx, env, actorOf(ctx), params.projectId, body.kinds, body.expected)
        return projectJson(tx, params.projectId, readerOf(ctx))
      },
    },
    'specs.standards.ask': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const id = await askException(tx, env, actorOf(ctx), params.projectId, body)
        return exceptionJson(await requireException(tx, id), readerOf(ctx))
      },
    },
    'specs.standards.decide': {
      authz: read,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx, standing } = orgScope(ctx)
        // somebody who neither owns the rule nor sees the project learns nothing of the request
        const seen = await readException(tx, params.exceptionId)
        if (!seen) throw new ApiError('not_found')
        const actor = actorOf(ctx)
        if (!mayDecideFor(seen.ownerId, actor.userId, standing)) {
          const project = await findLiveProject(tx, seen.projectId)
          if (!project || !(await allowedSpecsActions(tx, actor, project)).allowed.includes('project.view')) throw new ApiError('not_found')
        }
        await decideException(tx, env, actor, standing, params.exceptionId, body)
        return exceptionJson(await requireException(tx, params.exceptionId), readerOf(ctx))
      },
    },
    'specs.standards.withdraw': {
      authz: read,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        await withdrawException(tx, env, actorOf(ctx), standing, params.exceptionId)
        return undefined
      },
    },
  }
}
