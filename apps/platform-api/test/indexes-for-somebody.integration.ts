/**
 * END-5 (#2215): an index that the platform's own login can never use serves nobody, and nothing says so: under row-level security PostgreSQL skips an index on `lower(…)`, on a word inside
 * a JSON value or on a citext column, and reads every row of the organisation (packages/db/src/indexes-for-nobody.ts has the rule). Each of these indexes says here who it is for, and
 * the functions of migration 0851 that use one are run on many rows.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { indexesForNobody } from '@nexgile/db/src/indexes-for-nobody.ts'
import { listStandings, standings, unknownMembers } from '../src/modules/directory/store.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

setDefaultTimeout(120_000)

const ORG = '00000000-0000-7000-8000-0000000000aa'
const OTHER = '00000000-0000-7000-8000-0000000000bb'
const SOURCE = '00000000-0000-7000-8000-0000000000cc'

let t: PlatformTestDb
beforeAll(async () => {
  t = await platformTestDb()
})
afterAll(async () => {
  await t?.drop()
})

/** `by`: a function that asks as the owner of the tables, by name; the platform's system login, which sees every row; or nobody by this column, and then what makes it small enough. */
type For = { by: string } | { system: string } | { small: string } | { order: string }

const FOR: Record<string, For> = {
  audit_events_mcp_coding_agent_idx: { by: 'coding_agent_worked_on' },
  knowledge_chunks_search_words: { by: 'knowledge_search_languages' },
  knowledge_chunks_tsv: { by: 'knowledge_search_languages' },
  knowledge_fingerprints_bands_idx: { by: 'knowledge_similar' },
  knowledge_source_nodes_name: { by: 'pages_titled' },
  spec_comments_agent_chat_idx: { by: 'comments_of_agent_chat' },
  spec_search_chunks_org_search_words: { by: 'spec_search_languages' },
  spec_search_chunks_org_tsv: { by: 'spec_search_languages' },
  spec_suggestions_agent_chat_idx: { by: 'suggestions_of_agent_chat' },
  studio_runtime_use_person: { by: 'runtime_use_of_person' },
  work_item_links_pull_request_idx: { by: 'links_of_pull_request' },

  email_outbox_invitation_idx: { system: 'how many invitations an address got lately, of all organisations' },
  invitations_open_by_email_idx: { system: 'which invitations wait for somebody who signs in' },
  knowledge_connections_workspace: { system: 'which organisation a message of a chat service is for' },
  spec_comments_mentions_idx: { system: 'the comments that name somebody whose account is deleted' },
  test_comments_mentions_idx: { system: 'the same in the comments of tests' },
  users_email_domain_idx: { system: 'the accounts at the confirmed domain of an organisation' },

  agent_jobs_rule_why_idx: { small: 'the jobs of this one kind' },
  agent_jobs_skill_try_idx: { small: 'the jobs of this one kind' },
  agent_jobs_theme_verdict_idx: { small: 'the jobs of this one kind' },
  data_notes_table_idx: { small: 'the notes about one connection' },
  guest_invitations_open_email_idx: { small: 'the open invitations of guests' },
  knowledge_labels_name: { small: 'the labels of an organisation that come from a source' },
  knowledge_principals_address: { small: 'the people and groups of the connected sources, for the page that says who cannot read them' },
  knowledge_principals_sign_in: { small: 'the same' },
  old_system_publications_files_idx: { small: 'the times that an old system was written down' },
  org_directory_people_email_idx: { small: 'the people of one directory: 20 ms for 20,000 of them' },
  work_item_links_open_pull_request_idx: { small: 'the links to pull requests that are open' },

  repositories_org_id_pushed_at_idx: { order: 'the repositories of an organisation, the last change first' },
}

