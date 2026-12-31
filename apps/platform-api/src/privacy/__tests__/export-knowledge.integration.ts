/**
 * QAL-4 (#2107) on PostgreSQL: what an organisation's export says of knowledge and of what comes from outside
 * (export-knowledge-tables.ts). Every table has a row with a word of its own, and the archive that an Owner gets is opened
 * and searched for each of these words. The same rows are written a second time about a file that the Owner may not open,
 * and a third time for somebody's private area: no word of these may be in the archive.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archiveOf } from '../../specs/private-areas/__tests__/archive.ts'
import { privateWorld, type PrivateWorld } from '../../specs/private-areas/__tests__/world.ts'
import { registerKnowledgeWordsExportPart } from '../../knowledge/own-words-export.ts'
import { KNOWLEDGE_TABLE_FILES } from '../export-knowledge-tables.ts'

setDefaultTimeout(60_000)

const AT = '2026-12-01T10:00:00.000Z'
/** What is in no export: each of these stands in a column that a query must not read. */
const NEVER = 'Vexillology'
const NEVER_HEX = `\\x${Buffer.from(NEVER.repeat(4)).toString('hex')}`

let p: PrivateWorld
let tmp: string

beforeAll(async () => {
  p = await privateWorld()
  tmp = mkdtempSync(join(tmpdir(), 'export-knowledge-'))
}, 120_000)
afterAll(async () => {
  rmSync(tmp, { recursive: true, force: true })
  await p?.close()
}, 60_000)

type Fields = Record<string, unknown>

/** Writes rows as they are, without the rows of other tables that they name: these are not what is tested here. */
async function put(rows: Array<[table: string, row: Fields]>): Promise<void> {
  await p.w.t.admin.begin(async (sql) => {
    await sql.unsafe('set local session_replication_role = replica')
    for (const [table, row] of rows) {
      const names = Object.keys(row).map((c) => `"${c}"`).join(', ')
      await sql.unsafe(`insert into ${table} (${names}) select ${names} from jsonb_populate_record(null::${table}, $1::text::jsonb)`, [JSON.stringify(row)])
    }
  })
}

interface About {
  projectId: string
  fileId: string
  /** The file of the same source, by which threads and meetings are found. */
  sourceId: string
  externalId: string
  documentId: string
}

