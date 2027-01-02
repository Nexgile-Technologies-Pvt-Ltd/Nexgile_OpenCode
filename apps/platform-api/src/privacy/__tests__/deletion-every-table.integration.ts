/**
 * Somebody who stands in every table is deleted, and an organisation with something in every table (END-3, #2213). fill-every-table.ts makes the rows from
 * what the database says about itself, so a new table and a new column are in this test without a line here. After the job no row may name the
 * person or hold a word of the organisation. What stays has its reason here, and the data inventory says it to customers. Before that the person
 * has another name for a moment (END-5), and no row may hold the old one.
 *
 * What lies outside the database, such as files, volumes and Runtimes that we host, is in privacy.integration.ts and studio/hosted.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { createAuditSink } from '../../audit/sink.ts'
import { registerAutomationDeletionStep } from '../../automations/privacy.ts'
import { testConfig } from '../../config.ts'
import { registerFeedbackDeletionStep } from '../../feedback/privacy.ts'
import { registerOAuthDeletionStep } from '../../modules/oauth/deletion.ts'
import { registerHandoverRenameStep } from '../../handover/renamed.ts'
import { registerNotificationsDeletionStep } from '../../notifications/privacy.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { createSpecsFixture, type SpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { registerAgentChatDeletionStep } from '../../specs/agent-chat/privacy.ts'
import { startApprovals } from '../../specs/approvals.ts'
import { registerCommentsDeletionStep } from '../../specs/comments-privacy.ts'
import { registerPageAlertsDeletionStep } from '../../specs/page-alerts/privacy.ts'
import { registerQuestionSetsDeletionStep } from '../../specs/question-sets/privacy.ts'
import { registerRuleChecksDeletionStep } from '../../specs/rule-checks/privacy.ts'
import { registerStudioDeletionStep } from '../../studio/privacy.ts'
import { type DeletionDeps, runDueDeletions } from '../deletion-job.ts'
import { privacyMetricsFor } from '../metrics.ts'
import { writeNewName } from '../renamed.ts'
import { Filler, type FillOptions, madeWhole, readCatalogue, type Table, withoutChecks } from './fill-every-table.ts'

setDefaultTimeout(180_000)

const DAY = 86_400_000
const NAME = 'Zacharias Quillfeather'

/** A column without a reference to `users` whose name says that it holds a person. */
const SAYS_PERSON = /(_by|user_id|person|people|person_id|who|actor_id|mentions|requested_of|deciders|authors|authors_since_version)$/
/** Its name says so, and it holds something else. */
const NOT_A_PERSON = new Set([
  // the turn of a process that works on the row
  ...['cowork_chat_events', 'cowork_chat_messages', 'cowork_task_checks', 'cowork_task_queues', 'page_take_pages', 'studio_hosted', 'studio_trials', 'ticket_agent_news'].map((table) => `${table}.held_by`),
  ...['plan_ticket_runs.turn_by', 'tracker_sync.send_by'],
  // a suggestion that settled the thread, and a comment that offers a change
  ...['spec_comment_threads.settled_by', 'spec_comment_threads.offer_by'],
])
/** A column with the name of a person, beside their id: not the name of a branch, or of the token or tool that a thread came from. */
const PERSON_NAME = /^(?:person|actor|from)_name$/
const NOT_A_PERSONS_NAME = new Set(['cowork_threads.from_name', 'cowork_thread_messages.from_name'])

/** What still names a person whose account is gone, and why. Each one stands in docs/privacy/data-inventory.md. */
const STAYS: Record<string, string> = {
  'activity_events.object_id': 'what was done with their membership, by its id: goes after its retention',
  'spec_activity.object_id': 'the same in a project',
  'audit_events.target_id': 'the audit log says for its time what was done with the account, by its id, without a name',
  'audit_events.details': 'the same',
  'deletion_requests.subject_id': 'the proof that the deletion happened: ids and times',
  'deletion_requests.requested_by': 'the same',
  'relay_tunnels.person': 'an open connection: the row goes with it, or three minutes after its process did',
  'studio_hosted_doors.person_name': 'whom of us a customer let look at their Runtime: the customer keeps who could see their data',
}

/** What still has the old name when somebody has another one from today, and why. docs/agents/another-name.md says it to customers. */
const KEEPS_THE_NAME: Record<string, string> = {
  'studio_hosted_doors.person_name': 'one of us, whom a customer let look at their Runtime on that day',
}

