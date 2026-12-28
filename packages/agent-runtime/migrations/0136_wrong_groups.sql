-- 0136_wrong_groups: what went wrong in the real work of an area, in groups with a name (QUA-5, #2045). docs/agents/improve.md
--
-- A case is one run and where it stands that something went wrong in it, or one test of the package that failed. What was written about it is not here:
-- it stays where it was written, encrypted with the key of its case. The name of a group holds nothing of a case.

create table wrong_groups (
  area_id text not null references areas (id),
  id uuid not null,
  package text not null,
  name text not null check (length(name) between 1 and 160),
  cause text not null check (cause in ('instructions', 'example', 'limit', 'document', 'rule', 'system', 'other')), -- what most likely has to change
  made_at timestamptz not null,
  primary key (area_id, id)
);
create unique index wrong_groups_name_idx on wrong_groups (area_id, package, lower(name));

create table wrong_cases (
  area_id text not null,
  id uuid not null,                                -- the only name of the case that leaves the Runtime
  package text not null,
  kind text not null check (kind in ('low_score', 'mark', 'repair', 'said_no', 'test')),
  run_id text,
  test_id text,                                    -- of the package
  agent text not null default '',                  -- in whose work it happened; empty: several worked in the run, or none
  version text,                                    -- of the release of the run
  at timestamptz not null,                         -- when the run ended, or the failed test was first told
  group_id uuid,                                   -- null: nobody has looked at it yet, or it cannot be read
  is_unreadable boolean not null default false,    -- its words are deleted, or the rules of the area keep them from a model
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  foreign key (area_id, group_id) references wrong_groups (area_id, id),
  check ((run_id is null) = (kind = 'test') and (test_id is null) = (kind <> 'test')),
  check (group_id is null or not is_unreadable)
);
create unique index wrong_cases_run_idx on wrong_cases (area_id, run_id, kind, agent) where run_id is not null;
create unique index wrong_cases_test_idx on wrong_cases (area_id, package, test_id) where test_id is not null;
create index wrong_cases_at_idx on wrong_cases (area_id, package, at desc);
create index wrong_cases_group_idx on wrong_cases (area_id, group_id, at desc) where group_id is not null;

grant select, insert, update, delete on wrong_groups, wrong_cases to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['wrong_groups', 'wrong_cases'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;
