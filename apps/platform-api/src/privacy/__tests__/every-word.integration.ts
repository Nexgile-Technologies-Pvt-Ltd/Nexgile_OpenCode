/**
 * QAL-4 (#2107): the export of an organisation that has something in every table. Every exported column is found in the zip, by an unusual
 * word of its own; and of what the person who asks may not read, no word is in it. fill-every-table.ts makes the rows from what the database says
 * about itself, so a new table and a new exported column are in this test without a line here.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { auditMetricsFor, createAuditSink } from '../../audit/sink.ts'
import { registerAutomationExportParts } from '../../automations/privacy.ts'
import { registerBenefitExportParts } from '../../benefit/privacy.ts'
import { testConfig } from '../../config.ts'
import { registerEnvironmentsPrivacy } from '../../environments/privacy.ts'
import { registerFeedbackExportParts } from '../../feedback/privacy.ts'
import { AEAD_IV_BYTES, AEAD_TAG_BYTES } from '../../modules/keys/aead.ts'
import { packEncrypted } from '../../notifications/email-data.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { registerSpecsOrgExportPart } from '../../specs/org-export.ts'
import { registerDifferencesExportPart } from '../../drift/differences/index.ts'
import { registerRunChangesExportPart } from '../../handoff/privacy.ts'
import { registerCoworkThreadsExportPart } from '../../cowork/threads/privacy.ts'
import { registerChatAccountsExportPart } from '../../cowork/chat/privacy.ts'
import { registerTalkExportPart } from '../../cowork/talk/privacy.ts'
import { registerTaskAddressesExportPart } from '../../cowork/task-starts/privacy.ts'
import { registerSourceSignInsExportPart } from '../../modules/person-sources/privacy.ts'
import { registerOwnSecretsExportPart } from '../../modules/personal-secrets/privacy.ts'
import { registerRepositoryRightsExportPart } from '../../modules/repository-rights/privacy.ts'
import { registerAddressListsExportPart } from '../../modules/address-lists/privacy.ts'
import { registerMessageRulesExportPart } from '../../modules/message-rules/privacy.ts'
import { registerComputersExportPart } from '../../modules/computers/index.ts'
import { registerWorkspaceLineExportPart } from '../../modules/runners/line/privacy.ts'
import { registerInnerSystemsExportPart } from '../../relay/systems/privacy.ts'
import { registerThreadMachinesExportPart } from '../../modules/runners/threads/privacy.ts'
import { registerOwnUseExportPart } from '../../modules/usage/privacy.ts'
import { registerArrivingMeetingsExportPart } from '../../knowledge/meetings/export.ts'
import { registerKnowledgeWordsExportPart } from '../../knowledge/own-words-export.ts'
import { registerPrivateAreaExportPart } from '../../knowledge/private/export.ts'
import { registerOAuthExportPart } from '../../modules/oauth/export.ts'
import { registerAgentChatExportPart } from '../../specs/agent-chat/privacy.ts'
import { registerAttachmentsExportPart } from '../../specs/attachments-personal-export.ts'
import { registerCodeWordsExportPart } from '../../specs/code-words-export.ts'
import { registerCommentsExportPart } from '../../specs/comments-export.ts'
import { registerReplacementWordsExportPart } from '../../specs/parity/own-words-export.ts'
import { registerPlanWordsExportPart } from '../../specs/plan-words-export.ts'
import { registerProjectWordsExportPart } from '../../specs/project-words-export.ts'
import { registerQuestionAnswersExportPart } from '../../specs/question-sets/export.ts'
import { registerSecurityExportParts } from '../../security/findings/privacy.ts'
import { registerPublicCodeExportPart } from '../../security/public-code/privacy.ts'
import { registerSearchExportParts } from '../../security/search/privacy.ts'
import { registerIncidentExportParts } from '../../incidents/privacy.ts'
import { registerSkillProposalsExportPart } from '../../specs/skill-learning/privacy.ts'
import { registerSavedViewsExportPart } from '../../specs/work-items/views-export.ts'
import { registerStudioExportPart } from '../../studio/privacy.ts'
import { registerTestsExportPart } from '../../testing/privacy.ts'
import { registerCompanyModelExportParts } from '../../company-map/models/privacy.ts'
import { registerCompanyNoteExportParts } from '../../company-map/notes/privacy.ts'
import { registerCompanyMapExportParts } from '../../company-map/privacy.ts'
import { registerDataExportParts } from '../../data-connections/privacy.ts'
import { registerMapWordsExportPart } from '../../company-map/across/words-privacy.ts'
import { registerMapAskExportParts } from '../../company-map/ask/privacy.ts'
import { registerQualityExportParts } from '../../company-map/quality/privacy.ts'
import { registerWrongExportParts } from '../../company-map/wrong/privacy.ts'
import { registerSourcesExportParts } from '../../company-map/sources/privacy.ts'
import { registerDraftExportParts } from '../../company-map/drafting/privacy.ts'
import { registerMatchExportParts } from '../../company-map/matches/privacy.ts'
import { registerPublishedPagesExportPart } from '../../modules/publications/privacy.ts'
import { registerPullRequestExportPart } from '../../pull-requests/privacy.ts'
import { registerWatchedNumberExportParts } from '../../company-map/watched-numbers/privacy.ts'
import { registerWikiExportParts } from '../../wiki/privacy.ts'
import { runExport, type ExportDeps } from '../export-job.ts'
import { INVENTORY, inExport } from '../../../../../scripts/data-inventory.ts'
import { TABLE_FILES, type TableFile } from '../export-tables.ts'
import { privacyMetricsFor } from '../metrics.ts'
import { Filler, readCatalogue, withoutChecks, type FillOptions, type Row, type Table } from './fill-every-table.ts'

setDefaultTimeout(120_000)

let t: PlatformTestDb
let f: SpecsFixture
let tables: Map<string, Table>
let tmp: string
const captured = createCapturingLogger({ env: 'test', version: 'test' })

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  // who may ask for the export
  await t.admin`update memberships set role = 'owner' where org_id = ${f.orgA.id} and user_id = ${f.people.owner.userId}`
  tables = await readCatalogue(t.admin)
  await withoutChecks(t.admin, ['data_exports'])
  tmp = mkdtempSync(join(tmpdir(), 'every-word-'))
  registerSpecsOrgExportPart()
  registerFeedbackExportParts()
  registerAutomationExportParts()
  registerOAuthExportPart()
  registerCommentsExportPart()
  registerComputersExportPart()
  registerSavedViewsExportPart()
  registerAttachmentsExportPart()
  registerPrivateAreaExportPart()
  registerDifferencesExportPart()
  registerStudioExportPart(async (_tx, { label }, { ciphertext }) => new TextEncoder().encode(opened(label, new TextDecoder().decode(ciphertext))))
  registerAgentChatExportPart()
  registerSkillProposalsExportPart()
  registerArrivingMeetingsExportPart()
  registerKnowledgeWordsExportPart()
  registerReplacementWordsExportPart()
  registerCodeWordsExportPart()
  registerProjectWordsExportPart()
  registerSecurityExportParts(null)
  registerSearchExportParts(null)
  registerIncidentExportParts(null)
  registerPublicCodeExportPart(null)
  registerPublishedPagesExportPart()
  registerEnvironmentsPrivacy(null, () => ({ machines: null }))
  registerPullRequestExportPart()
  registerBenefitExportParts()
  registerWatchedNumberExportParts()
  registerWikiExportParts(null)
  registerDataExportParts()
  registerMapAskExportParts()
  registerMapWordsExportPart()
  registerCompanyModelExportParts()
  registerCompanyNoteExportParts()
  registerSourcesExportParts()
  registerMatchExportParts()
  registerQualityExportParts()
  registerWrongExportParts()
  registerDraftExportParts()
  registerCompanyMapExportParts()
  registerRunChangesExportPart()
  registerCoworkThreadsExportPart()
  registerWorkspaceLineExportPart()
  registerTalkExportPart()
  registerTaskAddressesExportPart()
  registerChatAccountsExportPart()
  registerSourceSignInsExportPart()
  registerOwnSecretsExportPart()
  registerRepositoryRightsExportPart()
  registerAddressListsExportPart()
  registerMessageRulesExportPart()
  registerInnerSystemsExportPart()
  registerThreadMachinesExportPart()
  registerOwnUseExportPart()
  registerTestsExportPart()
  registerQuestionAnswersExportPart()
  registerPlanWordsExportPart()
})

afterEach(async () => {
  await t.admin.unsafe(`do $$ declare c record; begin
    set local session_replication_role = 'replica';
    for c in select k.oid::regclass as r from pg_attribute a join pg_class k on k.oid = a.attrelid
      where a.attname = 'org_id' and k.relkind in ('r', 'p') and k.relnamespace = 'public'::regnamespace and not k.relispartition and k.relname <> 'memberships' loop
      execute format('delete from %s', c.r);
    end loop;
  end $$`)
})

afterAll(async () => {
  await t?.drop()
  if (tmp) rmSync(tmp, { recursive: true, force: true })
})

/** What the queries of the table files gave: the columns by the table. */
const columnsRead = new Map<string, Set<string>>()

