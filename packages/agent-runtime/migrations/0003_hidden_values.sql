-- 0003_hidden_values: what the signs of the content checks stand for (SHP-3, #1439), such as `[card 1 kfzqt]`.

-- The signs of a case: its letters, and the last number of each kind. The row stays when the values are deleted, so that a
-- new value never gets the sign of an old one. There is no key to `cases`: an input is checked before its case is there.
create table case_signs (
  area_id text not null references areas (id),
  case_id text not null check (length(case_id) between 1 and 200),
  tag text not null check (tag ~ '^[a-z]{5}$'),
  counts jsonb not null default '{}',
  primary key (area_id, case_id)
);

create table hidden_values (
  area_id text not null,
  case_id text not null,
  kind text not null check (kind in ('card', 'iban', 'us_ssn', 'email', 'phone', 'secret')),
  number int not null check (number > 0),
  digest text not null,                            -- keyed: finds the same value again, and shows nothing
  ciphertext bytea not null,
  key_id text not null,                            -- the key it is encrypted with, which is never in this database
  hidden_at timestamptz not null,
  primary key (area_id, case_id, kind, number),
  unique (area_id, case_id, kind, digest),
  foreign key (area_id, case_id) references case_signs (area_id, case_id)
);

grant select, insert, update on case_signs to nexgile_agents;
-- never changed, only deleted with the personal data of the case
grant select, insert, delete on hidden_values to nexgile_agents;

alter table case_signs enable row level security;
alter table case_signs force row level security;
create policy one_area on case_signs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table hidden_values enable row level security;
alter table hidden_values force row level security;
create policy one_area on hidden_values
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
