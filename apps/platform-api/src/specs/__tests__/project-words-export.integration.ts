/**
 * QAL-4 (#2107) on PostgreSQL: `project-words.json` of a person's own export (specs/project-words-export.ts). The Lead said everything in the
 * project, Eddie the same in the Lead's private area, where he may not be. Each text is a word of its own, so the archive of a person shows whose
 * words it has.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archiveOf } from '../private-areas/__tests__/archive.ts'
import { privateWorld, type PrivateWorld } from '../private-areas/__tests__/world.ts'
import { registerProjectWordsExportPart } from '../project-words-export.ts'

setDefaultTimeout(60_000)

type Row = Record<string, unknown>
type Words = Record<string, Row[]>

const AT = '2026-12-01T10:20:30.123Z'
const DAY = '2026-12-02'
/** Of the organisation, not of a project. */
const OF_THE_ORGANISATION = ['roleRequests', 'joinRequests', 'setupHandovers']

let p: PrivateWorld
let tmp: string
let area: string
let mine: Array<[string, Row]>

/** Written without the rows of other tables that they name; every check of what a column may say holds. */
async function put(rows: ReadonlyArray<[table: string, row: Row]>): Promise<void> {
  await p.w.t.admin.begin(async (sql) => {
    await sql.unsafe('set local session_replication_role = replica')
    for (const [table, fields] of rows) {
      const row = { org_id: p.A, ...fields }
      const names = Object.keys(row).map((c) => `"${c}"`).join(', ')
      await sql.unsafe(`insert into ${table} (${names}) select ${names} from jsonb_populate_record(null::${table}, $1::text::jsonb)`, [JSON.stringify(row)])
    }
  })
}

/** What `by` wrote in a project, in everything that the file has. */
function saidBy(by: string, project_id: string, tail: string): Array<[string, Row]> {
  const [drawing, shared] = Array.from({ length: 2 }, () => randomUUID())
  const own = (row: Row): Row => ({ id: randomUUID(), project_id, ...row })
  const at = { created_at: AT, updated_at: AT }
  return [
    ['work_item_comments', own({ item_id: randomUUID(), author_user_id: by, source: 'person', body: `Comment on work ${tail}`, ...at })],
    ['spec_drawings', own({ id: drawing, kind: 'clickable', title: 'Checkout', ...at })],
    ['spec_drawing_comments', { id: randomUUID(), drawing_id: drawing, version: 1, body: `Comment on a drawing ${tail}`, author_id: by, created_at: AT }],
    ['spec_drawing_versions', { drawing_id: drawing, number: 1, html: '<p>x</p>', is_by_agent: false, note: `A larger button ${tail}`, marks: [], reaches: [], made_by: by, made_at: AT, kept_at: AT }],
    ['open_point_events', own({ point_id: randomUUID(), event: 'comment', body: `Comment on a point ${tail}`, source: 'person', created_by: by, created_at: AT })],
    ['open_point_events', own({ point_id: randomUUID(), event: 'decided', reason: `Why it was decided ${tail}`, source: 'person', created_by: by, created_at: AT })],
    ['open_point_events', own({ point_id: randomUUID(), event: 'assigned', source: 'person', created_by: by, created_at: AT })],
    ['spec_phase_approvals', own({ spec_id: randomUUID(), phase: 'design', source: 'person', version_id: randomUUID(), revision: 3, step_id: 'legal', step_name: 'Legal', note: `Approved with a note ${tail}`, user_id: by, created_at: AT })],
    ['spec_phase_reopens', own({ spec_id: randomUUID(), phase: 'design', source: 'person', cause: 'person', phases: ['design'], reason: `Opened again ${tail}`, reopened_by: by, created_at: AT })],
    ['change_requests', own({ number: 900 + tail.length, title: `Pay later ${tail}`, asked_by: `The bank ${tail}`, why: `A new law ${tail}`, what: `One more field ${tail}`, source: 'person', state: 'draft', created_by: by, ...at })],
    ['change_request_decisions', own({ request_id: randomUUID(), step_id: 'legal', step_name: 'Legal', decision: 'refused', reason: `Too expensive ${tail}`, source: 'person', user_id: by, created_at: AT })],
    ['work_items', own({ number: 900 + tail.length, title: 'A work item', status: 'blocked', blocked_reason: `No access ${tail}`, blocked_by: by, blocked_source: 'person', ...at })],
    ['requirement_sources', own({ document_id: randomUUID(), anchor: 'REQ-1', kind: 'work_item', source: 'person', confirm_note: `Still true ${tail}`, confirmed_by: by, confirmed_at: AT, created_at: AT })],
    ['requirement_source_shared', { source_id: randomUUID(), project_id, shared_id: shared, version: 2, named: {}, different_version: 2, different_reason: `Ours is stricter ${tail}`, different_by: by, different_at: AT }],
    ['shared_requirements', own({ id: shared, anchor: 'REQ-1', anchor_text: 'Log it', requirement_id: 'REQ-1', title: 'Log it', version: 2, changed_at: AT, withdrawn_note: `Nobody needs it ${tail}`, withdrawn_by: by, withdrawn_at: AT, created_at: AT })],
    ['spec_releases', own({ name: `3.1 ${tail}`, kind: 'baseline', state: 'planned', deleted_at: AT, deleted_by: by, delete_reason: `Made by mistake ${tail}`, ...at })],
    ['feedback_theme_decisions', own({ theme_id: randomUUID(), decision: 'no', reason: `Too few people ${tail}`, decided_by: by, decided_at: AT })],
    ['feedback_theme_answers', own({ theme_id: randomUUID(), answer: 'not_now', look_again_on: DAY, reason: `After the summer ${tail}`, decided_by: by, decided_at: AT })],
    ['feedback_theme_cases', { theme_id: randomUUID(), project_id, state: 'yes', result: 'partly', result_note: `Half of them came back ${tail}`, result_by: by, result_at: AT, ...at }],
    ['guest_invitations', own({ email: `guest-${tail.toLowerCase()}@example.test`, token_hash: `\\x${randomUUID().replaceAll('-', '').repeat(2)}`, message: `Please read the design ${tail}`, invited_by: by, created_at: AT, expires_at: AT })],
  ]
}

