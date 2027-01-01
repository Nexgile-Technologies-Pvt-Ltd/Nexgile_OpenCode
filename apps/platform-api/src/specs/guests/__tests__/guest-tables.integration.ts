/**
 * SGN-10: the database shows a guest with a role on a project nothing of the organisation itself, also when a read forgets to ask
 * (docs/adr/0028-guests-of-a-project.md). Every table of an organisation has one of two restrictive policies: `area_limit`, which
 * shows them the rows of their project, or `guest_limit`, which shows them none, or only their own.
 *
 * A new table fails here until it has one of them, or a line that says why it needs none.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { areaWorld, type AreaWorld } from '../../areas/__tests__/world.ts'
import { createProject, putMember } from '../../store.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
beforeAll(async () => {
  s = await areaWorld()
}, 120_000)
afterAll(() => s?.w.close(), 60_000)

/** Tables of an organisation that a transaction of such a guest reads whole. */
const WITHOUT: Record<string, string> = {
  // each request and job of the guest writes to them or decides with them, and no route open to a guest answers their rows
  activity_events: 'what happened in the organisation: written by a guest\'s changes too, read by its owners and admins',
  audit_events: 'the audit log: written by a guest\'s changes too, read by the organisation\'s owners and admins',
  connection_refusals: 'how often an email or a message of a chat was not taken on a day (SWI-2): counts and a word of ours, read by those who run the product',
  connection_tries: 'a try of a connection with a real account (SWI-2): the same',
  connection_try_steps: 'what each step of it counted: the same',
  email_outbox: 'emails to send: written in the transaction of what they tell of, read by the job that sends them',
  knowledge_labels: 'names and rules of confidentiality labels (SRC-15): a file the guest sees names its labels, and they decide what its agent may read; no route open to a guest lists them',
  knowledge_label_settings: 'the rule for labels nobody decided on, and whether every label of Confluence counts: the same',
  agent_commits: 'whose name stands on a commit of an agent (PRQ-6): only Settings, Git and the person\'s own page read it, which are closed to a guest',
  cowork_threads: 'the threads of agents in workspaces (THR-1), which a guest never has a place in: every route about them is closed to a guest',
  cowork_thread_changes: 'what became of a thread: the same',
  cowork_thread_files: 'what was sent to a thread: the same',
  cowork_thread_messages: 'messages to a thread: the same',
  cowork_callback_hosts: 'the hosts of callers that hear of threads: an administrator allows them',
  cowork_closed_doors: 'the ways in for threads that an administrator closed: only Settings, API tokens reads them, which is closed to a guest',
  cowork_thread_callbacks: 'where the changes of a thread are sent: the same as the thread',
  cowork_thread_calls: 'what was sent there: the same',
  api_token_workspaces: 'the workspaces of a service token: an administrator names them',
  feature_join_rows: 'what joining two pages of a feature changed (DPH-7): read by the code that takes it back, together with `feature_joins`, which has the filter',
  git_person_apps: 'with which app people connect their account at a Git server (PRQ-6): only Settings, Git reads it, and it is closed to a guest',
  person_git_accounts: 'the account of a person at a Git server: the policy `person_reads` and every route show it to that person alone',
  commit_signing_keys: 'the keys that sign commits (PRQ-7): the public halves are for every member of the organisation and closed to a guest, a person\'s own is on their page alone',
  person_git_sign_ins: 'a sign-in there that is under way: the same',
  push_messages: 'messages to the devices of a person: written in the transaction of what they tell of, read by the job that sends them',
  push_deliveries: 'where each of them went: the same',
  jobs: 'work to do: written in the transaction that asks for it, read by the worker',
  outside_action_kinds: 'which kinds of action in other systems the organisation allows (NXT-1): names of kinds alone; every route about such actions is closed to a guest',
  ticket_agent_settings: 'what an agent may write into tickets (DOR-7): only the organisation\'s settings show it, which are closed to a guest',
  ticket_agent_projects: 'which tickets of a tracker start work, without a word of a ticket: the same',
  ticket_agent_news: 'what a webhook said of a ticket, by ids (DOR-7): read by the job that looks at the ticket',
  ticket_agent_runs: 'which thread of Cowork works on a ticket (DOR-7): read by the jobs of the ticket, and by the question whether a proposal may be taken back',
  ticket_agent_comments: 'what the agent wrote into a ticket (DOR-7): read by the same jobs, and by the page of a ticket only to leave these comments out',
  meeting_arrivals: 'meetings that a member may bring in (KNW-6): the policy `own_rows` shows them to that person alone, whoever else reads',
  meeting_choices: 'which meetings a member lets come: the same',
  notifications: 'told in the transaction of what happened; the inbox reads the caller\'s own, by user',
  objects: 'stored files by address: read with the attachment or knowledge file that the guest sees',
  org_keys: 'wrapped keys, with which the platform opens what the guest may read; no route answers them',
  org_plans: 'the limits of the plan, checked with each change',
  org_address_lists: 'whether the organisation is reached from its own addresses alone (CTL-4): each request of the guest is decided with it, and no route open to a guest answers it',
  org_address_ranges: 'those addresses: the same',
  org_slugs: 'the addresses the organisation had, one of which they came by',
  organizations: 'its name and address, which stands above their project',
  quota_notices: 'which notice of a limit was sent',
  published_page_edits: 'ids and sums of changes on published pages (SRC-18): written and read by the job that publishes, and counted together with `published_pages`, which has the filter',
  relay_nonces: 'the requests of a relay in the last minutes, so that none counts twice (SRC-10)',
  relay_orders: 'encrypted orders to a relay and their answers (SRC-10): read by the relay and by the job that waits',
  relay_parts: 'encrypted parts of the answer to such an order, for milliseconds (RPO-9): read by the request of the workspace that waits for them, which has the order already',
  relay_system_openings: 'for which workspaces a system in the company\'s network is open (MCH-12): only its Owners and Admins see that',
  relay_system_uses: 'who used such a system how much (MCH-12): only its Owners and Admins see that',
  relay_systems: 'the systems in the company\'s network that a relay offers (MCH-12): only its Owners and Admins see one; a workspace hears of the names that are open for it',
  relay_tunnel_parts: 'encrypted parts of what a program in a workspace and such a system say, for milliseconds (MCH-12): read by the service alone',
  relay_tunnels: 'the connections of programs in workspaces to such systems that are open now (MCH-12): read by the service alone',
  relays: 'the program of a connection of the organisation (SRC-10): only its Owners and Admins see one, and no such route is open to a guest',
  shared_requirement_versions: 'read of a place of use in their project, which says what the newest version changed (SGN-6); no route open to a guest lists them',
  shared_requirements: 'the same',
  settings_marks: 'which setting of the organisation a token keeps in code (CLI-10): read by the settings alone, which are closed to a guest',
  setup_handovers: 'a step of the setup handed to somebody by email, who may be such a guest: found by its link or by the person who accepted it; the routes that list them are closed to a guest',
  storage_usage: 'how much is stored, checked with each upload',
  usage_daily: 'what is used, checked with each answer of the agent',
  usage_events: 'what is used, written with each answer of the agent',
  org_directory_people: "the people of the company's directory: no route that a guest may call reads them",
  org_directory_groups: "the groups of the company's directory: the same",
  org_directory_members: 'who is in them: the same',
  // the agent of a guest, where the organisation allows it, answers with them; the routes about them are closed
  org_agent_limits: 'what the agents may spend, which holds for what a guest asks for, too',
  spend_budgets: 'the budgets in money: the same',
  spend_buckets: 'what was spent, summed with each answer of the agent',
  spend_entries: 'what was spent, written with each answer of the agent',
  spend_group_budgets: 'the budgets of groups: read with each answer of the agent; the routes ask for the right to see them',
  spend_group_choices: 'which group of somebody counts, read with each answer of the agent',
  spend_group_notices: 'which warning of a budget of a group was told, written with the use that reached it',
  spend_groups: 'the names of groups that use was recorded for, written with each answer of the agent',
  spend_notices: 'which warning of a budget was told, written with the use that reached it',
  spend_orgs: 'the number of the last change of a budget, read with each answer of the agent',
  spend_places: 'what a chat is called, written when a turn in a workspace ends',
  spend_purses: 'what is held for an answer of the agent',
  spend_requests: 'who asked for more of a budget: a guest reads and writes their own through the routes, and what was given is read with each answer of the agent',
  org_ai_connection_workspaces: 'which AI connection answers',
  org_ai_connections: 'which AI connection answers; its key is encrypted',
  org_ai_policies: 'which models may answer',
  org_ai_settings: 'which AI connection answers',
  org_word_templates: 'the template of the Word files a guest makes from a document',
}

