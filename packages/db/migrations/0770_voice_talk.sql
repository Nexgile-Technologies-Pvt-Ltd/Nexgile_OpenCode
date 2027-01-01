-- EVR-4 (#2398): people talk with the agent (docs/cloud/talk-with-the-agent.md; apps/platform-api/src/cowork/talk).
--
-- org_ai_policies.talk: {"place": {"kind": "any" | "browser"} or {"kind": "connection", "connection": <slug of a shared connection>}, "minutesPerDay": 1 to 1440, or
-- null for no limit}: who speaks the answers, and how long each person may talk in a day. Null: nobody chose. It has a version of its own, as the dictation has.
--
-- talk_days: how long a person talked on a day (UTC). The talk that goes on now lives in the row of its day: call_id is the page's own number of it, and seen_at
-- when it was heard of last. A person has one talk at a time; the one that begins takes the place of the other. Nothing of what is said is kept. The rows go
-- after 40 days.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: columns that the release before this one leaves alone, and a new table.
alter table org_ai_policies
  add column talk jsonb check (jsonb_typeof(talk) = 'object'),
  add column talk_version integer not null default 0 check (talk_version >= 0),
  add column talk_at timestamptz;

create table talk_days (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  day date not null,
  seconds integer not null default 0 check (seconds >= 0),
  call_id uuid,
  seen_at timestamptz not null,
  primary key (org_id, user_id, day)
);
create index talk_days_user on talk_days (user_id);
create index talk_days_day on talk_days (day);

alter table talk_days enable row level security;
alter table talk_days force row level security;
create policy org_isolation on talk_days
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on talk_days as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on talk_days as permissive for select to nexgile_backup using (true);
create policy guest_limit on talk_days as restrictive for select to nexgile_app using ((select public.guest_open()));
