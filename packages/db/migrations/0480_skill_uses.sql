-- LRN-2 (#1931): how often each skill of a project is used (apps/platform-api/src/specs/skill-uses/, docs/specs/skills.md#how-often-a-skill-is-used).
--
-- spec_skill_uses: one row for each piece of work that had a skill: an answer of the project's agent, an agent job (a draft, what a theme is),
-- a test run with an agent.
--   skill_id: the skill's document, without a foreign key: the use stays when the skill is deleted for good.
--   source: what the skill was a copy of then (`builtin/…`, `library/…`). A copy that is added again goes on with the uses of the one before it.
--   way: chat (a person's question), automation (a run of one), job (an agent job), test (a run of test cases). use_id: the answer, the job
--   or the run, without a foreign key: these are deleted sooner than the uses. Together with the skill it makes one use one row.
--   user_id: who asked, only to count how many different people there were; null for an automation. No answer of the API names them.
-- Rows older than 400 days are deleted each day.
--
-- The answers of the last 400 days that recorded their skills are counted here once. What an agent job or a test run had is counted from now on.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, area_limit and
-- private_area policies. Expand only: a new table.
create table spec_skill_uses (
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  skill_id uuid not null,
  source text check (char_length(source) between 1 and 200),
  way text not null check (way in ('chat', 'automation', 'job', 'test')),
  use_id uuid not null,
  automation_id uuid,
  user_id uuid references users (id) on delete set null,
  used_at timestamptz not null,
  primary key (org_id, skill_id, use_id),
  check (automation_id is null or way = 'automation'),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, automation_id) references automations (org_id, id) on delete set null (automation_id)
);

insert into spec_skill_uses (org_id, project_id, skill_id, source, way, use_id, automation_id, user_id, used_at)
select m.org_id, c.project_id, s.id, d.skill_source, case when u.is_run then 'automation' else 'chat' end, m.id,
  case when u.is_run then c.automation_id end, case when not u.is_run then c.user_id end, m.created_at
from spec_agent_chat_messages m
join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
cross join lateral (select coalesce(c.automation_message_id = m.id, false) as is_run) u
cross join lateral unnest(m.skill_ids) as s (id)
left join spec_documents d on d.org_id = m.org_id and d.id = s.id
where m.role = 'agent' and cardinality(m.skill_ids) > 0 and m.created_at >= now() - interval '400 days'
  and (d.id is null or d.project_id = c.project_id)
on conflict do nothing;

create index spec_skill_uses_project_idx on spec_skill_uses (org_id, project_id, used_at);
create index spec_skill_uses_automation_idx on spec_skill_uses (org_id, automation_id) where automation_id is not null;
create index spec_skill_uses_user_idx on spec_skill_uses (user_id) where user_id is not null;
create index spec_skill_uses_used_at_idx on spec_skill_uses (used_at);

alter table spec_skill_uses enable row level security;
alter table spec_skill_uses force row level security;
create policy org_isolation on spec_skill_uses using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_skill_uses as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_skill_uses as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_skill_uses as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
create policy private_area on spec_skill_uses as restrictive for select to nexgile_app using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()));