/** One row of every table, each with the word `<table><tail>`: a person's name for something, a note, a reason. */
function rowsAbout(about: About, tail: string): Array<[string, Fields]> {
  const org_id = p.A
  const by = p.P.lead.userId
  const { projectId: project_id, fileId: file_id, sourceId: source_id, externalId: external_id } = about
  const w = (table: string) => `${table}${tail}`
  const [connection, tracker, spec, import_, reading, automation, run, figma, removal, item, theme, decision, agentRun] = Array.from({ length: 13 }, () => randomUUID()) as string[]
  const id = () => randomUUID()
  return [
    ['knowledge_folders', { id: id(), org_id, project_id, name: w('knowledge_folders'), created_by: by }],
    ['knowledge_pages', { org_id, file_id, version: 1, page: 1, state: 'read', text: NEVER, read_text: NEVER, confidence: 0.5, read_at: AT, corrected_text: w('knowledge_pages'), corrected_by: by, corrected_at: AT }],
    ['knowledge_pages', { org_id, file_id, version: 1, page: 2, state: 'read', text: NEVER, read_text: NEVER, confidence: 0.9, read_at: AT }],
    ['library_skills', { id: id(), org_id, name: `skill-${tail.toLowerCase()}`, description: w('library_skills'), state: 'active', last_version: 2, created_by: by }],
    ['knowledge_connections', { id: connection, org_id, kind: 'confluence', name: w('knowledge_connections'), config: { address: 'https://wiki.a.test' }, credential_encrypted: NEVER_HEX, state_map: { 'Ready for review': 'review' }, created_by: by }],
    ['knowledge_connection_tools', { org_id, connection_id: connection, name: 'find_page', title: w('knowledge_connection_tools'), description: NEVER, position: 0, input_schema: {}, does: 'reads', is_on: true }],
    ['knowledge_sources', { id: source_id, org_id, project_id, connection_id: connection, kind: 'confluence', name: w('knowledge_sources'), change_marker: NEVER_HEX, delete_after_days: 30, created_by: by }],
    ['knowledge_source_projects', { org_id, source_id, project_id, shared_by: by }],
    ['knowledge_source_asks', { org_id, project_id, note: w('knowledge_source_asks'), asked_by: by }],
    ['knowledge_threads', { id: id(), org_id, source_id, external_id, url: `https://chat.a.test/${w('knowledge_threads')}`, saved_by: by, saved_at: AT }],
    ['knowledge_meetings', { id: id(), org_id, source_id, external_id, ref: NEVER, name: w('knowledge_meetings'), series: 'Weekly', started_at: AT, ended_at: AT, agreed_by: by, agreed_at: AT, outside_knew: true, brought_at: AT }],
    ['knowledge_recordings', { org_id, file_id, version: 1, content_type: `audio/${w('knowledge_recordings')}`, size_bytes: 4_000_000_000, seconds: 12.5, agreed_by: by, agreed_at: AT }],
    ['knowledge_picture_descriptions', { org_id, file_id, picture_key: 'a'.repeat(32), state: 'confirmed', by_agent: false, description: w('knowledge_picture_descriptions'), decided_by: by, decided_at: AT }],
    ['knowledge_links', { id: id(), org_id, file_id, target_type: 'work_item', target_id: item, created_by: by }],
    ['knowledge_labels', { id: id(), org_id, name: w('knowledge_labels'), origin: 'own', rule: 'search_only', created_by: by, decided_by: by, decided_at: AT }],
    ['document_mark_removals', { org_id, document_id: about.documentId, reason: w('document_mark_removals'), removed_by: by }],
    ['knowledge_removals', { id: removal, org_id, project_id, file_id: id(), reason: 'legal', source_kind: w('knowledge_removals').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40), asked_by: by, versions: 2, bytes: 12, state: 'removed', places_state: 'known', removed_at: AT }],
    ['knowledge_removal_places', { org_id, removal_id: removal, kind: 'comment', object_id: w('knowledge_removal_places'), project_id, passages: 1, chars: 41, current_text: true }],
    ['spec_meeting_readings', { id: reading, org_id, project_id, file_id, file_version: 1, words_hash: 'b'.repeat(64), parts: 1, parts_read: 1, started_by: by, started_at: AT, updated_at: AT, refusal: { code: NEVER } }],
    ['spec_meeting_points', { id: decision, org_id, project_id, reading_id: reading, file_id, part: 0, position: 0, kind: 'todo', text: w('spec_meeting_points'), short: 'Ask', quote: 'Ask them', speaker: `Speaker${tail}`, who: `Who${tail}`, folder: ['Sales'], state: 'open' }],
    ['spec_meeting_questions', { id: id(), org_id, project_id, reading_id: reading, file_id, decision_id: decision, position: 0, text: w('spec_meeting_questions'), answers: [{ answer: 'Yes', text: 'It does' }], state: 'answered', words: 'Yes', answered_by: by, answered_at: AT }],
    ['figma_files', { id: figma, org_id, project_id, connection_id: connection, file_key: `Fk${tail}`, name: w('figma_files'), problem: null, hook_id: id(), hook_external_id: NEVER, hook_secret: NEVER_HEX, created_by: by }],
    ['figma_frames', { id: id(), org_id, project_id, file_id: figma, node_id: '1:2', name: w('figma_frames'), state: 'waiting' }],
    ['measurement_imports', { id: import_, org_id, project_id, digest: (tail === 'Open' ? 'c' : tail === 'Shut' ? 'd' : 'e').repeat(64), row_count: 3, first_day: '2026-11-01', last_day: '2026-11-30', imported_by: by, imported_at: AT }],
    ['measurement_series', { id: id(), org_id, project_id, import_id: import_, place: 0, name_key: w('measurement_series'), summary: { average: 4.5 }, last_day: '2026-11-30', imported_at: AT }],
    ['tracker_projects', { id: tracker, org_id, project_id, connection_id: connection, kind: 'jira', address: 'https://jira.a.test', external_id: `10-${tail}`, key: 'SHOP', name: w('tracker_projects'), shape: { types: [NEVER] }, created_by: by }],
    ['tracker_mappings', { id: id(), org_id, tracker_id: tracker, mapping: { types: { Bug: w('tracker_mappings') } }, saved_by: by, saved_at: AT }],
    ['tracker_sync', { org_id, tracker_id: tracker, ticket_fields: { 'Cost centre': w('tracker_sync') }, hook_id: id(), hook_secret: NEVER_HEX, hook_made_at: AT, updated_by: by, updated_at: AT }],
    ['ticket_agent_projects', { org_id, tracker_id: tracker, assigned: true, accounts: [{ id: 'a9', handle: null, name: w('ticket_agent_projects') }], updated_by: by, updated_at: AT }],
    ['ticket_agent_news', { id: id(), org_id, tracker_id: tracker, address: 'https://jira.a.test', ticket_id: '12', kind: 'comment', change_id: `13${tail}`, account_name: NEVER, told_at: AT, heard_at: AT }],
    ['ticket_agent_runs', { id: agentRun, org_id, tracker_id: tracker, address: 'https://jira.a.test', ticket_id: `12${tail}`, ticket_key: w('ticket_agent_runs'), thread_id: id(), how: 'assigned', asked_by: by, text_digest: '0'.repeat(32), round_at: AT, created_at: AT, updated_at: AT }],
    ['ticket_agent_comments', { id: id(), org_id, tracker_id: tracker, address: 'https://jira.a.test', ticket_id: `12${tail}`, run_id: agentRun, kind: 'question', words: { text: w('ticket_agent_comments') }, digest: '0'.repeat(32), created_at: AT }],
    ['tracker_links', { id: id(), org_id, tracker_id: tracker, project_id, item_id: item, link_id: id(), external_id: 12, key: w('tracker_links'), known: { title: NEVER }, created_at: AT }],
    ['tracker_people', { org_id, address: `https://jira${tail}.a.test`, account_id: 'a1', name: w('tracker_people'), user_id: by, confirmed_by: by, confirmed_at: AT }],
    ['plan_tickets', { id: id(), org_id, tracker_id: tracker, spec_id: spec, level: 'epic', title: w('plan_tickets'), asked_at: AT, asked_title: 'd'.repeat(64), external_id: 9, key: 'SHOP-9', known: { title: NEVER } }],
    ['plan_ticket_runs', { org_id, tracker_id: tracker, spec_id: spec, types: { epic: 'Epic' }, fields: { team: w('plan_ticket_runs') }, refused: [NEVER], state: 'done', asked_by: by, asked_at: AT }],
    ['spec_exports', { id: id(), org_id, project_id, repository_id: id(), spec_ids: [spec], title: w('spec_exports'), base_branch: 'main', branch: 'specs/basket', findings: [NEVER], status: 'opened', created_by: by, finished_at: AT }],
    ['feedback_forms', { org_id, project_id, token: `${NEVER}${tail}`.padEnd(43, 'x'), intro: w('feedback_forms'), updated_by: by }],
    ['feedback_senders', { id: id(), org_id, project_id, name: w('feedback_senders'), public_key: `nfb_${`${NEVER}${tail}`.padEnd(54, 'x')}`, secret_encrypted: NEVER_HEX, secret_made_at: AT, addresses: ['https://shop.a.test'], created_by: by }],
    ['feedback_theme_labels', { org_id, theme_id: theme, label_id: id() }],
    ['feedback_attachments', { id: id(), org_id, item_id: item, name: w('feedback_attachments'), content_type: 'image/png', size_bytes: 10, sha256: 'e'.repeat(64), object_id: id(), status: 'ready', created_by: by }],
    ['theme_proposals', { id: id(), org_id, job_id: id(), item_id: item, new_theme: { title: w('theme_proposals') }, state: 'rejected', decided_by: by, decided_at: AT }],
    ['automation_runs', { id: run, org_id, automation_id: automation, trigger_summary: { kind: w('automation_runs') }, effective_permissions: { [NEVER]: true }, status: 'succeeded', cost_usd: 0.25, requested_by: by }],
    ['automation_note_versions', { org_id, automation_id: automation, version: 1, kind: 'person', changed_by: by, notes: [{ text: w('automation_note_versions') }] }],
    ['automation_pending_calls', { id: id(), org_id, run_id: run, chat_id: id(), message_id: id(), tool: 'add_comment', arguments: { text: NEVER }, reason: NEVER, result: { text: NEVER }, status: 'rejected', note: w('automation_pending_calls'), decided_by: by, expires_at: AT, decided_at: AT }],
  ]
}

