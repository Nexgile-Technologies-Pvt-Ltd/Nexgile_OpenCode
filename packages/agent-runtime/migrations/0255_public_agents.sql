-- 0255_public_agents: people without an account talk with an agent (#2177).
--
-- What they say is a conversation like every other one. These tables say which agents an administrator has opened, who came, which
-- conversation is whose, and what a visitor has proven. Nobody's name stands here, and no address of the network: only a digest of it
-- with a key of the day, so that nobody can follow a visitor from one day to the next.

create table public_agents (
  area_id text not null references areas (id),
  id text not null,
  name text not null check (name ~ '^[a-z0-9][a-z0-9-]{0,63}$'),    -- in the address
  package text not null,
  agent text not null,
  person_id text not null references people (id),                    -- in whose name its visitors talk: a person whom nobody is
  state text not null check (state in ('open', 'closed')),
  by_link boolean not null,                                          -- a page with a link
  by_window boolean not null,                                        -- a window in the website of the company
  by_a2a boolean not null,                                           -- over A2A, without a key
  sites text[] not null default '{}',                                -- the websites that may show the window
  per_visitor int not null check (per_visitor > 0),                  -- messages in a day
  per_network int not null check (per_network > 0),
  for_all int check (for_all > 0),                                   -- null: no limit
  day_usd numeric(12, 6) not null check (day_usd > 0),
  keep_days int not null check (keep_days between 1 and 3650),
  version int not null default 1,                                    -- two who change it at the same moment
  reason text not null,                                              -- of the last change
  opened_by text not null,
  opened_at timestamptz not null,
  changed_by text not null,
  changed_at timestamptz not null,
  primary key (area_id, id),
  unique (area_id, name),
  unique (area_id, package, agent)
);

create table public_visitors (
  area_id text not null,
  id text not null,
  public_id text not null,
  secret text not null,                                              -- digest of what the browser keeps
  door text not null check (door in ('page', 'window', 'a2a')),
  site text,                                                         -- the website with the window
  language text not null,
  riddle text,                                                       -- the one that this visitor has solved: it opens once
  last_key text,                                                     -- digest of the name of the last message: sent again, it is the same message
  created_at timestamptz not null,
  last_at timestamptz not null,
  primary key (area_id, id),
  unique (area_id, public_id, secret),
  foreign key (area_id, public_id) references public_agents (area_id, id) on delete cascade
);
create unique index public_visitors_riddle_idx on public_visitors (area_id, riddle) where riddle is not null;
create index public_visitors_last_idx on public_visitors (area_id, last_at);

create table public_talks (
  area_id text not null,
  conversation_id text not null,
  public_id text not null,
  visitor_id text not null,
  begun_at timestamptz not null,
  primary key (area_id, conversation_id),
  foreign key (area_id, conversation_id) references conversations (area_id, id) on delete cascade,
  foreign key (area_id, visitor_id) references public_visitors (area_id, id) on delete cascade
);
create index public_talks_visitor_idx on public_talks (area_id, visitor_id, begun_at desc);
create index public_talks_day_idx on public_talks (area_id, public_id, begun_at desc);

-- What a program knows of a question: whether what the agent has read for it had anything, or what the visitor said after the answer.
create table public_questions (
  area_id text not null,
  conversation_id text not null,
  turn int not null check (turn > 0),
  said text not null check (said in ('found', 'nothing_found', 'asked_again', 'wants_person')),
  at timestamptz not null,
  primary key (area_id, conversation_id, turn),
  foreign key (area_id, conversation_id) references public_talks (area_id, conversation_id) on delete cascade
);
create index public_questions_at_idx on public_questions (area_id, at desc) where said <> 'found';

-- What a visitor was asked for before they see something that is about a person.
create table public_proofs (
  area_id text not null,
  id text not null,
  visitor_id text not null,
  conversation_id text not null,
  tool text not null,
  kind text not null check (kind in ('email', 'number')),
  value text,                                                        -- digest of the true address or number; null: there is no such thing, and nobody is told
  code text,                                                         -- digest of the code that was sent
  sent_at timestamptz,
  address text,                                                      -- encrypted, for one more code within the hour; gone with the proof
  tries int not null default 0,
  state text not null check (state in ('open', 'proven', 'closed')),
  created_at timestamptz not null,
  proven_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, visitor_id) references public_visitors (area_id, id) on delete cascade
);
create index public_proofs_visitor_idx on public_proofs (area_id, visitor_id, created_at desc);

-- How much there was in a day. `who`: a digest of the network, the visitor or what was tried, where a limit is about that; else empty.
create table public_counts (
  area_id text not null,
  public_id text not null,
  day date not null,
  what text not null,
  who text not null default '',
  count int not null check (count >= 0),
  primary key (area_id, public_id, day, what, who),
  foreign key (area_id, public_id) references public_agents (area_id, id) on delete cascade
);
create index public_counts_day_idx on public_counts (area_id, day);

grant select, insert, update, delete on public_agents, public_visitors, public_talks, public_questions, public_proofs, public_counts to nexgile_agents;

do $$
declare
  t text;
begin
  foreach t in array array['public_agents', 'public_visitors', 'public_talks', 'public_questions', 'public_proofs', 'public_counts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$p$, t);
  end loop;
end
$$;