describe('the filter for guests with a role on a project', () => {
  test('is on every table of an organisation, or the table says why not', async () => {
    const rows = (await s.w.t.admin`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relkind in ('r', 'p') and not c.relispartition and has_table_privilege('nexgile_app', c.oid, 'select')
        and (c.relname = 'organizations' or exists (select 1 from pg_attribute a where a.attrelid = c.oid and not a.attisdropped and a.attname = 'org_id'))
        and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname in ('area_limit', 'guest_limit'))
      order by 1`) as Array<{ name: string }>
    expect(rows.map((r) => r.name)).toEqual(Object.keys(WITHOUT).sort())
  })

  test('only takes away, for reads of the platform, and lets everybody who is no such guest through first', async () => {
    const rows = (await s.w.t.admin`
      select tablename as name, permissive, cmd, roles::text as roles, qual from pg_policies where schemaname = 'public' and policyname = 'guest_limit' order by 1`) as Array<{ name: string; permissive: string; cmd: string; roles: string; qual: string }>
    expect(rows.length).toBeGreaterThan(40)
    for (const { name, permissive, cmd, roles, qual } of rows)
      expect({ name, permissive, cmd, roles, open: /^\(+ SELECT guest_open\(\) AS guest_open\)/.test(qual) }).toEqual({ name, permissive: 'RESTRICTIVE', cmd: 'SELECT', roles: '{nexgile_app}', open: true })
  })

  test('the rows of a part are only asked for beside the whole projects of the person', async () => {
    // `area_items()` and the like hold what is in somebody's part. Alone they hide a project that a guest, or a member with a part elsewhere, has whole.
    const rows = (await s.w.t.admin`
      select tablename as name, coalesce(qual, '') as qual from pg_policies where schemaname = 'public' and policyname like 'area_%' and qual ~ 'area_(items|documents|specs|cases|files|labels|phases)\\(' order by 1`) as Array<{ name: string; qual: string }>
    expect(rows.length).toBeGreaterThan(10)
    expect(rows.filter((r) => !r.qual.includes('area_projects()')).map((r) => r.name)).toEqual([])
  })

  test('what a transaction of the guest finds in each table is their project, their own, or what is named above', async () => {
    const { A, P, w } = s
    const guest = await w.signIn(`gerd-${crypto.randomUUID().slice(0, 8)}@client.test`)
    await guestRows(w.t.admin, { orgId: A, projectId: s.project.id, by: P.lead.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    await w.t.db.withOrg(
      A,
      async (tx) => {
        const by = { userId: P.owner.userId, source: 'person' as const }
        const other = await createProject(tx, s.sctx, by, { name: 'Elsewhere', key: 'VAULT', visibility: 'private', description: 'Of others' })
        await putMember(tx, s.sctx, by, other.id, P.nora.userId, 'editor')
      },
      { userId: P.owner.userId },
    )
    const names = ((await w.t.admin`select tablename as name from pg_policies where schemaname = 'public' and policyname = 'guest_limit' and tablename <> 'users' order by 1`) as Array<{ name: string }>).map((r) => r.name)
    // as the platform's login, which no superuser's rights help
    const counts = (userId: string) =>
      w.t.admin.begin(async (tx) => {
        await tx`select set_config('app.org_id', ${A}, true), set_config('app.user_id', ${userId}, true)`
        await tx`set local role nexgile_app`
        const out: Record<string, number> = {}
        for (const name of names) out[name] = Number(((await tx.unsafe(`select count(*)::int as n from ${name}`)) as Array<{ n: number }>)[0]!.n)
        return { out }
      }).then((r) => r.out)
    const [member, theirs] = [await counts(P.lead.userId), await counts(guest.userId)]
    expect(Object.values(member).some((n) => n > 0)).toBe(true)
    // their project, its people and themselves; of the rest, nothing
    const seen = Object.entries(theirs).filter(([, n]) => n > 0).map(([name]) => name)
    expect(seen.sort()).toEqual(['memberships', 'org_guests', 'spec_project_members', 'spec_projects'])
    expect([theirs.spec_projects, theirs.org_guests, theirs.spec_project_members]).toEqual([1, 1, 3])
    expect(member.spec_projects).toBeGreaterThan(1)
    expect(member.memberships).toBeGreaterThan(theirs.memberships!)
    const people = async (userId: string) =>
      (await w.t.db.withOrg(A, (tx) => tx.named('test.guest_people')<{ id: string }>`select id::text as id from users`, { userId, areas: true })).map((r) => r.id)
    const known = await people(guest.userId)
    expect(known).toContain(guest.userId)
    expect(known).toContain(P.whole.userId)
    // a member with nothing to do in the project, and somebody of another organisation
    expect([known.includes(P.nora.userId), known.includes(P.outsider.userId)]).toEqual([false, false])
    expect(await people(P.whole.userId)).toContain(P.nora.userId)
  })
})
