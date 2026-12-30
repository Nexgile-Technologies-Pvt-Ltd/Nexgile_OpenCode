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
import { checkableRules, projectRuleCounts, rulesOfFeature, rulesOfNow } from '../rule-certainty.ts'
import { codeOf } from '../rule-evidence/rows.ts'
import { countReworded } from '../rule-samples/store.ts'
import { linesOfRules } from '../second-look/places.ts'

setDefaultTimeout(120_000)

const [org, project, user, git, repo] = Array.from({ length: 5 }, () => Bun.randomUUIDv7()) as [string, string, string, string, string]
const documents = Array.from({ length: 20 }, () => Bun.randomUUIDv7())
let t: TestDatabase
let admin: SQL
let paths: string[]
let ruleIds: string[]
let sourceIds: string[]
let drawnIds: string[]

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
  'the rules of a project that can be checked': [async (tx) => (await checkableRules(tx, project)).length, 2000],
  'how sure the rules of a project are': [async (tx) => (await projectRuleCounts(tx, project)).counts.read, 2000],
  'the code of two features that are compared': [async (tx) => (await comparedEvidence(tx, documents.slice(0, 2))).size, 200],
  'the code that a spec with twenty features rests on': [async (tx) => (await impactEvidence(tx, documents)).length, 2000],
  'the rules that rest on fifty files': [async (tx) => (await rulesTouched(tx, new Set(), touched())).size, 50],
  'the code of 200 rules with an open point': [async (tx) => (await pointEvidence(tx, [...(await rulesOfNow(tx, ruleIds)).values()])).size, 200],
  'the lines that a second look reads': [async (tx) => (await linesOfRules(tx, documents[0]!)).length, 100],
  'the rules of a sample that have other words by now': [(tx) => countReworded(tx, drawnIds), 10, 1_000],
  'the code of all rules at once': [async (tx) => (await codeOf(tx, sourceIds)).size, 2000],
  'what a feature is connected with': [async (tx) => (await walkConnections(tx, reader, project, { kind: 'document', id: documents[0]! }, { depth: 2 })).rows.length, 100],
}

for (const known of LATE_STATISTICS) {
  test(`PostgreSQL knows ${known === 'none' ? 'nothing of the tables' : 'the tables as empty'}: each read is through in time`, async () => {
    await lateStatistics(admin, known, ['feature_rules', 'requirement_sources', 'requirement_source_code', 'spec_documents', 'rule_sample_rules'])
    for (const [name, [read, found, within = 10_000]] of Object.entries(READS)) {
      const start = performance.now()
      const rows = await t.db.withOrg(org, read, { userId: user })
      expect([name, rows, performance.now() - start < within]).toEqual([name, found, true])
    }
  })
}