/** The zip that `userId` gets of the organisation, made by the job itself: each file by its name. `before` runs before each read, by its name. */
async function zipOf(userId: string, stored = new Map<string, Stored>(), before?: (read: string) => Promise<void>, kind: 'org' | 'personal' = 'org'): Promise<Record<string, string>> {
  const id = Bun.randomUUIDv7()
  const orgId = kind === 'org' ? f.orgA.id : null
  await t.admin`insert into data_exports (id, kind, org_id, owner_user_id, requested_by, status, created_at) values (${id}, ${kind}, ${orgId}, ${orgId ? null : userId}, ${userId}, 'queued', now())`
  const registry = new MetricsRegistry()
  let zip: Uint8Array | null = null
  const withOrg: typeof t.db.withOrg = async (orgId, fn, opts) => {
    await before?.(opts?.name ?? '')
    const given = await t.db.withOrg(orgId, fn, opts)
    const table = /^privacy\.export_t_(\w+)$/.exec(opts?.name ?? '')?.[1]
    if (table && Array.isArray(given) && given.length > 0) columnsRead.set(table, new Set(Object.keys(given[0] as Row)))
    return given
  }
  const deps = {
    db: Object.assign(Object.create(t.db) as typeof t.db, { withOrg }),
    config: testConfig(),
    logger: captured.logger,
    auditSink: createAuditSink({ db: t.db, env: 'test' }),
    auditMetrics: auditMetricsFor(registry),
    now: () => Date.now(),
    objects: {
      classes: Object.fromEntries(Object.values(CLASS_OF).map((name) => [name, { retentionDays: null }])),
      read: async (_org: string, id: string) => new Response(stored.get(id)!.bytes).body!,
      putFromServer: async ({ body }: { body: ReadableStream<Uint8Array> }) => {
        zip = new Uint8Array(await new Response(body).arrayBuffer())
        return { id: Bun.randomUUIDv7(), sizeBytes: zip.byteLength, createdAt: new Date(), expiresAt: null }
      },
    },
    runnerCalls: { callRunner: async () => [] },
    metrics: privacyMetricsFor(registry),
    tmpDir: tmp,
  } as unknown as ExportDeps
  await runExport(deps, { export_id: id, ...(orgId ? {} : { user_id: userId }) }, { orgId, attempt: 1, maxAttempts: 3, log: captured.logger, signal: new AbortController().signal })
  return Object.fromEntries(Object.entries(unzipSync(zip!)).map(([name, bytes]) => [name, strFromU8(bytes)]))
}