const wordsOf = async (who: 'lead' | 'eddie' | 'owner'): Promise<Array<{ orgId: string } & Words>> => JSON.parse((await archiveOf(p, who, '/api/v1/me/export', tmp))['project-words.json']!) as Array<{ orgId: string } & Words>
const rowOf = (table: string): Row => mine.find(([name]) => name === table)![1]

beforeAll(async () => {
  registerProjectWordsExportPart()
  p = await privateWorld()
  tmp = mkdtempSync(join(tmpdir(), 'project-words-'))
  area = await p.areaOf(p.P.lead)
  mine = saidBy(p.P.lead.userId, p.project.id, 'Lead')
  await put([...mine, ...saidBy(p.P.eddie.userId, area, 'Eddie')])
  const by = p.P.lead.userId
  await put([
    ['role_requests', { id: randomUUID(), user_id: by, note: 'I look after the releases', created_at: AT, expires_at: AT }],
    ['join_requests', { id: randomUUID(), user_id: by, email: 'lead@example.test', note: 'I am new here', created_at: AT, expires_at: AT }],
    ['setup_handovers', { id: randomUUID(), step: 'git', email: 'admin@example.test', token_hash: `\\x${randomUUID().replaceAll('-', '').repeat(2)}`, handed_by: by, note: 'Please connect GitLab', created_at: AT, expires_at: AT }],
  ])
}, 120_000)
afterAll(async () => {
  rmSync(tmp, { recursive: true, force: true })
  await p?.close()
}, 60_000)

