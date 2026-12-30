-- 0204_repositories_on_workbenches: the Git repositories in the folder of a workbench (TOL-5, #2154), and what an agent wants to push of them.

create table workbench_repositories (
  area_id text not null,
  run_id text not null,
  step text not null,
  number integer not null check (number > 0),      -- its place among those of the workbench
  state text not null default 'waiting' check (state in ('waiting', 'unchanged', 'changed', 'pushed', 'open', 'failed')),
  checks text not null default 'not_asked' check (checks in ('not_asked', 'none', 'running', 'green', 'red', 'not_answered')),
  holds bytea not null,                            -- its name, its branches, commits and pull request, and why it failed, encrypted with the key of the case
  primary key (area_id, run_id, step, number),
  foreign key (area_id, run_id, step) references workbenches (area_id, run_id, step) on delete cascade
);

-- What an agent wants to push: the new commits as the Runtime has read them itself, object by object. The bytes lie in the object store beside the folder.
create table workbench_changes (
  area_id text not null,
  run_id text not null,
  step text not null,
  number integer not null check (number > 0),      -- of the repository
  commit text not null,
  holds text not null,                             -- the object with what the commits bring, encrypted with the key of the case
  made_at timestamptz not null,
  primary key (area_id, run_id, step, number, commit),
  foreign key (area_id, run_id, step, number) references workbench_repositories (area_id, run_id, step, number) on delete cascade
);

grant select, insert, update, delete on workbench_repositories, workbench_changes to nexgile_agents;

alter table workbench_repositories enable row level security;
alter table workbench_repositories force row level security;
create policy one_area on workbench_repositories
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table workbench_changes enable row level security;
alter table workbench_changes force row level security;
create policy one_area on workbench_changes
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