/** Tables that belong to the whole organisation: their rows are in the export whatever project a file of theirs is in. */
const OF_THE_ORGANISATION = [
  'library_skills', 'knowledge_connections', 'knowledge_connection_tools', 'knowledge_labels', 'tracker_people', 'feedback_attachments', 'theme_proposals', 'automation_runs', 'automation_note_versions', 'automation_pending_calls',
]
/** Tables whose row is about one file: without that file it says nothing. The others are about a project. */
const OF_A_FILE = [
  'knowledge_files', 'knowledge_versions', 'knowledge_pages', 'knowledge_threads', 'knowledge_meetings', 'knowledge_recordings', 'knowledge_picture_descriptions', 'document_mark_removals',
  'spec_meeting_points', 'spec_meeting_questions',
]
/** The same for tables whose rows have no words. */
const ABOUT_A_FILE_BY_ITS_ID = ['knowledge_links', 'spec_meeting_readings', 'knowledge_similar_files']
/** Rows of one per organisation, or without a word of their own: looked for by what they say. */
const WITHOUT_A_WORD = ['knowledge_source_projects', 'knowledge_similar_files', 'knowledge_links', 'knowledge_label_settings', 'spec_meeting_readings', 'measurement_imports', 'feedback_theme_labels', 'library_settings', 'ticket_agent_settings']