describe('what a person wrote in projects, in their own export', () => {
  test('is each word that they typed, with what it was about and when', async () => {
    const own = await wordsOf('lead')
    expect(own.map((o) => o.orgId)).toEqual([p.A])
    const { orgId: _, ...words } = own[0]!
    const id = expect.any(String)
    const project = { projectId: p.project.id }
    expect(words).toEqual({
      workItemComments: [{ ...project, workItemId: id, body: 'Comment on work Lead', createdAt: AT }],
      drawingComments: [{ ...project, drawingId: id, version: 1, body: 'Comment on a drawing Lead', createdAt: AT }],
      drawingVersions: [{ ...project, drawingId: id, version: 1, note: 'A larger button Lead', madeAt: AT }],
      openPoints: expect.arrayContaining([
        { ...project, openPointId: id, event: 'comment', body: 'Comment on a point Lead', reason: null, createdAt: AT },
        { ...project, openPointId: id, event: 'decided', body: null, reason: 'Why it was decided Lead', createdAt: AT },
      ]),
      approvals: [{ ...project, specId: id, phase: 'design', step: 'Legal', revision: expect.anything(), note: 'Approved with a note Lead', createdAt: AT, withdrawnAt: null }],
      reopened: [{ ...project, specId: id, phase: 'design', reason: 'Opened again Lead', createdAt: AT }],
      changeRequests: [{ ...project, number: 904, title: 'Pay later Lead', askedBy: 'The bank Lead', why: 'A new law Lead', what: 'One more field Lead', createdAt: AT }],
      changeRequestDecisions: [{ ...project, requestId: id, step: 'Legal', decision: 'refused', reason: 'Too expensive Lead', createdAt: AT }],
      blocked: [{ ...project, workItemId: id, reason: 'No access Lead' }],
      sources: [{ ...project, documentId: id, note: 'Still true Lead', confirmedAt: AT }],
      sharedRequirements: [{ ...project, sharedId: id, reason: 'Ours is stricter Lead', saidAt: AT }],
      withdrawnRequirements: [{ ...project, sharedId: id, note: 'Nobody needs it Lead', withdrawnAt: AT }],
      deletedReleases: [{ ...project, name: '3.1 Lead', reason: 'Made by mistake Lead', deletedAt: AT }],
      feedbackDecisions: [{ ...project, themeId: id, decision: 'no', reason: 'Too few people Lead', decidedAt: AT }],
      feedbackAnswers: [{ ...project, themeId: id, answer: 'not_now', reason: 'After the summer Lead', decidedAt: AT }],
      feedbackResults: [{ ...project, themeId: id, result: 'partly', note: 'Half of them came back Lead', saidAt: AT }],
      roleRequests: [{ note: 'I look after the releases', createdAt: AT }],
      joinRequests: [{ note: 'I am new here', createdAt: AT }],
      setupHandovers: [{ step: 'git', note: 'Please connect GitLab', createdAt: AT }],
      guestInvitations: [{ ...project, message: 'Please read the design Lead', createdAt: AT }],
    } as never)
    // an event without words is not one of them
    expect(words.openPoints).toHaveLength(2)
  })

  test('has nothing of a private area that is closed to them, nor of what somebody else wrote', async () => {
    expect(await wordsOf('eddie')).toEqual([])
    expect(await wordsOf('owner')).toEqual([])
    // the same words are there once the area is a project like others: it is the lock that keeps them out
    await p.w.t.admin`update spec_projects set kind = 'project', private_of = null, private_to = null where id = ${area}`
    try {
      const { orgId: _, ...own } = (await wordsOf('eddie'))[0]!
      expect(Object.entries(own).filter(([, rows]) => rows.length === 0).map(([part]) => part)).toEqual(OF_THE_ORGANISATION)
      expect(JSON.stringify(own)).not.toContain('Lead')
    } finally {
      await p.w.t.admin`update spec_projects set kind = 'private', private_of = ${p.project.id}, private_to = ${p.P.lead.userId} where id = ${area}`
    }
  })

  test('has nothing that the agent, an automation or the service wrote for them; what a program of theirs wrote is there', async () => {
    const again = (table: string, fields: Row): [string, Row] => [table, { ...rowOf(table), id: randomUUID(), ...fields }]
    await put([
      again('work_item_comments', { source: 'agent', body: 'Not their words' }),
      again('work_item_comments', { source: 'mcp', body: 'From a program of theirs' }),
      again('open_point_events', { source: 'system', body: 'Not their words' }),
      again('spec_phase_approvals', { step_id: 'import', source: 'import', note: 'Not their words' }),
      again('spec_phase_reopens', { source: 'agent', reason: 'Not their words' }),
      again('change_requests', { number: 990, source: 'agent', why: 'Not their words' }),
      again('change_request_decisions', { source: 'automation', reason: 'Not their words' }),
      again('work_items', { number: 991, blocked_source: 'automation', blocked_reason: 'Not their words' }),
      ['spec_drawing_versions', { ...rowOf('spec_drawing_versions'), number: 2, is_by_agent: true, note: 'Not their words' }],
    ])
    const [own] = await wordsOf('lead')
    expect(JSON.stringify(own)).not.toContain('Not their words')
    expect(own!.workItemComments!.map((c) => c.body).sort()).toEqual(['Comment on work Lead', 'From a program of theirs'])
  })

  test('a secret in their words is taken out, as in every export', async () => {
    const token = `ghp_${'a1B2'.repeat(9)}`
    await put([['work_item_comments', { ...rowOf('work_item_comments'), id: randomUUID(), body: `Use ${token} for it` }]])
    const [own] = await wordsOf('lead')
    expect(JSON.stringify(own)).not.toContain(token)
    expect(own!.workItemComments!.some((c) => /^Use .*REDACTED.* for it$/.test(c.body as string))).toBe(true)
  })

  test('leaves out an organisation that is deleted', async () => {
    await p.w.t.admin`update organizations set deleted_at = now() where id = ${p.A}`
    expect(await wordsOf('lead')).toEqual([])
    await p.w.t.admin`update organizations set deleted_at = null where id = ${p.A}`
  })
})
