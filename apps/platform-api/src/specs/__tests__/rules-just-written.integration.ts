/**
 * The reads of rules and the code named for them, right after an import wrote 2,000 of each: PostgreSQL has no numbers of the rows
 * yet and takes each condition for one that finds a row or two. Joined directly, such reads went through all code of the
 * organisation again for each rule and took more than a minute; a statement may take 15 seconds.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { createTestDatabase, LATE_STATISTICS, lateStatistics, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { evidenceOf as comparedEvidence } from '../comparisons/store.ts'
import { walkConnections } from '../connections/reader.ts'
import { rulesTouched } from '../impact/nexgile.ts'
import { evidenceOf as impactEvidence } from '../impact/starts.ts'
import { evidenceOf as pointEvidence } from '../open-points/behaviour-rows.ts'
import { checkableRules, ruleTextsNow, projectRuleCounts, rulesOfFeature, rulesOfNow } from '../rule-certainty.ts'
import { codeOf } from '../rule-evidence/rows.ts'
import { countReworded } from '../rule-samples/store.ts'
import { linesOfRules } from '../second-look/places.ts'
import { rulesNamed, textsOfPage } from '../work-items/lines.ts'

setDefaultTimeout(120_000)

const [org, project, user, git, repo, product] = Array.from({ length: 6 }, () => Bun.randomUUIDv7()) as [string, string, string, string, string, string]
const documents = Array.from({ length: 20 }, () => Bun.randomUUIDv7())
let t: TestDatabase
let admin: SQL
let paths: string[]
let ruleIds: string[]
let sourceIds: string[]
let drawnIds: string[]
let page: string
let named: Array<{ id: string; requirementIds: string[] }>

beforeAll(async () => {
  t = await createTestDatabase()
  admin = new SQL(t.url, { max: 1 })
  // without the checks of the foreign keys: only what the reads look at is there
  await admin`set session_replication_role = replica`
  await admin`insert into organizations (id, slug, name) values (${org}, 'imported', 'Imported')`
  await admin`insert into users (id, display_name) values (${user}, 'Ida')`
  await admin`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${project}, ${org}, 'IMP', 'Imported', 'organisation', ${user})`
  await admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${repo}, ${org}, ${project}, ${git})`
  for (const [i, id] of documents.entries()) {
    await admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${id}, ${org}, ${project}, 'feature', ${`feature-${i}`}, ${`Feature ${i}`}, '', ${'0'.repeat(64)}, 0)`
    await admin`
      insert into feature_rules (id, org_id, project_id, document_id, ref, section, text, position, text_key)
      select gen_random_uuid(), ${org}, ${project}, ${id}, 'REQ-X-' || n, 'requirements', 'Rule ' || n, n, encode(sha256(n::text::bytea), 'hex') from generate_series(1, 100) n`
    await admin`
      with made as (
        insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, source, created_at, activated_at)
        select gen_random_uuid(), ${org}, ${project}, ${id}, 'REQ-X-' || n, 'x', 'code', 'agent', now(), now() from generate_series(1, 100) n returning id
      )
      insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      select id, ${org}, ${project}, ${repo}, 'octo/system', 'src/' || id || '.sql', 3, 7, ${'a'.repeat(40)}, 'x', 'checked', now() from made`
  }
  // what else an organisation has: a read that goes through its documents again for each rule shows itself
  await admin`
    insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
    select gen_random_uuid(), ${org}, ${project}, 'feature', 'other-' || n, 'Other ' || n, '', ${'0'.repeat(64)}, 0 from generate_series(1, 2000) n`
  // a sample of 300 rules; ten of them had other words when it was drawn
  drawnIds = (
    (await admin`
      insert into rule_sample_rules (id, org_id, project_id, sample_id, place, layer_id, rule_id, document_id, title, rule_text, text_key, code_key)
      select gen_random_uuid(), ${org}, ${project}, ${org}, n, ${org}, id, document_id, 'A feature', text, case when n <= 10 then ${'0'.repeat(64)} else text_key end, ${'0'.repeat(64)}
      from (select row_number() over (order by id) as n, r.* from feature_rules r limit 300) r returning id`) as Array<{ id: string }>
  ).map((r) => r.id)
  paths = ((await admin`select path from requirement_source_code order by path limit 50`) as Array<{ path: string }>).map((r) => r.path)
  ruleIds = ((await admin`select id from feature_rules order by id limit 200`) as Array<{ id: string }>).map((r) => r.id)
  sourceIds = ((await admin`select id from requirement_sources`) as Array<{ id: string }>).map((r) => r.id)
  // a product with requirements that have criteria, fifty pages of twenty with four each, and a work item for each requirement
  await admin`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${product}, ${org}, 'NEW', 'New', 'organisation', ${user})`
  await admin`
    insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
    select gen_random_uuid(), ${org}, ${product}, 'feature', 'page-' || n, 'Page ' || n, '', ${'0'.repeat(64)}, 0 from generate_series(1, 50) n`
  await admin`
    insert into feature_rules (id, org_id, project_id, document_id, ref, section, text, position, text_key, has_criteria)
    select gen_random_uuid(), ${org}, ${product}, d.id, 'REQ-' || upper(replace(d.name, '-', '')) || '-' || lpad(n::text, 3, '0'), 'requirements', 'Requirement ' || n, n * 10, encode(sha256(n::text::bytea), 'hex'), true
    from spec_documents d cross join generate_series(1, 20) n where d.project_id = ${product}`
  await admin`
    insert into feature_rules (id, org_id, project_id, document_id, ref, section, text, position, text_key, requirement_id)
    select gen_random_uuid(), ${org}, ${product}, r.document_id, replace(r.ref, 'REQ-', 'AC-') || '.' || c, 'requirements', 'Criterion ' || c, r.position + c, encode(sha256(c::text::bytea), 'hex'), r.id
    from feature_rules r cross join generate_series(1, 4) c where r.project_id = ${product}`
  page = ((await admin`select id from spec_documents where project_id = ${product} limit 1`) as [{ id: string }])[0].id
  const refs = (await admin`select ref from feature_rules where project_id = ${product} and has_criteria order by ref`) as Array<{ ref: string }>
  named = refs.map((r) => ({ id: Bun.randomUUIDv7(), requirementIds: [r.ref] }))
  await admin`
    insert into work_items (id, org_id, project_id, number, title, status, created_by)
    select id, ${org}, ${product}, n, 'Build it', 'backlog', ${user} from unnest(${`{${named.map((i) => i.id).join(',')}}`}::uuid[]) with ordinality as x(id, n)`
})
afterAll(async () => {
  await admin?.end()
  await t?.drop()
})

const reader = { userId: user, sources: true, tests: true, feedback: true, knowledge: true }
const touched = () => new Map([[git, new Map(paths.map((path) => [path, []]))]])
/** Each read, how many it finds, and in how many ms. The slowest takes 3 s on a busy machine. */
const READS: Record<string, [(tx: OrgTx) => Promise<number>, number, number?]> = {
  'the rules of a feature': [async (tx) => (await rulesOfFeature(tx, documents[0]!)).length, 100],
  'the rules of a project that can be checked': [async (tx) => (await checkableRules(tx, project)).length, 2000, 3_000],
  'the words of 200 rules that a table names': [async (tx) => (await ruleTextsNow(tx, project, ruleIds)).length, 200, 1_000],
  'how sure the rules of a project are': [async (tx) => (await projectRuleCounts(tx, project)).counts.read, 2000],
  'the code of two features that are compared': [async (tx) => (await comparedEvidence(tx, documents.slice(0, 2))).size, 200],
  'the code that a spec with twenty features rests on': [async (tx) => (await impactEvidence(tx, documents)).length, 2000],
  'the rules that rest on fifty files': [async (tx) => (await rulesTouched(tx, new Set(), touched())).size, 50],
  'the code of 200 rules with an open point': [async (tx) => (await pointEvidence(tx, [...(await rulesOfNow(tx, ruleIds)).values()])).size, 200],
  'the lines that a second look reads': [async (tx) => (await linesOfRules(tx, documents[0]!)).length, 100],
  'the rules of a sample that have other words by now': [(tx) => countReworded(tx, drawnIds), 10, 1_000],
  'the code of all rules at once': [async (tx) => (await codeOf(tx, sourceIds)).size, 2000],
  'what a feature is connected with': [async (tx) => (await walkConnections(tx, reader, project, { kind: 'document', id: documents[0]! }, { depth: 2 })).rows.length, 100],
  'what one work item asks for': [async (tx) => [...(await rulesNamed(tx, named.slice(0, 1))).values()].flatMap((of) => [...of.values()].flatMap((r) => r?.ruleIds ?? [])).length, 5, 1_000],
  'what a thousand work items ask for': [async (tx) => [...(await rulesNamed(tx, named)).values()].flatMap((of) => [...of.values()].flatMap((r) => r?.ruleIds ?? [])).length, 5000, 3_000],
  'what a page asks for': [async (tx) => (await textsOfPage(tx, page)).size, 100, 1_000],
}