async function newFile(name: string, projectId = p.project.id): Promise<About> {
  const page = await p.note(p.P.lead, projectId, `${name}.md`, `# ${name}\n\nA line.\n`)
  const [row] = (await p.w.t.admin`select document_id as "documentId" from knowledge_files where id = ${page.id}`) as [{ documentId: string }]
  const about = { projectId, fileId: page.id, sourceId: randomUUID(), externalId: `ext-${name}`, documentId: row.documentId }
  await p.w.t.admin`update knowledge_files set source_id = null, external_id = ${about.externalId} where id = ${page.id}`
  return about
}
/** The file comes from its source: written behind the back of the foreign key, as the source is written with the other rows. */
const fromItsSource = (about: About) => p.w.t.admin.begin(async (sql) => {
  await sql.unsafe('set local session_replication_role = replica')
  await sql`update knowledge_files set source_id = ${about.sourceId} where id = ${about.fileId}`
})

/** What people decided about the file itself, and what was found in it. */
async function decideAbout(about: About, tail: string): Promise<void> {
  const by = p.P.lead.userId
  await p.w.t.admin`
    update knowledge_files set description = ${`knowledge_files${tail}`}, withdrawn_at = ${AT}, withdrawn_reason = 'no_longer_applies', withdrawn_by = ${by}, withdrawn_note = ${`Withdrawn${tail}`},
      valid_from = '2026-01-01', valid_to = '2026-12-31', valid_set_by = ${by}, valid_set_at = ${AT}, valid_found_words = ${NEVER},
      owner_label = ${`Keeper${tail}`}, owner_set_by = ${by}, owner_set_at = ${AT}, source_listed = ${NEVER}
    where id = ${about.fileId}`
  await p.w.t.admin`
    update knowledge_versions set source_modified_by = ${`knowledge_versions${tail}`}, personal_data_decision = ${{ reason: `Stays${tail}` }}, personal_data_by = ${by}, personal_data_at = ${AT}
    where file_id = ${about.fileId}`
}

const linesOf = (archive: Record<string, string>, table: string): Fields[] =>
  archive[`tables/${table}.jsonl`]!.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Fields)

