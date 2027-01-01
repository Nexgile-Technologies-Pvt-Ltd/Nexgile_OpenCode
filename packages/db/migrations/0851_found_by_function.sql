-- END-5 (#2215): questions whose index served nobody.
--
-- Under row-level security PostgreSQL uses an index for a question of the platform's role only where the comparison is leakproof. `lower()`, `left()`, `->>` of a JSON value and
-- the comparison of citext are not. So an index on one of those is never used by that role, and the question reads every row of the organisation. Each of these functions asks as
-- the owner of the tables and uses the index that was made for it. It answers with ids of rows of the transaction's organisation alone, and the question that calls it reads the
-- rows themselves under its own policies, so nobody sees a row more than before.
--
-- Expand only: functions. No table is changed.

-- The comments that an agent wrote in one chat. Index: spec_comments_agent_chat_idx
create function comments_of_agent_chat(p_chat text) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public rows 20 as $$
  select c.id from public.spec_comments c
  where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid and c.source = 'agent' and c.source_ref ->> 'agentChatId' = p_chat
$$;

-- What an agent suggested in one chat. Index: spec_suggestions_agent_chat_idx
create function suggestions_of_agent_chat(p_chat text) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public rows 20 as $$
  select s.id from public.spec_suggestions s
  where s.org_id = nullif(current_setting('app.org_id', true), '')::uuid and s.source = 'agent' and s.source_ref ->> 'agentChatId' = p_chat
$$;

-- The links of work items to one pull request, those that somebody removed too, of every provider. Index: work_item_links_pull_request_idx
create function links_of_pull_request(p_repo text, p_number text) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public rows 5 as $$
  select l.id from public.work_item_links l
  where l.org_id = nullif(current_setting('app.org_id', true), '')::uuid and l.kind = 'pull_request' and lower(l.ref ->> 'repo') = lower(p_repo) and l.ref ->> 'number' = p_number
$$;

-- The pages of a source that have one of these titles, in any letters. Index: knowledge_source_nodes_name, once for each title: with a hundred of them PostgreSQL would rather read
-- every page
create function pages_titled(p_source uuid, p_titles text[]) returns table (title text, node_id text)
language sql stable security definer set search_path = pg_catalog, public set enable_hashjoin = off set enable_mergejoin = off rows 20 as $$
  select t.title, n.node_id from unnest(p_titles) as t (title)
    join public.knowledge_source_nodes n on n.org_id = nullif(current_setting('app.org_id', true), '')::uuid and n.source_id = p_source and n.kind = 'page'
      and lower(left(n.name, 200)) = lower(left(t.title, 200)) and lower(n.name) = lower(t.title)
$$;

-- What one person ran on the connected Runtimes, by its line in `studio_runtime_use`. Index: studio_runtime_use_person
create function runtime_use_of_person(p_email text, p_from date, p_to date) returns table (runtime_id uuid, area text, day date, line integer)
language sql stable security definer set search_path = pg_catalog, public rows 300 as $$
  select s.runtime_id, s.area, s.day, s.line from public.studio_runtime_use s
  where s.org_id = nullif(current_setting('app.org_id', true), '')::uuid and s.who_kind = 'person' and s.who_email is not null and lower(s.who_email) = lower(p_email)
    and s.day between p_from and p_to
$$;

-- The members and guests of the organisation with one of these addresses. Index: users_primary_email_key
create function people_with_address(p_addresses citext[]) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public rows 2 as $$
  select u.id from public.users u
  where u.primary_email = any (p_addresses) and u.deleted_at is null
    and (exists (select 1 from public.memberships m where m.org_id = nullif(current_setting('app.org_id', true), '')::uuid and m.user_id = u.id)
      or exists (select 1 from public.org_guests g where g.org_id = nullif(current_setting('app.org_id', true), '')::uuid and g.user_id = u.id))
$$;

-- Whether a coding agent worked on a project, and not the product's own one. Index: audit_events_mcp_coding_agent_idx
create function coding_agent_worked_on(p_project text) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.audit_events e
    where e.org_id = nullif(current_setting('app.org_id', true), '')::uuid and e.action = 'mcp.tool_called' and e.outcome = 'success'
      and (e.details ->> 'clientId') is distinct from 'nexgile-specs-agent' and e.details ->> 'projectId' = p_project)
$$;

revoke all on function comments_of_agent_chat(text), suggestions_of_agent_chat(text), links_of_pull_request(text, text), pages_titled(uuid, text[]), runtime_use_of_person(text, date, date),
  people_with_address(citext[]), coding_agent_worked_on(text) from public;
grant execute on function comments_of_agent_chat(text), suggestions_of_agent_chat(text), links_of_pull_request(text, text), pages_titled(uuid, text[]), runtime_use_of_person(text, date, date),
  people_with_address(citext[]), coding_agent_worked_on(text) to nexgile_app, nexgile_system;