const TABLES = ['feature_rules', 'requirement_sources', 'requirement_source_code', 'spec_documents', 'rule_sample_rules', 'work_items', 'work_item_context_links'] as const
const inTime = async (name: string) => {
  for (const [what, [read, found, within = 10_000]] of Object.entries(READS)) {
    const start = performance.now()
    const rows = await t.db.withOrg(org, read, { userId: user, name })
    expect([what, rows, performance.now() - start < within]).toEqual([what, found, true])
  }
}

for (const known of LATE_STATISTICS) {
  // WLK-4: a transaction of Specs keeps the plan that was made then, any other makes one for its values
  for (const name of ['org', 'specs.just_written']) {
    test(`PostgreSQL knows ${known === 'none' ? 'nothing of the tables' : 'the tables as empty'}: each read of ${name} is through in time`, async () => {
      await lateStatistics(admin, known, TABLES)
      await inTime(name)
    })
  }
}

test.each([...TABLES])('WLK-4: autovacuum has counted all tables but %s: each read is through in time', async (table) => {
  await admin`analyze`
  await lateStatistics(admin, 'of an empty table', [table])
  await inTime('specs.just_written')
})

test('WLK-4: the counts of a project say of each rule what the page of its feature says, whatever its sources are', async () => {
  const id = documents[0]!
  const other = 'f'.repeat(64)
  const rules = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => `REQ-X-${from + n}`)
  const inOne = (names: string[]) => `{${names.join(',')}}`
  const say = (kind: 'conclusion' | 'observation', names: string[], quote: string, { key = null, at = '2026-01-01' }: { key?: string | null; at?: string } = {}) => admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, source, quote, quote_sha256, wording_key, created_at, activated_at)
    select gen_random_uuid(), ${org}, ${project}, ${id}, a, 'x', ${kind}, 'agent', ${quote}, ${'0'.repeat(64)}, ${key}, ${at}::timestamptz, ${at}::timestamptz from unnest(${inOne(names)}::text[]) a`
  const code = (names: string[]) => admin`select id from requirement_sources where document_id = ${id} and kind = 'code' and anchor = any(${inOne(names)}::text[])`.then((rows: Array<{ id: string }>) => `{${rows.map((r) => r.id).join(',')}}`)
  await admin`update feature_rules set confirmed_at = now(), confirmed_text = text, confirmed_key = text_key where document_id = ${id} and ref = any(${inOne(rules(1, 3))}::text[])`
  // confirmed with other words than it has now
  await admin`update feature_rules set confirmed_at = now(), confirmed_text = 'before', confirmed_key = ${other} where document_id = ${id} and ref = any(${inOne(rules(4, 6))}::text[])`
  await say('conclusion', rules(7, 11), 'From the names')
  await say('conclusion', rules(7, 8), 'From another file', { at: '2026-02-01' })
  // concluded for words that it no longer has
  await say('conclusion', rules(12, 13), 'From the names', { key: other })
  await admin`update requirement_sources set wording_key = ${other} where id = any(${await code(rules(14, 15))}::uuid[])`
  await admin`update requirement_source_code set state = 'unchecked', checked_at = null where source_id = any(${await code(rules(16, 18))}::uuid[])`
  await admin`update requirement_source_code set test_state = 'off' where source_id = any(${await code(rules(19, 20))}::uuid[])`
  await admin`update requirement_sources set removed_at = now() where id = any(${await code(rules(21, 27))}::uuid[])`
  await say('observation', rules(24, 27), 'Seen on the page')
  await admin`update requirement_sources set anchor_gone_at = now() where id = any(${await code(rules(28, 28))}::uuid[])`
  // the same number twice: the second one has a place of its own, and here nothing is named for it
  await admin`update feature_rules set ref = 'REQ-X-30', position = 1000 where document_id = ${id} and ref = 'REQ-X-29'`
  await admin`update feature_rules set has_criteria = true where document_id = ${id} and ref = 'REQ-X-31'`
  // two pages that count nowhere
  await admin`update spec_documents set deleted_at = now() where id = ${documents[1]!}`
  await admin`update spec_documents set retired_at = now() where id = ${documents[2]!}`

  const { features, counts, one } = await t.db.withOrg(
    org,
    async (tx) => ({ ...(await projectRuleCounts(tx, project)), one: [...(await rulesOfFeature(tx, id)), ...(await checkableRules(tx, project, documents.slice(3)))] }),
    { userId: user },
  )
  const count = (state: string) => one.filter((r) => r.state === state).length
  expect(features).toBe(18)
  expect(counts).toEqual({ confirmed: count('confirmed'), read: count('read'), observed: count('observed'), concluded: count('concluded'), withoutEvidence: count('without_evidence') })
  expect(counts).toEqual({ confirmed: 3, concluded: 5, observed: 4, withoutEvidence: 2 + 3 + 2 + 3 + 1 + 1, read: 1800 - 1 - 3 - 5 - 4 - 12 })

  // EAS-6: the light read of single rules leaves out the same ones: with criteria of their own, on a page that is deleted or retired
  const ids = ((await admin`select id from feature_rules`) as Array<{ id: string }>).map((r) => r.id)
  const [light, whole] = await t.db.withOrg(org, async (tx) => [await ruleTextsNow(tx, project, ids), await checkableRules(tx, project)] as const, { userId: user })
  const said = (rules: ReadonlyArray<{ id: string; text: string; textKey: string }>) => rules.map((r) => `${r.id} ${r.textKey} ${r.text}`).toSorted()
  expect(ids.length).toBeGreaterThan(light.length)
  expect(said(light)).toEqual(said(whole))
  expect(light.filter((r) => r.confirmedKey === r.textKey)).toHaveLength(3)
})
