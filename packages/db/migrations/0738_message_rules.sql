-- CTL-13 (#2393): what is looked for in a text before it goes to a model (apps/platform-api/src/modules/message-rules, docs/cloud/message-rules.md).
--
-- org_message_rules: a rule: its name, what it looks for (what, by the kinds of packages/platform-client/src/schemas/message-rules.ts) and what happens then
--   (action; null: a service of the organisation decides). set_id: it holds only where that set of rules does (CTL-6), and goes with it. The secret with which
--   a service hears from us is sealed; the one of before is good for a day more. version goes up with each change.
-- org_message_rules_for_all: whom to ask, what everybody may read although a rule looks for it, and whether the record keeps some words. No row: nothing set.
-- message_rule_hits: the record: which rule found something, how often, what came of it, where, in whose work and when; never what it was. Only where the
--   organisation keeps excerpts, some words around it, sealed. For 90 days; excerpts for 30.
-- message_rule_days: how often a rule found something on a day, so that a page needs no count of the record; and of a service, how many texts it was asked
--   about, how many of these it did not answer, and how long its answers took.
-- workspace_rules_held.messages: the runner of the workspace said that it holds these rules too.
--
-- They count only where the operator's switch cloud.message_rules is on; without a row nothing changes for anybody.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: four new tables, and a column with a default.
create table org_message_rules (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  name citext not null check (length(name::text) between 1 and 200),
  what jsonb not null check (jsonb_typeof(what) = 'object' and what ? 'kind' and octet_length(what::text) <= 1048576),
  action text check (action in ('note', 'hide', 'ask', 'refuse')),
  is_on boolean not null default true,
  set_id uuid,
  secret_encrypted bytea,
  secret_ends text check (length(secret_ends) between 1 and 8),
  old_secret_encrypted bytea,
  old_secret_until timestamptz,
  version int not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, name),
  check ((action is null) = (what->>'kind' = 'service')),
  check ((secret_encrypted is not null) = (what->>'kind' = 'service') and (secret_encrypted is null) = (secret_ends is null)),
  check ((old_secret_encrypted is null) = (old_secret_until is null)),
  foreign key (org_id, set_id) references org_rule_sets (org_id, id) on delete cascade
);
create index org_message_rules_set_idx on org_message_rules (org_id, set_id) where set_id is not null;
create index org_message_rules_created_by_idx on org_message_rules (created_by) where created_by is not null;
create index org_message_rules_updated_by_idx on org_message_rules (updated_by) where updated_by is not null;

create table org_message_rules_for_all (
  org_id uuid primary key references organizations(id) on delete cascade,
  contact text not null default '' check (length(contact) <= 200),
  exceptions jsonb not null default '[]' check (jsonb_typeof(exceptions) = 'array' and octet_length(exceptions::text) <= 524288),
  excerpts boolean not null default false,
  version int not null default 1 check (version >= 1),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index org_message_rules_for_all_updated_by_idx on org_message_rules_for_all (updated_by) where updated_by is not null;

create table message_rule_hits (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  at timestamptz not null,
  -- Null: the rule was deleted since.
  rule_id uuid,
  rule_name text not null check (length(rule_name) between 1 and 200),
  kind text not null check (length(kind) between 1 and 40),
  count int not null check (count >= 1),
  outcome text not null check (outcome in ('noted', 'hidden', 'let_through', 'hidden_asked', 'refused')),
  place text not null check (length(place) between 1 and 40),
  user_id uuid references users(id) on delete set null,
  workspace_id uuid references workspaces(id) on delete set null,
  excerpt_encrypted bytea,
  primary key (org_id, id),
  foreign key (org_id, rule_id) references org_message_rules (org_id, id) on delete set null (rule_id)
);
create index message_rule_hits_at_idx on message_rule_hits (org_id, at desc, id desc);
create index message_rule_hits_rule_idx on message_rule_hits (org_id, rule_id, at desc) where rule_id is not null;
create index message_rule_hits_user_idx on message_rule_hits (user_id) where user_id is not null;
create index message_rule_hits_workspace_idx on message_rule_hits (workspace_id) where workspace_id is not null;
create index message_rule_hits_sweep_idx on message_rule_hits (at);
create index message_rule_hits_excerpt_idx on message_rule_hits (at) where excerpt_encrypted is not null;

create table message_rule_days (
  org_id uuid not null references organizations(id) on delete cascade,
  rule_id uuid not null,
  day date not null,
  hits int not null default 0 check (hits >= 0),
  calls int not null default 0 check (calls >= 0),
  failed int not null default 0 check (failed >= 0 and failed <= calls),
  -- Of the calls that it answered.
  took_ms bigint not null default 0 check (took_ms >= 0),
  primary key (org_id, rule_id, day),
  foreign key (org_id, rule_id) references org_message_rules (org_id, id) on delete cascade
);
create index message_rule_days_day_idx on message_rule_days (day);

alter table workspace_rules_held add column messages boolean not null default false;

do $$
declare t text;
begin
  foreach t in array array['org_message_rules', 'org_message_rules_for_all', 'message_rule_hits', 'message_rule_days'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