/** Tables to which a row of an organisation leads, and which are not of the organisation. */
const NOT_OF_AN_ORGANISATION: Record<string, string> = {
  plans: 'what Nexgile sells',
  user_sessions: 'the sign-in of a person, whose account stays',
  push_devices: 'a phone or browser of a person, whose account stays',
  push_keys: 'a key of the platform',
}

let t: PlatformTestDb
let f: SpecsFixture
let tables: Map<string, Table>
let deps: DeletionDeps
let off: () => void
const captured = createCapturingLogger({ env: 'test', version: 'test' })

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  tables = await readCatalogue(t.admin)
  await withoutChecks(t.admin, ['deletion_requests'])
  const auditSink = createAuditSink({ db: t.db, env: 'test' })
  const config = testConfig()
  // the steps and the hooks of main.ts that take a person out of rows
  registerOAuthDeletionStep()
  registerCommentsDeletionStep()
  registerRuleChecksDeletionStep()
  registerPageAlertsDeletionStep()
  registerAgentChatDeletionStep()
  registerQuestionSetsDeletionStep()
  registerFeedbackDeletionStep()
  registerNotificationsDeletionStep()
  registerHandoverRenameStep()
  registerStudioDeletionStep()
  registerAutomationDeletionStep(() => ({
    audit: auditSink, notifier: { notify: async () => ({ created: 0 }) }, now: () => Date.now(), log: captured.logger, featureEnabled: () => true,
    limits: { projectMax: 50, orgRunsPerHour: 50, disabled: false, jobMaxCostUsd: 1, cloudRunMaxCostUsd: 1 },
  }) as never)
  off = startApprovals({ events: { onActivityJob: async () => {} } } as never)
  const nothing = async () => ({ objects: 0, versions: 0, replicaVersions: 0, rows: 0 })
  deps = {
    db: t.db, config, logger: captured.logger, auditSink, now: () => Date.now(), snapshots: null, metrics: privacyMetricsFor(new MetricsRegistry()),
    runners: { provider: null, machines: null, kick: async () => {}, transferAgentWorkspace: async () => {}, config: config.runners },
    storageDeletion: { deleteForUser: nothing, deleteForOrg: nothing, deleteForWorkspace: nothing },
    keys: { deleteOrgSecrets: async () => 0, deleteWorkspaceSecrets: async () => 0 },
    git: { signer: { jwt: async () => 'made-up', auth: async () => ({ kind: 'jwt', jwt: 'made-up', again: async () => null }) }, client: { request: async () => ({}) } },
  } as unknown as DeletionDeps
})
afterAll(async () => {
  off?.()
  await t?.drop()
})

const hasReference = (table: Table, column: string) => table.references.some((r) => r.columns.includes(column))

/** Something in every table of the organisation. What the fixture has already stays as it is, and the audit log writes itself. */
async function fill(options: Partial<FillOptions>): Promise<Filler> {
  const skip = new Set(['memberships', 'deletion_requests', 'audit_events', 'audit_seals', 'audit_anchors', 'audit_chain_heads', 'audit_export_locks'])
  const filler = new Filler(t.admin, tables, { orgId: f.orgA.id, userId: f.people.commenter.userId!, skip, ...options })
  await filler.fill()
  expect(Object.fromEntries(filler.refused)).toEqual({})
  await madeWhole(t.admin)
  return filler
}

/** The columns that hold one of these texts, each with its table. */
async function columnsWith(texts: readonly string[]): Promise<string[]> {
  const found = new Set<string>()
  for (const { name } of tables.values()) {
    const rows = (await t.admin.unsafe(`select x.key, x.value from "${name}" r, jsonb_each_text(to_jsonb(r)) x where x.value ~ $1`, [texts.join('|')])) as Array<{ key: string }>
    for (const { key } of rows) found.add(`${name}.${key}`)
  }
  return [...found].sort()
}

async function deleted(type: 'user' | 'org', id: string): Promise<void> {
  const request = Bun.randomUUIDv7()
  const now = Date.now()
  await t.admin`
    insert into deletion_requests (id, subject_type, subject_id, subject_org_id, requested_by, source, requested_at, hard_delete_after, status, targets, steps)
    values (${request}, ${type}, ${id}, ${type === 'org' ? id : null}, ${type === 'user' ? id : null}, 'account', ${new Date(now - 8 * DAY)}, ${new Date(now - DAY)}, 'scheduled', '{}'::jsonb, '{}'::jsonb)`
  await runDueDeletions(deps, new Date(now), captured.logger, { only: request })
  const [{ status, steps }] = (await t.admin`select status, steps from deletion_requests where id = ${request}`) as [{ status: string; steps: Record<string, { status: string; error?: string }> }]
  expect(Object.entries(steps).filter(([, step]) => step.status !== 'done').map(([name, step]) => `${name}: ${step.error}`)).toEqual([])
  expect(status).toBe('done')
}

