-- 0230_rule_finds: what the rules of an area found, by severity, for lists, alerts, reports and the page Problems, and how often a model is right about a rule in words (GRD-4, #2182). docs/agents/checks-by-a-model.md

-- One row for each rule in a run, or in what did not get in within five minutes, and no word of a text.
create table rule_finds (
  area_id text not null references areas (id),
  came_to text not null,                           -- run:<id>, or start:<id>:<minutes> and agent:<id>:<minutes> for what was not let in
  what text not null check (what in ('value', 'own', 'mark', 'topic', 'harm', 'rule', 'server')),
  rule text not null check (length(rule) between 1 and 400), -- iban, promises-return, or the name of a rule that somebody has written
  run_id text,                                     -- null: it was not let in, so there is no run
  package text,
  agent text,                                      -- the one that was spoken to, where no run began
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  follows text not null check (follows in ('note', 'warn', 'ask', 'refuse')), -- the strictest of what followed
  times int not null check (times > 0),
  first_at timestamptz not null,
  last_at timestamptz not null,
  primary key (area_id, came_to, what, rule),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index rule_finds_run_idx on rule_finds (area_id, run_id) where run_id is not null;
create index rule_finds_last_idx on rule_finds (area_id, last_at desc);
grant select, insert, update, delete on rule_finds to nexgile_agents;
alter table rule_finds enable row level security;
alter table rule_finds force row level security;
create policy one_area on rule_finds
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- How bad a problem is, where a rule says it. Null: nobody has said it.
alter table troubles add column severity text check (severity in ('low', 'medium', 'high', 'critical'));

-- How often a model is right about a rule in words: one row for each text that it was asked about, so that a measure that was stopped goes on where it was, and
-- counts no text twice. No word of a rule or a text.
create table rule_measures (
  area_id text not null references areas (id),
  rule text not null check (length(rule) between 1 and 400), -- promises-return, or own/<name>
  digest text not null check (length(digest) = 64),          -- of the words of the rule and of its texts: with new words it is measured anew
  model text not null,                                       -- the one that was asked, as its vendor calls it
  number int not null check (number >= 0),
  said text not null check (said in ('right', 'missed', 'alarm', 'none')),
  why text,                                                  -- none: why nobody could say it
  took_ms int not null check (took_ms >= 0),
  cost_usd numeric not null check (cost_usd >= 0),
  at timestamptz not null,
  primary key (area_id, rule, digest, model, number)
);
grant select, insert, delete on rule_measures to nexgile_agents;
alter table rule_measures enable row level security;
alter table rule_measures force row level security;
create policy one_area on rule_measures
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
