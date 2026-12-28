-- 0100_teams: agents in Microsoft Teams (CHN-2, #1990), and what the other chat programs share with it.

-- Who somebody is in the directory of Microsoft Entra, `<tenant>/<object>`, as the sign-in service has signed it. `subject` is another one for
-- each app there, so only this tells that the person of a token for the bot is the one who has signed in here
alter table people add column directory_id text check (length(directory_id) <= 200);

-- An answer grows while its agent writes it: its message gets another text, and counts how often
alter table channel_messages add column version int not null default 1;

-- Somebody has changed or deleted a message: the number of the one that is meant
alter table channel_events add column about text;

-- The secrets of the bots that administrators give on the page, encrypted. Those that lie in another place stand in the settings alone
create table channel_secrets (
  area_id text not null,
  kind text not null,
  name text not null check (name ~ '^[a-z][a-z_]{0,30}$'),           -- secret, certificate
  ciphertext bytea not null,
  key_id text not null,
  changed_by text not null,
  changed_at timestamptz not null,
  primary key (area_id, kind, name),
  foreign key (area_id, kind) references channels (area_id, kind)
);
grant select, insert, update, delete on channel_secrets to nexgile_agents;
alter table channel_secrets enable row level security;
alter table channel_secrets force row level security;
create policy one_area on channel_secrets
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