const wordsIn = (files: Record<string, string>) => new Set(Object.values(files).flatMap((text) => text.match(/zq[0-9a-z]+qz/g) ?? []))

/** The kind of stored file that a table points to; those that only a table of Studio or a job has are not here. */
const CLASS_OF: Record<string, string> = {
  knowledge_versions: 'knowledge',
  knowledge_recordings: 'knowledge_recording',
  spec_attachments: 'spec_attachment',
  spec_agent_chat_attachments: 'agent_chat_attachment',
  feedback_attachments: 'feedback_attachment',
  library_skill_versions: 'skill_bundle',
  figma_frame_versions: 'figma_picture',
  work_item_run_films: 'run_film',
}
interface Stored {
  table: string
  variant: number
  name: string
  bytes: string
}

/** What hangs on something that is locked and says nothing of what is in it. */
const NOT_ITS_WORDS = new Set([
  // the words of the requirement, not of the file or the page that it names
  ...['requirement_sources.anchor', 'requirement_sources.anchor_text', 'requirement_sources.source_ref', 'requirement_sources.confirm_note'],
  // keys and ids
  ...['open_point_sides.passage_keys', 'knowledge_removal_places.kind', 'knowledge_removal_places.object_id'],
  // written by a person for the whole project, which reads it in the app too
  ...['open_points', 'design_standard_exceptions', 'control_proofs', 'spec_past_versions'],
  // why somebody gave a component a verdict: the project reads it, also who may not open the notes that it names
  ...['vendor_upgrade_findings.object_key', 'vendor_upgrade_findings.reason'],
  // the place that somebody has compared with the documents of the project: the app names it to the whole project
  ...['old_spec_plans.name', 'old_spec_plans.error'],
  // what somebody put into the store of the organisation, or gave to others, is for everybody there; a judge is the organisation's
  ...['studio_store_versions', 'studio_given_projects', 'studio_judge_measurements'],
  // of documents that are never a page of Knowledge
  ...['config_tables', 'cutover_runs', 'expert_questions', 'expert_statements', 'feature_recheck_items', 'feature_retirements', 'feature_rules', 'fork_comparison_items', 'lost_programs', 'lost_program_tries', 'past_work_items'],
  ...['old_spec_decisions', 'old_spec_findings', 'parity_items', 'parity_plans', 'parity_targets', 'rule_checks', 'rule_sample_layers', 'rule_sample_rules', 'rule_verdicts', 'source_questions', 'spec_api_change_plans', 'word_change_texts'],
  ...['recovery_documents', 'recovery_features', 'value_changes', 'value_change_places'],
  ...['spec_phase_approvals', 'approval_signatures', 'spec_phase_reopens', 'spec_release_documents', 'document_summaries', 'drift_differences', 'drift_difference_places', 'feedback_themes', 'skill_proposals', 'spec_drawings'],
  ...['demand_requirements', 'feature_joins', 'feature_map_places', 'project_goals', 'product_merge_rows', 'published_pages', 'question_set_questions', 'question_outcomes', 'requirement_case_lists', 'requirement_case_states', 'requirement_goals', 'requirement_scope', 'shared_requirements', 'spec_feature_links', 'spec_folder_items'],
])