describe('an index that the login of the platform cannot use as it was meant', () => {
  test('says who it is for', async () => {
    const found = await indexesForNobody(t.admin)
    // One is missing in FOR: no question of the platform finds anything by it. packages/db/src/indexes-for-nobody.ts says what to do.
    expect(found.map(({ index }) => index).sort()).toEqual(Object.keys(FOR).sort())
  })

  test('the function that it is for is there, asks as the owner and reads that table', async () => {
    const tables = new Map((await indexesForNobody(t.admin)).map(({ index, table }) => [index, table]))
    for (const [index, one] of Object.entries(FOR)) {
      if (!('by' in one)) continue
      const functions = (await t.admin`select prosrc as text from pg_proc where proname = ${one.by} and prosecdef and pronamespace = 'public'::regnamespace`) as Array<{ text: string }>
      expect({ index, reads: functions.some(({ text }) => text.includes(tables.get(index)!)) }).toEqual({ index, reads: true })
    }
  })

  test('PostgreSQL decides as the rule says', async () => {
    await t.admin.begin(async (sql) => {
      await sql`create table seen_by_rule (org uuid not null, name text not null, about jsonb not null, folded citext not null)`
      await sql`insert into seen_by_rule select ${ORG}::uuid, 'Name ' || i, jsonb_build_object('name', 'Name ' || i), 'Name ' || i from generate_series(1, 5000) i`
      const made = { md5: 'md5(name)', lower: 'lower(name)', left: 'left(name, 20)', coalesce: `coalesce(name, '')`, json: `about ->> 'name'`, citext: 'folded', plain: 'name' }
      for (const [name, column] of Object.entries(made)) await sql.unsafe(`create index seen_by_${name} on seen_by_rule ((${column}))`)
      await sql`alter table seen_by_rule enable row level security`
      await sql`create policy own on seen_by_rule using (org = nullif(current_setting('app.org_id', true), '')::uuid)`
      await sql`grant select on seen_by_rule to nexgile_app`
      await sql`analyze seen_by_rule`
      const nobody = (await indexesForNobody(sql)).filter(({ table }) => table === 'seen_by_rule').map(({ index }) => index)
      await sql`set local role nexgile_app`
      await sql`set local enable_seqscan = off`
      await sql`select set_config('app.org_id', ${ORG}, true)`
      const used: Record<string, boolean> = {}
      for (const [name, column] of Object.entries(made)) {
        const plan = (await sql.unsafe(`explain (costs off) select 1 from seen_by_rule where ${column} = ${name === 'md5' ? `md5('Name 7')` : `'name 7'`}`)) as Array<Record<string, string>>
        used[name] = plan.some((line) => Object.values(line)[0]!.includes('Index Cond'))
      }
      expect(used).toEqual({ md5: true, lower: false, left: false, coalesce: false, json: false, citext: false, plain: true })
      expect(nobody.sort()).toEqual(Object.entries(used).flatMap(([name, isUsed]) => (isUsed ? [] : [`seen_by_${name}`])).sort())
      await sql`reset role`
      await sql`drop table seen_by_rule`
    })
  })
})

