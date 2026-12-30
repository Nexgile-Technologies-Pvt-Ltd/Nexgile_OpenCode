-- 0199_named_secrets: secrets of an area with a name of their own, which several connections, models and channels share (TOL-1, #2150). What one is for, who
-- looks after it and where it lies is a setting of the area (`secrets.<name>`). Its value stands with the other secrets: `named:<name>` is the one that
-- holds, with the one before beside it while that one goes on, and `next:<name>` the new one that no place has taken yet. The row of a connection that
-- uses one has the source `named` and its name, and never the value.
--
-- Lock footprint: `secrets` is locked while its few rows are looked at (one for each secret of an installation), so for some milliseconds.

alter table secrets drop constraint secrets_name_check;
alter table secrets add constraint secrets_name_check check (name ~ '^([a-z][a-z0-9-]{0,62}|model:[a-z0-9][a-z0-9-]{0,63}|events:[a-z][a-z0-9-]{0,62}|memory:[a-z0-9]{1,40}|site:[a-z][a-z0-9-]{0,62}:[a-z0-9.-]{1,253}|(named|next):[a-z0-9][a-z0-9-]{0,62})$');
alter table secrets drop constraint secrets_source_check;
alter table secrets add constraint secrets_source_check check (source in ('stored', 'file', 'environment', 'vault', 'aws', 'azure', 'google', 'named'));
-- a named one that was renewed in a key service has the one before here, encrypted, until its time is over
alter table secrets drop constraint secrets_ends_here;
alter table secrets add constraint secrets_ends_here check (source = 'stored' or (ends_at is null and (old_until is null or name like 'named:%')));

create table named_secrets (
  area_id text not null references areas (id),
  name text not null check (name ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  used_at timestamptz,                             -- the last time that something read it. No record: a program notes it at most once a minute
  keep_hours integer check (keep_hours >= 0),      -- so long the one that holds goes on beside the new one, once that one is taken
  looks jsonb,                                     -- what each place said to the new value, and which one that was. Never a value
  home text check (length(home) <= 20000),          -- the place for which the value was given when it was made out of the secret of one connection
  primary key (area_id, name)
);

grant select, insert, update, delete on named_secrets to nexgile_agents;

alter table named_secrets enable row level security;
alter table named_secrets force row level security;
create policy one_area on named_secrets
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