/** What is in an encrypted value once it is opened: an object of some kind, with its word where the export reads it. */
const opened = (label: string, word: string) => JSON.stringify(label.endsWith('-about') ? { name: word } : { text: word, reason: word, why: word })

/** Encrypted values of Studio that this test does not follow: their exports are tested in studio/judges and studio/classes. */
const OF_OTHER_TESTS = [
  // the first words of the case, which is in the export whole
  'studio_class_cases.about_encrypted',
  // the reasons of the model, by the ids of the cases and answers
  ...['studio_class_measurements.reasons_encrypted', 'studio_judge_measurements.reasons_encrypted'],
]

/** What a jsonb column looks like where the export reads into it, around the word of the row: a red test of a table that is new here often misses a line. */
const SHAPES: Record<string, (word: string, row: Row) => unknown> = {
  // the names that a maker's notes gave a component, each with its file
  'vendor_upgrade_findings.names': (word, row) => [{ name: word, goes: true, file: row.said_file, passage: 1 }],
  // what a change touches, by the project that it is in
  'spec_impact_reports.groups': (word, row) => ({ rules: { total: 1, by: { [row.project_id as string]: 1 }, entries: [{ key: 'r1', name: word, projectId: null, gitRepositoryId: null }] } }),
  // the page reads the list only when its first is `trigger`
  'automations.triggers': (word, row) => [row.trigger, { text: word }],
  // "Many alarms at once": the title, the state and how often
  'feedback_alarms.others': (word) => ({ alarms: [{ t: word, s: 'open', n: 1 }] }),
  'studio_drafts.files': (word) => [['project.yaml', word]],
  // the pages that an answer writes: what is no page is left out
  'spec_agent_chat_messages.written_pages': (word) => [{ key: `card:${word}`, title: word, documentId: null, proposalId: null, unit: 'requirements', planned: [word], written: [] }],
  // a message that a member sent
  'feedback_items.submitter': (word) => ({ kind: 'member', userId: f.people.commenter.userId, name: word }),
  'spec_impact_reports.starts': (word) => [{ name: word, gitRepositoryId: null, things: [] }],
}

/** Rows that the app shows to nobody but one person, by what makes them so. */
const FOR_ONE_PERSON: Record<string, (row: Row) => boolean> = {
  // what the agent made of an expert's answer, before the expert said yes to it
  expert_statements: (row) => row.state !== 'confirmed',
  // a clickable design that the agent drew, before somebody kept it
  spec_drawing_versions: (row) => row.kept_at === null,
  // a text from a restricted file, which waits for the person it was written for
  spec_held_texts: () => true,
}

/** Tables that the job itself reads and writes, or that are not of Specs and have a test of their own. */
const LEFT_EMPTY = new Set([...['data_exports', 'memberships', 'workspaces', 'jobs', 'objects'], ...['audit_events', 'audit_seals', 'audit_anchors', 'audit_chain_heads', 'audit_export_locks']])