/** Rows as a company has them after a while, of two organisations that have the same ones. */
const ROWS = `
  insert into organizations (id, slug, name) values ('${ORG}', 'many', 'Many'), ('${OTHER}', 'other', 'Other');
  insert into users (id, primary_email) select ('00000000-0000-7000-9000-' || lpad(i::text, 12, '0'))::uuid, 'Person' || i || '@example.test' from generate_series(1, 4000) i;
  insert into memberships (org_id, user_id, role) select case when i % 2 = 0 then '${ORG}'::uuid else '${OTHER}'::uuid end, ('00000000-0000-7000-9000-' || lpad(i::text, 12, '0'))::uuid, 'editor' from generate_series(1, 4000) i;
  insert into org_directory_people (id, org_id, user_name, email, active, kept_out)
    select gen_random_uuid(), '${ORG}', 'person' || i || '@example.test', case when i % 4 = 0 then 'other' || i || '@example.test' end, i % 10 <> 1, i % 10 = 3 from generate_series(1, 3990) i;
  with o (org, t) as (values ('${ORG}'::uuid, 'a'), ('${OTHER}'::uuid, 'b')), made as (
    select o.*, i from o, generate_series(1, 4000) i
  ), comments as (
    insert into spec_comments (id, org_id, thread_id, source, body, source_ref) select uuid_of(t, 'c', i), org, gen_random_uuid(), 'agent', 'A comment', jsonb_build_object('agentChatId', 'chat' || i / 4) from made
  ), suggestions as (
    insert into spec_suggestions (id, org_id, project_id, document_id, source, source_key, kind, anchor, source_ref)
      select uuid_of(t, 'd', i), org, gen_random_uuid(), gen_random_uuid(), 'agent', 'k' || i, 'insert', '{}', jsonb_build_object('agentChatId', 'chat' || i / 4) from made
  ), links as (
    insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin)
      select uuid_of(t, 'e', i), org, gen_random_uuid(), gen_random_uuid(), 'pull_request', jsonb_build_object('repo', 'Acme/Shop', 'number', i), 'mention' from made
  ), pages as (
    insert into knowledge_source_nodes (org_id, source_id, node_id, kind, name, listing) select org, '${SOURCE}', t || i, 'page', 'How to do ' || i, gen_random_uuid() from made
  ), used as (
    insert into studio_runtime_use (org_id, runtime_id, area, day, line, "of", name, package, cost_centre, who_kind, who_key, who_email, told_at)
      select org, '${SOURCE}', 'a', date '2026-01-01' + i % 10, i, 'all', '', 'shop', '', 'person', 'p' || i / 10, 'Person' || i / 10 || '@example.test', now() from made
  )
  insert into audit_events (id, org_id, chain_id, actor_type, action, outcome, details)
    select gen_random_uuid(), org, org, 'user', 'mcp.tool_called', 'success', jsonb_build_object('projectId', t || i, 'clientId', 'a-coding-agent') from made`

const uuidOf = (t: 'a' | 'b', kind: string, i: number) => `00000000-0000-7000-${kind}00${t}-${String(i).padStart(12, '0')}`

