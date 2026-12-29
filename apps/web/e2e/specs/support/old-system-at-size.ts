/**
 * QAL-2 (#1955), step 4: an old system of the size of the plan's drawing (`docs/ui/t-legacy.webp`), for how long its pages take to open.
 *
 * | What | How many |
 * | --- | --- |
 * | programs and jobs of the code, sorted | 2,140, of 1.8 million lines |
 * | features in a tree of three levels | 161 |
 * | rules, each with its lines of code | 8,420, of them 400 in the largest feature |
 * | pages of the handbook in Knowledge | 300 files in 12 folders |
 * | differences between handbook and rules | 266 |
 * | designs with a box and links to code; differences between them and the code | 60; 90 |
 * | specs; work items in 8 phases; test cases with their last result | 40; 2,000; 600 |
 * | open points; feedback; comments | 120; 300; 400 |
 * | rules in the sample of the experts, graded | 148, 40 |
 *
 * A text, a file and the first of each kind come over the API; the rest are rows of the database, as many requests that say nothing new
 * would take an hour. The demo system `policy-demo` is the repository. It takes about a minute and a half.
 */
import { randomUUID } from 'node:crypto'
import type { FakeGithubHelpers } from '../../support/fixtures.ts'
import { literal, systemSql } from './chat-turns.ts'
import { gradeSome } from './rule-samples.ts'
import { seedDocuments } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, setNewScreens, type SpecsTeam } from './specs-fixtures.ts'

export const SIZE = { programs: 2_140, areas: 8, features: 152, rules: 8_420, rulesOfLargest: 400, files: 300, folders: 12, differences: 266, designs: 60, drift: 90, specs: 40, items: 2_000, tests: 600, openPoints: 120, feedback: 300, threads: 400 } as const

export interface OldSystemAtSize {
  params: { orgId: string; projectId: string }
  systemId: string
  planId: string
  /** The feature with the most rules, specs, items and tests. */
  largest: { id: string; name: string; title: string }
}

const AREAS = ['Policies', 'Premiums', 'Claims', 'Commissions', 'Letters', 'Customers', 'Products', 'Night jobs'] as const
const THINGS = ['new policy', 'change of address', 'reminder', 'cancellation', 'payment plan', 'refund', 'surrender', 'beneficiary', 'tax form', 'age limit', 'bonus', 'index', 'loan', 'medical question', 'reinsurance', 'archive', 'statement', 'agent', 'foreign customer', 'correction'] as const
const pad = (n: number, by = 3) => String(n).padStart(by, '0')
const rows = (lines: string) => `from generate_series(1, ${lines}) as n`

/** A rule of a feature: no two of the project say the same. */
const ruleText = (feature: number, n: number) => `WHEN case ${feature}.${n} of the ${THINGS[feature % THINGS.length]} comes more than ${n + 3} days late THE SYSTEM SHALL take ${(feature * 7 + n) % 90 + 1} euros and write a letter`
const featureText = (title: string, prefix: string, feature: number, rules: number) =>
  [`# ${title}`, '', `What the system does today for the ${title.toLowerCase()}.`, '', '## Requirements', '', ...Array.from({ length: rules }, (_, i) => `- REQ-${prefix}-${pad(i + 1)}: ${ruleText(feature, i + 1)}`), ''].join('\n')