async function fill(options: Partial<FillOptions>): Promise<{ filler: Filler; stored: Map<string, Stored> }> {
  const stored = new Map<string, Stored>()
  const target: FillOptions['target'] = (from, reference, variant) => {
    if (reference.table !== 'objects') return null
    const id = Bun.randomUUIDv7()
    if (CLASS_OF[from.name]) stored.set(id, { table: from.name, variant, name: `wqn${stored.size.toString(36)}qw`, bytes: `wqb${stored.size.toString(36)}qw` })
    return { id, org_id: f.orgA.id }
  }
  const shape: FillOptions['shape'] = (table, column, word, row) => SHAPES[`${table}.${column}`]?.(word, row)
  const sealed = (word: string) => packEncrypted({ keyVersion: 1, iv: new Uint8Array(AEAD_IV_BYTES), tag: new Uint8Array(AEAD_TAG_BYTES), ciphertext: new TextEncoder().encode(word) })
  const filler = new Filler(t.admin, tables, { orgId: f.orgA.id, userId: f.people.commenter.userId, skip: LEFT_EMPTY, target, shape, sealed, ...options })
  await filler.fill()
  expect(Object.fromEntries(filler.refused)).toEqual({})
  const file = options.fixed?.('knowledge_files', 0)?.id ?? 'more than one'
  await t.admin.begin(async (tx) => {
    await tx`set local session_replication_role = 'replica'`
    for (const [id, one] of stored) await tx`
      insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, state, created_by, created_at)
      values (${id}, ${f.orgA.id}, ${CLASS_OF[one.table]!}, 'objects', ${id}, ${CLASS_OF[one.table]!.startsWith('knowledge') ? `knowledge_file:${file}` : one.table}, ${`${one.name}.txt`}, 'text/plain', 1, 'ready', ${f.people.commenter.userId}, now())`
  })
  return { filler, stored }
}

/** The tables whose stored files are in the zip, by their name or by their bytes, with how many of how many. */
function storedIn(stored: Map<string, Stored>, files: Record<string, string>): Record<string, string> {
  const text = Object.entries(files).flat().join('\n')
  const by: Record<string, [number, number]> = {}
  for (const one of stored.values()) {
    const n = (by[one.table] ??= [0, 0])
    n[1]++
    if (text.includes(one.name) || text.includes(one.bytes)) n[0]++
  }
  return Object.fromEntries(Object.entries(by).map(([table, [found, all]]) => [table, `${found}/${all}`]))
}

/** The columns of the table files that their queries do not read, so that the file says of each row that it has none: `<table>.<column>`. */
function notRead(files: Record<string, string>): string[] {
  return Object.entries(files).flatMap(([name, text]) => {
    const table = /^tables\/(\w+)\.jsonl$/.exec(name)?.[1]
    if (!table || text === '') return []
    const read = columnsRead.get(table)
    return Object.keys(JSON.parse(text.slice(0, text.indexOf('\n'))) as Row).filter((c) => !read?.has(c)).map((c) => `${table}.${c}`)
  })
}

/** Of each column: how many of its words there are, and how many are in `found`. */
function count(filler: Filler, found: Set<string>): Map<string, { all: number; found: number }> {
  const by = new Map<string, { all: number; found: number }>()
  for (const [word, { table, column }] of filler.words) {
    const one = by.get(`${table}.${column}`) ?? { all: 0, found: 0 }
    one.all++
    if (found.has(word)) one.found++
    by.set(`${table}.${column}`, one)
  }
  return by
}

/** The one thing that is locked: everything else hangs on it. */
const LOCK = Bun.randomUUIDv7()
const PAGE = Bun.randomUUIDv7()
const SOURCE = Bun.randomUUIDv7()
const PROJECT = { kind: 'project', private_of: null, private_to: null, private_left_at: null }
const FILE = { access_state: 'open', attached_to: null, source_id: null, status: 'ready' }

/** A folder that a sync made: nobody is its maker, and its name is for who may read a file in it. */
const SYNCED = { created_by: null }

/** Nothing is locked. */
const OPEN: Partial<FillOptions> = {
  fixed: (table, at) => {
    // a meeting and a thread of a chat name their file by what the other system calls it
    const there = { source_id: SOURCE, external_id: `there-${at}` }
    if (table === 'knowledge_meetings' || table === 'knowledge_threads') return there
    // what the whole organisation shares, not one unit of it
    if (table === 'studio_store_entries' || table === 'studio_texts') return { unit_id: null }
    // repositories are not only for those who may open them at their Git host
    if (table === 'org_git_settings') return { agent_reads_person_access: false }
    return table === 'spec_projects' ? PROJECT : table === 'knowledge_files' ? { ...FILE, ...there } : table === 'demand_lists' ? { is_limited: false } : null
  },
}