describe('a question that a function asks for the login of the platform', () => {
  beforeAll(async () => {
    await t.admin.begin(async (sql) => {
      await sql`set local session_replication_role = replica` // the rows stand alone, without what they belong to
      await sql.unsafe(`create function pg_temp.uuid_of(t text, kind text, i int) returns uuid language sql as $$ select ('00000000-0000-7000-' || kind || '00' || t || '-' || lpad(i::text, 12, '0'))::uuid $$`)
      for (const one of ROWS.replaceAll('uuid_of(', 'pg_temp.uuid_of(').split(';\n')) await sql.unsafe(one)
    })
    await t.admin`analyze`
  })

  /** The answer, and how often the index was read for it. */
  const ask = (call: string, index: string, org = ORG) =>
    t.admin.begin(async (sql) => {
      await sql`select set_config('app.org_id', ${org}, true)`
      await sql`set local role nexgile_app`
      // a connection also counts what it has not told the others yet, of the transactions before
      const count = async () => ((await sql`select pg_stat_get_xact_numscans(${index}::regclass)::int as times`) as [{ times: number }])[0].times
      const before = await count()
      const rows = (await sql.unsafe(`select x::text as x from ${call} x order by 1`)) as Array<{ x: string }>
      return { found: rows.map(({ x }) => x), times: (await count()) - before }
    })

  test('is answered from its index, with what is of the own organisation alone', async () => {
    const chat = [308, 309, 310, 311]
    expect(await ask(`comments_of_agent_chat('chat77')`, 'spec_comments_agent_chat_idx')).toEqual({ found: chat.map((i) => uuidOf('a', 'c', i)), times: 1 })
    expect(await ask(`suggestions_of_agent_chat('chat77')`, 'spec_suggestions_agent_chat_idx')).toEqual({ found: chat.map((i) => uuidOf('a', 'd', i)), times: 1 })
    expect(await ask(`links_of_pull_request('acme/SHOP', '77')`, 'work_item_links_pull_request_idx')).toEqual({ found: [uuidOf('a', 'e', 77)], times: 1 })
    expect(await ask(`pages_titled('${SOURCE}', array['HOW to do 7', 'How to do 77', 'How to do nothing'])`, 'knowledge_source_nodes_name')).toEqual({ found: ['("HOW to do 7",a7)', '("How to do 77",a77)'], times: 3 })
    expect((await ask(`runtime_use_of_person('PERSON7@example.test', '2026-01-03', '2026-01-04')`, 'studio_runtime_use_person'))).toEqual({
      found: [`(${SOURCE},a,2026-01-03,72)`, `(${SOURCE},a,2026-01-04,73)`], times: 1,
    })
    // of two with one of these addresses, the one who is a member here
    expect(await ask(`people_with_address(array['PERSON7@example.test', 'person8@example.test']::citext[])`, 'users_primary_email_key')).toEqual({ found: ['00000000-0000-7000-9000-000000000008'], times: 2 })
    expect(await ask(`coding_agent_worked_on('a77')`, 'audit_events_mcp_coding_agent_idx')).toEqual({ found: ['true'], times: 1 })
    expect(await ask(`coding_agent_worked_on('b77')`, 'audit_events_mcp_coding_agent_idx')).toEqual({ found: ['false'], times: 1 })
  })

  test('answers another organisation with its own, and nobody without one', async () => {
    expect((await ask(`comments_of_agent_chat('chat77')`, 'spec_comments_agent_chat_idx', OTHER)).found[0]).toBe(uuidOf('b', 'c', 308))
    for (const call of [`comments_of_agent_chat('chat77')`, `suggestions_of_agent_chat('chat77')`, `links_of_pull_request('Acme/Shop', '77')`, `pages_titled('${SOURCE}', array['How to do 7'])`,
      `runtime_use_of_person('person7@example.test', '2026-01-01', '2026-12-31')`, `people_with_address(array['person8@example.test']::citext[])`])
      expect({ call, found: (await ask(call, 'users_primary_email_key', '')).found }).toEqual({ call, found: [] })
  })

  test('the directory of a company is read once to say where everybody stands, also when nobody in it has signed in yet', async () => {
    const read = <T>(work: (tx: Parameters<typeof standings>[0]) => Promise<T>) =>
      t.db.withOrg(ORG, async (tx) => {
        const count = async () => (await tx.sql<{ rows: number }>`
          select sum(pg_stat_get_xact_tuples_returned(name::regclass) + pg_stat_get_xact_tuples_fetched(name::regclass))::int as rows from unnest(array['users', 'memberships', 'org_directory_people']) name`)[0]!.rows
        const before = await count()
        const found = await work(tx)
        return { found, share: ((await count()) - before) / 4000 }
      }, { name: 'test.directory' })
    const counted = await read(standings)
    // every second one is a member by their address. Of the others, one of five has left the company and one of five was removed here
    expect(counted.found).toEqual({ member: 1995, waiting: 1197, off: 399, removed: 399 })
    expect(counted.share).toBeLessThan(20)
    const page = await read((tx) => listStandings(tx, { state: 'waiting', search: null, after: null, limit: 2 }))
    expect(page.found.map(({ userName, state }) => [userName, state])).toEqual([['person1005@example.test', 'waiting'], ['person1007@example.test', 'waiting'], ['person1009@example.test', 'waiting']])
    expect(page.share).toBeLessThan(20)
    expect((await read(unknownMembers)).found).toBe(0)
    await t.admin`insert into org_domains (id, org_id, domain, state, verified_at, token_hash, token_enc) values (gen_random_uuid(), ${ORG}, 'example.test', 'verified', now(), sha256('a'), 'a')`
    const unknown = await read(unknownMembers)
    expect(unknown.found).toBe(5) // 3992 to 4000
    expect(unknown.share).toBeLessThan(20)
  })
})