export async function oldSystemAtSize(team: SpecsTeam, fakeGithub: FakeGithubHelpers, key: string, people: ReadonlyArray<readonly [string, 'editor' | 'commenter' | 'viewer']>): Promise<OldSystemAtSize> {
  const client = clientOf(team)
  await setNewScreens(team, true)
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['policy-demo'] })
  const project = await createProject(team, { name: 'Policy administration', key, visibility: 'private' })
  for (const [email, role] of people) await addProjectMember(team, project.id, email, role)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repositories[0]!.id } })
  const repository = (await client.call('specs.repositories.list', { params })).items[0]!
  const [org, projectId, owner] = [literal(team.orgId), literal(project.id), literal(team.owner.userId)]
  const texts: Array<{ document: string; markdown: string }> = []

  // 8 areas, 152 features under them, one in five of these a level deeper; the first feature is the largest
  const features: Array<{ id: string; name: string; title: string }> = []
  const areas: string[] = []
  for (const [a, title] of AREAS.entries()) {
    const { id } = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: `area-${a + 1}`, title } })
    areas.push(id)
    texts.push({ document: id, markdown: `# ${title}\n\nAll that the system does about ${title.toLowerCase()}.\n` })
  }
  const others = (SIZE.rules - SIZE.rulesOfLargest) / (SIZE.features - 1)
  let written = 0
  for (let f = 0; f < SIZE.features; f++) {
    const thing = THINGS[f % THINGS.length]!
    const title = `${AREAS[f % AREAS.length]}, ${thing}${f < THINGS.length ? '' : ` ${Math.floor(f / THINGS.length) + 1}`}`
    const { id, name } = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: `feature-${pad(f + 1)}`, title } })
    const rules = f === 0 ? SIZE.rulesOfLargest : f === SIZE.features - 1 ? SIZE.rules - written : Math.round(others)
    written += rules
    features.push({ id, name, title })
    texts.push({ document: id, markdown: featureText(title, `F${pad(f + 1)}`, f + 1, rules) })
    await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: id }, body: { parentId: f > 40 && f % 5 === 0 ? features[f - 40]!.id : areas[f % AREAS.length]! } })
  }
  const designs: string[] = []
  for (let d = 0; d < SIZE.designs; d++) {
    const title = `${THINGS[d % THINGS.length]!.replace(/^./, (c) => c.toUpperCase())} service ${d + 1}`
    const { id } = await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: `design-${pad(d + 1)}`, title, scope: 'service' } })
    designs.push(id)
    const boxes = Array.from({ length: 4 }, (_, i) => ['```component', `name: Piece${d + 1}x${i + 1}`, `responsibility: Does the step ${i + 1}`, '```'].join('\n'))
    texts.push({ document: id, markdown: `# ${title}\n\nDoes its part of the night.\n\n[Its code](../../cobol/PCL${pad(d + 1, 4)}.cbl)\n\nIt asks the [next one](design-${pad(((d + 1) % SIZE.designs) + 1)}.md).\n\n${boxes.join('\n\n')}\n` })
  }
  const specs = []
  for (let s = 0; s < SIZE.specs; s++) {
    const spec = await createSpec(team, project.id, { name: `Change ${s + 1} of the ${THINGS[s % THINGS.length]}`, type: 'feature' })
    specs.push(spec)
    const requirements = spec.documents.find((d) => d.kind === 'requirements')!.id
    texts.push({ document: requirements, markdown: `# Requirements Document\n\n## Requirements\n\n### Requirement 1: Change ${s + 1}\n\n#### Acceptance Criteria\n\n${Array.from({ length: 12 }, (_, i) => `${i + 1}. WHEN case ${s + 1}.${i + 1} comes THE SYSTEM SHALL do it`).join('\n')}\n` })
    await client.call('specs.features.setForSpec', { params: { orgId: team.orgId, specId: spec.id }, body: { documentIds: [s < 12 ? features[0]!.id : features[s]!.id, features[s + 40]!.id] } })
  }
  await seedDocuments(team, texts, { links: true })
  for (const f of [features[0]!, features[1]!]) await client.call('specs.featureRules.list', { params: { orgId: team.orgId, documentId: f.id } })

  // the old handbook, 25 pages in a folder
  const folders: string[] = []
  for (let f = 0; f < SIZE.folders; f++) folders.push((await client.call('specs.knowledge.project.folders.create', { params, body: { name: `Handbook, part ${pad(f + 1, 2)}` } })).folder.id)
  const page = (n: number) => ({ name: `Chapter ${pad(n)}, ${THINGS[n % THINGS.length]}`, folderId: folders[n % SIZE.folders]!, markdown: `# Chapter ${n}\n\n${Array.from({ length: 12 }, (_, i) => `${i + 1}. A ${THINGS[(n + i) % THINGS.length]} that is ${n + i} days late costs ${(n * 3 + i) % 90 + 1} euros.`).join('\n')}\n` })
  const files = Array.from({ length: SIZE.files }, (_, n) => n + 1)
  while (files.length > 0) await Promise.all(files.splice(0, 6).map((n) => client.call('specs.knowledge.project.createNote', { params, body: page(n) }, { idempotencyKey: randomUUID() })))

  const { system } = await client.call('specs.oldSystem.create', { params, body: { name: 'Policy administration', repositoryIds: [repository.id] } })
  // the rows of the rules follow the text once somebody reads them all
  await client.call('specs.oldSystem.get', { params, query: { system: system!.id } })
  const plan = await client.call('specs.oldSpecs.create', { params, body: { place: { kind: 'folder', id: folders[0]! } } }, { idempotencyKey: randomUUID() })
  await client.call('specs.oldSystem.update', { params: { ...params, systemId: system!.id }, body: { handbookId: plan.id } })
  const sha = `'${'a'.repeat(40)}'`
  const mine = `org_id = ${org} and project_id = ${projectId}`
  await systemSql([
    // each rule rests on 8 lines of one of the programs
    `with s as (
       insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
       select gen_random_uuid(), org_id, project_id, document_id, ref, text, 'code', text_key, 'agent', now(), now() from feature_rules where ${mine} and gone_at is null returning id, org_id, project_id)
     insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
     select id, org_id, project_id, ${literal(repository.id)}, 'octo-org/policy-demo', 'cobol/PCL' || lpad((row_number() over () % ${SIZE.programs} + 1)::text, 4, '0') || '.cbl', 10 + row_number() over () % 700, 18 + row_number() over () % 700, ${sha}, 'IF DAYS-UNPAID > 60', 'checked', now() from s`,
    // the code, read and sorted into three pieces a program: in place of the reading of the demo system that began with the old system
    `delete from code_sorts where ${mine}`,
    `with sort as (insert into code_sorts (id, org_id, project_id, state, budget_usd, spent_usd, created_by, started_by, started_at, ended_at) values (gen_random_uuid(), ${org}, ${projectId}, 'done', 100, 61, ${owner}, ${owner}, now(), now()) returning id),
       r as (insert into code_sort_repositories (id, org_id, project_id, sort_id, repository_id, state, commit_sha, files, read_at) select gen_random_uuid(), ${org}, ${projectId}, id, ${literal(repository.id)}, 'read', ${sha}, ${SIZE.programs}, now() from sort returning id, sort_id),
       f as (insert into code_sort_files (id, org_id, project_id, sort_repository_id, path, blob_sha, commit_sha, read_at, language, unit, code_lines)
         select gen_random_uuid(), ${org}, ${projectId}, r.id, 'cobol/PCL' || lpad(n::text, 4, '0') || '.cbl', ${sha}, ${sha}, now(), 'COBOL', 'program', 841 from r, generate_series(1, ${SIZE.programs}) n returning id, sort_repository_id, path)
     insert into code_sort_pieces (id, org_id, project_id, sort_id, sort_repository_id, file_id, ordinal, unit, name, part_nth, part_of, line_from, line_to, code_lines, chars, words_hash, state, kind, settled_by, first_kind, first_why, second_kind, second_why)
     select gen_random_uuid(), ${org}, ${projectId}, r.sort_id, r.id, f.id, p, 'program', substring(f.path from 7 for 7), p, 3, (p - 1) * 280 + 1, p * 280, 280, 11200, encode(sha256((f.path || p)::bytea), 'hex'), 'settled', case when p < 3 then 'business' else 'technical' end, 'two', case when p < 3 then 'business' else 'technical' end, 'It decides an amount', case when p < 3 then 'business' else 'technical' end, 'It decides an amount'
     from f join r on r.id = f.sort_repository_id, generate_series(1, 3) p`,
    // the comparison with the handbook is through
    `update old_spec_files set state = 'done', reason = null, version = 1, read_to = characters, covered = true, compared_at = now() where ${mine}`,
    `insert into old_spec_findings (id, org_id, project_id, plan_id, plan_file_id, same_id, kind, title, quote, heading_path, document_id, rule_id, document_quote, point_state, difference, amount, old_keys, now_keys)
     select x.id, ${org}, ${projectId}, ${literal(plan.id)}, (select id from old_spec_files where plan_id = ${literal(plan.id)} order by position limit 1), x.id, 'differs', 'How much does case ' || x.n || ' cost?', 'It costs ' || x.n || ' euros.', '{}', x.document_id, x.rule, x.text, 'refused', (array['value', 'condition', 'period'])[1 + x.n % 3], x.n, array[encode(sha256(('old ' || x.n)::bytea), 'hex')], array[x.text_key]
     from (select gen_random_uuid() as id, id as rule, document_id, text, text_key, row_number() over (order by md5(id::text))::int as n from feature_rules where ${mine} and gone_at is null) x where x.n <= ${SIZE.differences}`,
    `insert into old_spec_rules (id, org_id, project_id, plan_id, rule_id, text_key, state, looked_at)
     select gen_random_uuid(), org_id, project_id, ${literal(plan.id)}, id, text_key, case when exists (select 1 from old_spec_findings f where f.rule_id = r.id) then 'differs' else 'only_code' end, now() from feature_rules r where ${mine} and gone_at is null`,
    `update old_spec_plans set state = 'done', budget_usd = 50, spent_usd = 21, started_by = ${owner}, started_at = now(), ended_at = now() where id = ${literal(plan.id)}`,
  ])
  const phases: string[] = []
  for (let p = 0; p < 8; p++) phases.push((await client.call('specs.phases.create', { params, body: { name: AREAS[p]!, startDate: `2027-0${p + 1}-01`, targetDate: `2027-0${p + 1}-28` } })).id)
  const list = (ids: readonly string[]) => `(array[${ids.map(literal).join(',')}]::uuid[])`
  const specIds = specs.map((s) => s.id)
  await systemSql([
    `insert into work_items (id, org_id, project_id, spec_id, number, title, status, priority, type, assignee_user_id, phase_id, start_date, due_date, requirement_ids, blocked_reason)
     select gen_random_uuid(), ${org}, ${projectId}, case when n % 2 = 0 then ${list(specIds)}[1 + n / 2 % ${SIZE.specs}] end, 1000 + n, 'Item ' || n || ' of the change', (array['backlog','ready','in_progress','in_review','blocked','done','done','done'])[1 + n % 8], (array['urgent','high','medium','low'])[1 + n % 4], (array['feature','bug','chore'])[1 + n % 3],
       case when n % 3 = 0 then ${owner}::uuid end, ${list(phases)}[1 + n % 8], date '2027-01-01' + (n % 200)::int, date '2027-01-08' + (n % 200)::int, case when n % 2 = 0 then array['1.' || (n % 12 + 1)] else '{}' end, case when n % 8 = 4 then 'The department has to answer' end ${rows(`${SIZE.items}`)}`,
    `insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id) select gen_random_uuid(), org_id, project_id, id, 'document', case when number % 7 = 0 then ${literal(features[0]!.id)} else ${list(features.map((f) => f.id))}[1 + number % ${SIZE.features}] end from work_items where ${mine} and number > 1000 and number % 2 = 1`,
    `with c as (insert into test_cases (id, org_id, project_id, number, title, steps, status) select gen_random_uuid(), ${org}, ${projectId}, 1000 + n, 'Case ' || n || ' is right', '[{"action":"Do it","expected":"It is done"}]', 'active' ${rows(`${SIZE.tests}`)} returning id, number)
     insert into test_case_criteria (org_id, case_id, spec_id, criterion_id) select ${org}, id, ${list(specIds)}[1 + number % ${SIZE.specs}], '1.' || (number % 12 + 1) from c`,
    `with r as (insert into test_runs (id, org_id, project_id, name, status, started_at) values (gen_random_uuid(), ${org}, ${projectId}, 'Before the change', 'in_progress', now()) returning id)
     insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_steps, result, finished_at) select gen_random_uuid(), ${org}, ${projectId}, r.id, c.id, c.number, 1, c.title, c.steps, case when c.number % 10 = 0 then 'fail' else 'pass' end, now() from test_cases c, r where c.org_id = ${org} and c.project_id = ${projectId}`,
    `insert into open_points (id, org_id, project_id, number, kind, state, title, owner_user_id, due_on, source, assumed, how_to_check, if_wrong) select gen_random_uuid(), ${org}, ${projectId}, 1000 + n, 'assumption', case when n % 4 = 0 then 'proposed' else 'open' end, 'Does case ' || n || ' still happen?', case when n % 5 = 0 then ${owner}::uuid end, current_date + n % 30, 'person', 'Yes', 'Ask the department', 'The rule changes' ${rows(`${SIZE.openPoints}`)}`,
    `insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter) select gen_random_uuid(), ${org}, ${projectId}, 1000 + n, 'Letter ' || n || ' came twice', 'A customer says so.', 'member', '{"kind": "member"}'::jsonb ${rows(`${SIZE.feedback}`)}`,
    `with t as (insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by) select gen_random_uuid(), ${org}, ${projectId}, ${list(features.map((f) => f.id))}[1 + n % ${SIZE.features}], '{"type": "document"}'::jsonb, ${owner} ${rows(`${SIZE.threads}`)} returning id)
     insert into spec_comments (id, org_id, thread_id, author_user_id, source, body) select gen_random_uuid(), ${org}, t.id, ${owner}, 'person', 'Is this still so?' from t`,
    `with d as (insert into drift_differences (id, org_id, project_id, number, question, state, before_merge, sides, since, created_at, updated_at) select gen_random_uuid(), ${org}, ${projectId}, 1000 + n, 'When does step ' || n || ' run?', 'open', false, array['design', 'code'], now() - make_interval(hours => n::int), now(), now() ${rows(`${SIZE.drift}`)} returning id, number),
       a as (insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, anchor_text, says) select ${org}, ${projectId}, id, 1, 'design', ${list(designs)}[1 + number % ${SIZE.designs}], '#its-code', 'Its code', 'at midnight' from d)
     insert into drift_difference_places (org_id, project_id, difference_id, position, kind, repository_id, commit_sha, path, line_from, line_to, says) select ${org}, ${projectId}, id, 2, 'code', ${literal(repositories[0]!.id)}, ${sha}, 'cobol/PCL' || lpad((1 + number % ${SIZE.designs})::text, 4, '0') || '.cbl', 1, 2, 'at 03:10' from d`,
    'analyze',
  ])
  const sample = await client.call('specs.ruleSamples.create', { params, body: { systemId: system!.id, goal: { share: 0.97, within: 0.03 }, personIds: [team.owner.userId] } }, { idempotencyKey: randomUUID() })
  await gradeSome(client, { params }, sample.id, 40)
  return { params, systemId: system!.id, planId: plan.id, largest: features[0]! }
}