describe('an organisation with something in every table', () => {
  test('each exported column of each table is in the zip', async () => {
    const { filler, stored } = await fill(OPEN)
    const files = await zipOf(f.people.owner.userId, stored)
    const by = count(filler, wordsIn(files))
    const missing = [...by].filter(([name, n]) => { const [table, column] = name.split('.') as [string, string]; return n.found === 0 && TABLE_FILES[table]?.columns.includes(column) })
    expect(missing.map(([name]) => name)).toEqual([])
    // a switch, a number and a time are no words
    expect(columnsRead.size).toBeGreaterThan(200)
    expect(notRead(files)).toEqual([])
    // the stored files too, but for what people gave to their own chats, and versions that wait for a decision about personal data or were refused for it
    const states = tables.get('knowledge_versions')!.columns.find((c) => c.name === 'personal_data')!.values!
    const closed = [...stored.values()].filter((one) => one.table === 'spec_agent_chat_attachments' || (one.table === 'knowledge_versions' && ['held', 'hide', 'refused'].includes(states[Math.floor(one.variant / 2) % states.length]!)))
    const text = Object.entries(files).flat().join('\n')
    const isThere = (one: Stored) => text.includes(one.name) || text.includes(one.bytes)
    expect(closed.length).toBeGreaterThan(10)
    expect(closed.filter(isThere)).toEqual([])
    expect([...stored.values()].filter((one) => !closed.includes(one) && !(text.includes(one.name) && text.includes(one.bytes)))).toEqual([])
    expect(JSON.parse(files['manifest.json']!).notes).toMatchObject({ objects_chats: expect.stringMatching(/not included: \d+\. Each person finds theirs/), objects: expect.stringMatching(/^knowledge files not included: \d+ /) })
  })

  test('the data inventory says of each column what is true', async () => {
    const { filler, stored } = await fill(OPEN)
    const by = count(filler, wordsIn(await zipOf(f.people.owner.userId, stored)))
    const saidYes = inExport(await Bun.file(INVENTORY).text(), 'org')
    // what an organisation has chosen is in its own row, by this id
    saidYes.add('plans.id')
    expect({
      inTheZipAndNotSaid: [...by].filter(([name, n]) => n.found > 0 && !saidYes.has(name)).map(([name]) => name),
      saidAndNotInTheZip: [...by].filter(([name, n]) => n.found === 0 && saidYes.has(name)).map(([name]) => name).sort(),
    }).toEqual({ inTheZipAndNotSaid: [], saidAndNotInTheZip: OF_OTHER_TESTS })
  })

  test('an Admin of the organisation who has no role on a private project gets the same as its Owner, as in the app', async () => {
    const { stored } = await fill(OPEN)
    const admin = f.people.orgAdmin.userId
    const [there] = (await t.admin`
      select count(*)::int as private, count(m.user_id)::int as with_a_role from spec_projects p
      left join spec_project_members m on m.project_id = p.id and m.user_id = ${admin}
      where p.org_id = ${f.orgA.id} and p.visibility = 'private'`) as Array<{ private: number; with_a_role: number }>
    expect({ private: there!.private > 0, withARole: there!.with_a_role }).toEqual({ private: true, withARole: 0 })
    const [owners, admins] = [wordsIn(await zipOf(f.people.owner.userId, stored)), wordsIn(await zipOf(admin, stored))]
    expect(owners.size).toBeGreaterThan(5_000)
    expect([...owners.symmetricDifference(admins)]).toEqual([])
  })

  test('a row that is for one person until they say so has no word in the zip', async () => {
    const { filler, stored } = await fill(OPEN)
    const found = wordsIn(await zipOf(f.people.owner.userId, stored))
    for (const [table, isTheirs] of Object.entries(FOR_ONE_PERSON)) {
      const words = [...filler.words].filter(([, one]) => one.table === table)
      const [theirs, everybodys] = [words.filter(([, one]) => isTheirs(one.row)), words.filter(([, one]) => !isTheirs(one.row))]
      expect({ table, theirs: theirs.length > 0, found: theirs.filter(([word]) => found.has(word)).map(([, one]) => one.column) }).toEqual({ table, theirs: true, found: [] })
      if (table !== 'spec_held_texts') expect({ table, everybodys: everybodys.some(([word]) => found.has(word)) }).toEqual({ table, everybodys: true })
    }
  })

  test('a project that is deleted for good while the zip is made: the zip is made, and says that this project is not whole', async () => {
    const { stored } = await fill({ ...OPEN, only: new Set(['test_cases', 'test_executions']) })
    const [gone] = (await t.admin`select project_id as id from test_executions where org_id = ${f.orgA.id} limit 1`) as Array<{ id: string }>
    const files = await zipOf(f.people.owner.userId, stored, async (read) => {
      if (read === 'privacy.export_t_test_executions') await t.admin`delete from spec_projects where id = ${gone!.id}`
    })
    const of = (table: string) => files[`tables/${table}.jsonl`]!.split('\n').filter((line) => line.includes(gone!.id)).length
    expect({ projects: of('spec_projects') > 0, cases: of('test_cases') > 0, results: of('test_executions') }).toEqual({ projects: true, cases: true, results: 0 })
    expect(JSON.parse(files['manifest.json']!).notes.projects).toBe('projects that went away while this export was made: 1. What is here of them is not whole')
  })

  test('the manifest counts each kind of thing that is kept to people', async () => {
    const { stored } = await fill({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'studio_projects' ? { access: 'people', unit_id: null } : table === 'demand_lists' ? { is_limited: true } : null) })
    expect(JSON.parse((await zipOf(f.people.owner.userId, stored))['manifest.json']!).notes).toMatchObject({
      tables_studio: expect.stringMatching(/^projects of Studio not included: \d+, /),
      tables_lists: expect.stringMatching(/^lists of demands not included: \d+, /),
    })
  })

  test('a table that is read in small pages has the same rows, each once and in the same order', async () => {
    await fill(OPEN)
    const userId = f.people.owner.userId
    const read = (file: TableFile, limit: number) =>
      t.db.withOrg(f.orgA.id, async (tx) => {
        const rows: Record<string, unknown>[] = []
        for (let after: Record<string, unknown> | null = null; ; ) {
          const page: Record<string, unknown>[] = await file.page(tx, after, limit)
          rows.push(...page)
          if (page.length < limit || rows.length > 5000) return rows.map((row) => JSON.stringify(row))
          after = page.at(-1)!
        }
      }, { name: 'test.pages', userId, files: { userId } })
    let withMore = 0
    for (const [table, file] of Object.entries(TABLE_FILES)) {
      const whole = await read(file, 1000)
      if (whole.length < 3) continue
      withMore++
      expect({ table, rows: await read(file, 2) }).toEqual({ table, rows: whole })
    }
    expect(withMore).toBeGreaterThan(150)
  })

  const LOCKED: Record<string, { on: string; closedFiles: string[]; shown?: string[]; options: () => Partial<FillOptions> }> = {
    'a private area of somebody else': {
      on: 'spec_projects',
      closedFiles: ['knowledge_versions', 'knowledge_recordings', 'spec_attachments'],
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? { id: LOCK, kind: 'private', private_of: f.people.commenter.userId, private_to: f.people.commenter.userId, private_left_at: null, visibility: 'private' } : table === 'knowledge_files' ? { ...FILE, id: LOCK } : null) }),
    },
    'a file that is for others only': {
      on: 'knowledge_files',
      closedFiles: ['knowledge_versions', 'knowledge_recordings'],
      // a list of demands is the project's, and everybody in it reads its demands, whoever may open the file at its source
      shown: ['demand_sections', 'demands'],
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'knowledge_files' ? { ...FILE, id: LOCK, access_state: 'unknown', document_id: PAGE } : table === 'knowledge_folders' ? SYNCED : table === 'spec_documents' ? { kind: 'requirements' } : null) }),
    },
    'the page of such a file': {
      on: 'spec_documents',
      closedFiles: ['knowledge_versions', 'knowledge_recordings', 'spec_attachments'],
      shown: ['demand_sections', 'demands'],
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'knowledge_files' ? { ...FILE, id: LOCK, access_state: 'unknown', document_id: PAGE } : table === 'knowledge_folders' ? SYNCED : table === 'spec_documents' ? { kind: 'knowledge', id: PAGE } : null) }),
    },
    'the page of a file that only named people may read': {
      on: 'spec_documents',
      closedFiles: ['knowledge_versions', 'knowledge_recordings', 'spec_attachments'],
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'demand_lists' ? { is_limited: true, file_ids: [LOCK] } : table === 'knowledge_files' ? { ...FILE, id: LOCK, document_id: PAGE } : table === 'spec_documents' ? { kind: 'knowledge', id: PAGE } : null) }),
    },
    'a file that only named people may read': {
      on: 'knowledge_files',
      closedFiles: ['knowledge_versions', 'knowledge_recordings'],
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'demand_lists' ? { is_limited: true, file_ids: [LOCK] } : table === 'knowledge_files' ? { ...FILE, id: LOCK, document_id: PAGE } : table === 'spec_documents' ? { kind: 'requirements' } : null) }),
    },
    'a project of Studio that only some people open': {
      on: 'studio_projects',
      closedFiles: [],
      // what a note about an agent was before names the project as its note does, and the database has no key for that
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'knowledge_files' ? FILE : table === 'studio_projects' ? { id: LOCK, access: 'people', unit_id: null } : table === 'studio_registry_value_history' ? { project_id: LOCK } : null) }),
    },
    'a list for named people': {
      on: 'demand_lists',
      closedFiles: ['knowledge_versions', 'knowledge_recordings'],
      options: () => ({ fixed: (table) => (table === 'spec_projects' ? PROJECT : table === 'demand_lists' ? { is_limited: true, file_ids: [LOCK] } : table === 'knowledge_files' ? { ...FILE, id: LOCK, document_id: PAGE } : null) }),
    },
  }
  for (const [name, { on, closedFiles, shown = [], options }] of Object.entries(LOCKED)) {
    test(`nothing of ${name} is in the zip`, async () => {
      const { filler, stored } = await fill(options())
      const files = await zipOf(f.people.owner.userId, stored)
      const by = count(filler, wordsIn(files))
      // a private area holds pages and files, never a spec or a work item: only what the database keeps apart
      const canHold = on === 'spec_projects' ? new Set(((await t.admin`select distinct tablename from pg_policies where policyname like 'private_area%'`) as Array<{ tablename: string }>).map((p) => p.tablename)) : null
      const found = new Set([...by].filter(([, n]) => n.found > 0).map(([column]) => column))
      const tablesFound = new Set([...found].map((column) => column.split('.')[0]!))
      // what hangs on something that is not in the zip is not in it either
      const shut = new Set([on])
      for (let more = true; more; ) {
        more = false
        for (const table of filler.ofOrg()) {
          if (shut.has(table.name) || tablesFound.has(table.name) || !TABLE_FILES[table.name] || !table.references.some((r) => shut.has(r.table))) continue
          shut.add(table.name)
          more = true
        }
      }
      const through = [...found].filter((column) => !shown.includes(column.split('.')[0]!) && (shut.has(column.split('.')[0]!) || tables.get(column.split('.')[0]!)!.references.some((r) => shut.has(r.table))))
      const its = through.filter((column) => !NOT_ITS_WORDS.has(column) && !NOT_ITS_WORDS.has(column.split('.')[0]!) && (canHold === null || canHold.has(column.split('.')[0]!)))
      expect(its).toEqual([])
      const inZip = storedIn(stored, files)
      expect(closedFiles.filter((table) => !inZip[table]!.startsWith('0/'))).toEqual([])
    })
  }
})