describe('a person who stands in every table', () => {
  test('what these lists name is there', () => {
    const all = [...tables.values()].flatMap((table) => table.columns.map((column) => `${table.name}.${column.name}`))
    expect([...NOT_A_PERSON, ...NOT_A_PERSONS_NAME, ...Object.keys(STAYS)].filter((name) => !all.includes(name))).toEqual([])
    expect(Object.keys(NOT_OF_AN_ORGANISATION).filter((name) => tables.get(name)?.columns.some((column) => column.name === 'org_id') !== false)).toEqual([])
  })

  test('is named in no row after their account is deleted, but where the reason stands here', async () => {
    const { commenter, owner } = f.people
    const id = commenter.userId!
    await t.admin`update users set display_name = ${NAME} where id = ${id}`
    await fill({
      fixed: (name) => {
        const row: Record<string, unknown> = {}
        const table = tables.get(name)!
        for (const { name: column, type, values } of table.columns) {
          if (hasReference(table, column)) continue
          if (/^uuid(\[\])?$/.test(type) && SAYS_PERSON.test(column) && !NOT_A_PERSON.has(`${name}.${column}`)) row[column] = type === 'uuid' ? id : [id]
          if (type === 'text' && values === null && PERSON_NAME.test(column) && !NOT_A_PERSONS_NAME.has(`${name}.${column}`)) row[column] = NAME
        }
        // their own workspaces go by a request of their own
        if (name === 'workspaces') row.owner_user_id = owner.userId
        return Object.keys(row).length > 0 ? row : null
      },
      // whose yes a step of the way to live wants
      shape: (table, column, word) => (table === 'studio_ways' && column === 'steps' ? [{ id: word, needs: { people: [id] } }] : undefined),
    })
    // every project keeps an owner
    await t.admin`update memberships set role = 'owner' where org_id = ${f.orgA.id} and user_id = ${owner.userId}`
    await t.admin`
      insert into spec_project_members (org_id, project_id, user_id, role) select org_id, id, ${owner.userId}, 'owner' from spec_projects
      on conflict (project_id, user_id) do update set role = 'owner'`
    const before = await columnsWith([id, NAME])
    expect(before.length).toBeGreaterThan(700)
    expect(before).toContain('studio_ways.steps')

    // they have another name from today: no table holds the old one beside their id any more (renamed.ts)
    const after = 'Zenobia Inkwell'
    await t.admin`update users set display_name = ${after} where id = ${id}`
    await writeNewName(t.db, id, NAME)
    expect((await columnsWith([NAME])).filter((name) => !(name in KEEPS_THE_NAME))).toEqual([])
    expect(await columnsWith([after])).toEqual(expect.arrayContaining(['notifications.actor_name', 'handover_things.from_name', 'users.display_name']))
    await t.admin`update users set display_name = ${NAME} where id = ${id}`
    await writeNewName(t.db, id, after)
    expect(await columnsWith([after])).toEqual([])

    await t.admin`update users set deleted_at = now() where id = ${id}`
    await deleted('user', id)
    expect((await columnsWith([id, NAME])).filter((name) => !(name in STAYS))).toEqual([])
  })
})

describe('an organisation with something in every table', () => {
  test('leaves nothing in any table but the proof that it was deleted, and a name that stays taken', async () => {
    const id = f.orgA.id
    const { words } = await fill({ userId: f.people.owner.userId! })
    expect(words.size).toBeGreaterThan(3_000)
    expect((await columnsWith(['zq[0-9a-z]+qz', id])).length).toBeGreaterThan(2_000)
    const others = async () => {
      const [{ n }] = (await t.admin`select (select count(*) from spec_projects where org_id = ${f.orgB.id}) + (select count(*) from memberships where org_id = ${f.orgB.id}) as n`) as [{ n: string }]
      return Number(n)
    }
    const beside = await others()
    expect(beside).toBeGreaterThan(0)

    await t.admin`update organizations set deleted_at = now() where id = ${id}`
    await deleted('org', id)
    const left = (await columnsWith(['zq[0-9a-z]+qz', id])).filter((name) => !(name.split('.')[0]! in NOT_OF_AN_ORGANISATION))
    // the proof that it was deleted, and the name in the rules of its cloud, which nobody else may ever get (docs/adr/0053)
    expect(left).toEqual(['deletion_requests.subject_id', 'deletion_requests.subject_org_id', 'identity_names.name', 'identity_names.org_id'])
    expect(await others()).toBe(beside)
  })
})