describe('knowledge and what comes from outside, in the export of an organisation', () => {
  let archive: Record<string, string>
  let [open, shut, area] = [] as unknown as [About, About, About]
  const everything = () => Object.values(archive).join('\n')

  beforeAll(async () => {
    open = await newFile('Open')
    shut = await newFile('Shut')
    const areaId = await p.areaOf(p.P.lead)
    area = await newFile('Area', areaId)
    for (const [about, tail] of [[open, 'Open'], [shut, 'Shut'], [area, 'Area']] as const) {
      // a project has one of each of these, and Open and Shut are of the same one
      await put(rowsAbout(about, tail).filter(([table]) => tail !== 'Shut' || !['knowledge_source_asks', 'feedback_forms'].includes(table)))
      await fromItsSource(about)
      await decideAbout(about, tail)
    }
    // deleted, and until the purge everything of it is still there
    const gone = await newFile('Gone')
    await decideAbout(gone, 'Gone')
    await put([['knowledge_pages', { org_id: p.A, file_id: gone.fileId, version: 1, page: 1, state: 'read', text: NEVER, read_text: NEVER, confidence: 0.5, read_at: AT, corrected_text: 'ScanGone', corrected_by: p.P.lead.userId, corrected_at: AT }]])
    await p.w.t.admin`update knowledge_files set status = 'deleted' where id = ${gone.fileId}`
    const [low, high] = [open.fileId, shut.fileId].sort() as [string, string]
    const other = await newFile('Other')
    const [a, b] = [open.fileId, other.fileId].sort() as [string, string]
    await put([
      ['knowledge_similar_files', { org_id: p.A, file_id: a, other_id: b, agreement: 97, kept_at: AT }],
      ['knowledge_similar_files', { org_id: p.A, file_id: low, other_id: high, agreement: 96, kept_at: AT }],
      ['knowledge_label_settings', { org_id: p.A, default_rule: 'no_copy', updated_by: p.P.owner.userId }],
      ['ticket_agent_settings', { org_id: p.A, writes_questions: false, updated_by: p.P.owner.userId, updated_at: AT }],
      ['library_settings', { org_id: p.A, review_required: true, scan_level: 'warn', updated_by: p.P.owner.userId }],
    ])
    // only the readers of its source may open it, and the Owner is none of them
    await p.w.t.admin`update knowledge_files set access_state = 'mirrored' where id = ${shut.fileId}`
    archive = await archiveOf(p, 'owner', p.org('/exports'), tmp)
  }, 120_000)

  test('every table has its file, and each word that somebody typed is in it', () => {
    const missing: string[] = []
    for (const [table, file] of Object.entries(KNOWLEDGE_TABLE_FILES)) {
      const lines = linesOf(archive, table)
      expect({ table, rows: lines.length > 0 }).toEqual({ table, rows: true })
      for (const line of lines) expect({ table, keys: Object.keys(line) }).toEqual({ table, keys: [...file.columns] })
      if (WITHOUT_A_WORD.includes(table)) continue
      const word = table === 'knowledge_removals' ? 'knowledge_removalsopen' : `${table}Open`
      if (!archive[`tables/${table}.jsonl`]!.includes(word)) missing.push(table)
    }
    expect(missing).toEqual([])
  })

  test('numbers, days and lists come as they are', () => {
    expect(linesOf(archive, 'knowledge_recordings')[0]).toMatchObject({ seconds: 12.5, agreed_by: p.P.lead.userId, agreed_at: AT })
    expect(Number(linesOf(archive, 'knowledge_recordings')[0]!.size_bytes)).toBe(4_000_000_000)
    expect(linesOf(archive, 'measurement_imports')[0]).toMatchObject({ first_day: '2026-11-01', last_day: '2026-11-30', row_count: 3 })
    expect(linesOf(archive, 'measurement_series')[0]).toMatchObject({ last_day: '2026-11-30', summary: { average: 4.5 } })
    expect(linesOf(archive, 'tracker_links')[0]).toMatchObject({ external_id: '12' })
    expect(linesOf(archive, 'feedback_senders')[0]).toMatchObject({ addresses: ['https://shop.a.test'] })
    expect(linesOf(archive, 'spec_meeting_points')[0]).toMatchObject({ folder: ['Sales'], speaker: 'SpeakerOpen', who: 'WhoOpen' })
    expect(linesOf(archive, 'knowledge_similar_files')).toHaveLength(1)
    expect(linesOf(archive, 'library_settings')).toEqual([expect.objectContaining({ review_required: true, scan_level: 'warn' })])
  })

  test('of each file what people decided about it, and of a scan only what somebody wrote in place of what was read', () => {
    const by = p.P.lead.userId
    expect(linesOf(archive, 'knowledge_files').find((f) => f.id === open.fileId)).toMatchObject({
      project_id: open.projectId, name: 'Open.md', withdrawn_reason: 'no_longer_applies', withdrawn_note: 'WithdrawnOpen', withdrawn_by: by, withdrawn_at: AT, owner_label: 'KeeperOpen', owner_set_by: by,
      valid_from: '2026-01-01', valid_to: '2026-12-31', valid_set_by: by,
    })
    expect(linesOf(archive, 'knowledge_versions').find((v) => v.file_id === open.fileId)).toMatchObject({ version: 1, personal_data_decision: { reason: 'StaysOpen' }, personal_data_by: by })
    expect(linesOf(archive, 'knowledge_pages')).toEqual([
      { org_id: p.A, file_id: open.fileId, version: 1, page: 1, corrected_text: 'knowledge_pagesOpen', corrected_by: by, corrected_at: AT },
    ])
    expect(everything()).not.toMatch(/(knowledge_files|knowledge_versions|Withdrawn|Keeper|Stays|Scan)(Gone|Shut|Area)/)
  })

  test('nothing about a file that the Owner may not open, and nothing of a private area', () => {
    const all = everything()
    const rows = (table: string) => archive[`tables/${table}.jsonl`]!.toLowerCase()
    const ofArea = [area.projectId, area.fileId, area.sourceId, area.documentId]
    expect({
      closedFile: OF_A_FILE.filter((table) => rows(table).includes(`${table}shut`)),
      closedFileById: ABOUT_A_FILE_BY_ITS_ID.filter((table) => rows(table).includes(shut.fileId)),
      privateArea: Object.keys(KNOWLEDGE_TABLE_FILES).filter((table) => !OF_THE_ORGANISATION.includes(table) && [`${table}area`, ...ofArea].some((word) => rows(table).includes(word))),
    }).toEqual({ closedFile: [], closedFileById: [], privateArea: [] })
    expect(['SpeakerShut', 'WhoShut', 'SpeakerArea', 'WhoArea', ...ofArea].filter((word) => all.includes(word))).toEqual([])
  })

  test('no key, no token, no encrypted value, nor what a program outside said', () => {
    const all = everything()
    expect(all.includes(NEVER)).toBe(false)
    expect(all.includes(NEVER_HEX.slice(2, 40))).toBe(false)
  })

  test('a project that keeps no names of who said something: the export keeps none either', async () => {
    await p.w.t.admin`update spec_projects set speaker_names = false where id = ${p.project.id}`
    const again = await archiveOf(p, 'owner', p.org('/exports'), tmp)
    await p.w.t.admin`update spec_projects set speaker_names = true where id = ${p.project.id}`
    expect(linesOf(again, 'spec_meeting_points')[0]).toMatchObject({ text: 'spec_meeting_pointsOpen', speaker: null, who: null })
    expect(Object.values(again).join('\n')).not.toMatch(/SpeakerOpen|WhoOpen/)
  })

  test('a person who asks for their own data finds what they said themselves, and nobody else does', async () => {
    registerKnowledgeWordsExportPart()
    const own = await archiveOf(p, 'lead', '/api/v1/me/export', tmp)
    const [org, ...more] = JSON.parse(own['knowledge-words.json']!) as Array<Record<string, Fields[]>>
    expect(more).toEqual([])
    expect(org).toMatchObject({
      orgId: p.A,
      askedFor: expect.arrayContaining([expect.objectContaining({ projectId: open.projectId, note: 'knowledge_source_asksOpen' })]),
      marksRemoved: expect.arrayContaining([expect.objectContaining({ documentId: open.documentId, reason: 'document_mark_removalsOpen' })]),
      pictures: expect.arrayContaining([expect.objectContaining({ fileId: open.fileId, description: 'knowledge_picture_descriptionsOpen' })]),
      recordings: expect.arrayContaining([{ fileId: open.fileId, version: 1, everybodyAgreedAt: AT }]),
      withdrawals: expect.arrayContaining([{ fileId: open.fileId, note: 'WithdrawnOpen', withdrawnAt: AT }]),
      scans: expect.arrayContaining([{ fileId: open.fileId, version: 1, page: 1, correctedText: 'knowledge_pagesOpen', correctedAt: AT }]),
      personalData: expect.arrayContaining([{ fileId: open.fileId, version: 1, decision: { reason: 'StaysOpen' }, decidedAt: AT }]),
      automations: expect.arrayContaining([expect.objectContaining({ tool: 'add_comment', status: 'rejected', note: 'automation_pending_callsOpen' })]),
    })
    // a file that is closed to them now: what they once wrote about it is closed too
    expect(own['knowledge-words.json']).not.toMatch(/(knowledge_picture_descriptions|knowledge_pages|Withdrawn|Stays)Shut/)
    expect(own['knowledge-words.json']).not.toContain(NEVER)
    expect(JSON.parse((await archiveOf(p, 'owner', '/api/v1/me/export', tmp))['knowledge-words.json']!)).toEqual([])
  })

  test('page after page: no row is lost and none comes twice, whatever a table is ordered by', async () => {
    for (const [table, file] of Object.entries(KNOWLEDGE_TABLE_FILES)) {
      const read = async (limit: number) => {
        const rows: Fields[] = []
        for (let after: Fields | null = null; ; ) {
          const page: Fields[] = await p.w.t.db.withOrg(p.A, (tx) => file.page(tx, after, limit), { name: 'test.export_page', files: { userId: p.P.owner.userId } })
          rows.push(...page)
          if (page.length < limit) return rows.map((r) => JSON.stringify(r))
          after = page[page.length - 1]!
        }
      }
      const whole = await read(1000)
      expect({ table, rows: await read(1) }).toEqual({ table, rows: whole })
    }
  })
})