/** What only somebody's private area has in their own export: its tests are in knowledge/private. */
const OF_A_PRIVATE_AREA = ['knowledge_files.description', 'knowledge_files.name', 'knowledge_folders.name', 'knowledge_versions.content_type', 'spec_documents.markdown']
/** The settings files in it are opened with the key of the organisation, which this test does not have: test/web-editor.integration.ts follows them. */
const ENCRYPTED_OF_ONE_S_OWN = ['web_editor_profiles.profile_encrypted']

describe("a person's own export, in an organisation where they made something in every table", () => {
  test('has every part that the program adds at its start', async () => {
    const calls = async (path: string) => [...new Set([...(await Bun.file(new URL(path, import.meta.url)).text()).matchAll(/^\s+(register\w*ExportParts?)\(/gm)].map(([, name]) => name!))].sort()
    // the settings files of the editor are opened with the key of the organisation, as `ENCRYPTED_OF_ONE_S_OWN` says
    const otherTest = ['registerEditorSettingsExportPart']
    expect((await calls('../../main.ts')).filter((name) => !otherTest.includes(name))).toEqual(await calls('./every-word.integration.ts'))
  })

  test('the data inventory says of each column what is true', async () => {
    const { filler, stored } = await fill(OPEN)
    const by = count(filler, wordsIn(await zipOf(f.people.commenter.userId, stored, undefined, 'personal')))
    const saidYes = inExport(await Bun.file(INVENTORY).text(), 'personal')
    expect({
      inTheZipAndNotSaid: [...by].filter(([name, n]) => n.found > 0 && !saidYes.has(name)).map(([name]) => name),
      saidAndNotInTheZip: [...by].filter(([name, n]) => n.found === 0 && saidYes.has(name)).map(([name]) => name).sort(),
    }).toEqual({ inTheZipAndNotSaid: [], saidAndNotInTheZip: [...OF_A_PRIVATE_AREA, ...ENCRYPTED_OF_ONE_S_OWN] })
  })

  test('nothing of it is in the export of a colleague', async () => {
    const { filler, stored } = await fill(OPEN)
    for (const colleague of [f.people.owner, f.people.viewer]) {
      const files = await zipOf(colleague.userId, stored, undefined, 'personal')
      expect([...count(filler, wordsIn(files))].filter(([, n]) => n.found > 0).map(([name]) => name)).toEqual([])
      expect(Object.values(storedIn(stored, files)).filter((n) => !n.startsWith('0/'))).toEqual([])
    }
  })
})
