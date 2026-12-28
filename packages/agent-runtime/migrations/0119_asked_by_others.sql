-- 0119_asked_by_others: agents of other platforms hand work to ours over the protocol A2A (OPN-4, #2060). A task of theirs is a run of ours with the
-- same limits, approvals and record as every other. docs/agents/other-agents.md

-- A key that can ask the agents that name it, and do nothing else
alter table access_keys drop constraint access_keys_role_check;
alter table access_keys add constraint access_keys_role_check check (role in ('builder', 'approver', 'operator', 'auditor', 'administrator', 'worker', 'agent', 'caller'));
-- A program that the sign-in service of the company knows by this name comes with a token of that service, and never with a key of ours. Its
-- `key_hash` is then of no key that there can be.
alter table access_keys add column client_id text;
alter table access_keys add constraint access_keys_client_check check (client_id is null or (role = 'caller' and length(client_id) between 1 and 300));

-- Whether an area is asked at all
create table a2a_served (
  area_id text primary key references areas (id),
  is_on boolean not null default false,
  version int not null default 1,                  -- counts the changes: whoever has an older one before them is told
  changed_at timestamptz not null,
  changed_by text not null references people (id)
);

-- What others may ask. A row comes when somebody first says something about a workflow or an agent, and stays: its address is a promise
create table a2a_offers (
  area_id text not null references areas (id),
  address text not null check (address ~ '^[a-z0-9][a-z0-9-]{0,199}$'),  -- the last part of it, such as `refund`
  kind text not null check (kind in ('workflow', 'agent')),
  package text not null,
  name text not null,                              -- of the workflow or of the agent in the package
  is_on boolean not null default false,
  version int not null default 1,
  changed_at timestamptz not null,
  changed_by text not null references people (id),
  primary key (area_id, address)
);
create unique index a2a_offers_name_idx on a2a_offers (area_id, kind, package, name);

create table a2a_offer_callers (
  area_id text not null,
  address text not null,
  access_key text not null,
  primary key (area_id, address, access_key),
  foreign key (area_id, address) references a2a_offers (area_id, address) on delete cascade,
  foreign key (area_id, access_key) references access_keys (area_id, id)
);

-- The runs that others see as their tasks. What was said stands in the record of the run, and never here.
create table a2a_tasks (
  area_id text not null,
  run_id text not null,                            -- also the number of the task
  address text not null,                           -- which of our agents was asked
  access_key text not null,                        -- who asked
  person_id text,                                  -- in whose name, when a token proved it
  context_id text not null,                        -- what belongs together for the caller
  message_id text not null,                        -- the message that began it
  answers jsonb not null default '[]',             -- the numbers of those that answered a question or an approval of it, so that the same one counts once
  conversation_id text,                            -- of a chat: the conversation and the message in it
  turn_id text,
  begun_at timestamptz not null,
  changed_at timestamptz not null,                 -- when it was last in another state
  primary key (area_id, run_id),
  foreign key (area_id, run_id) references runs (area_id, id),
  foreign key (area_id, address) references a2a_offers (area_id, address)
);
create index a2a_tasks_caller_idx on a2a_tasks (area_id, access_key, address, changed_at desc, run_id desc);
create index a2a_tasks_address_idx on a2a_tasks (area_id, address, begun_at desc);
create index a2a_tasks_conversation_idx on a2a_tasks (area_id, conversation_id) where conversation_id is not null;

-- Which conversation belongs to a context that the caller has named itself. The row is there first, so that two first messages at the same
-- moment do not begin two conversations.
create table a2a_contexts (
  area_id text not null,
  address text not null,
  access_key text not null,
  person_id text not null references people (id),
  context_id text not null,
  conversation_id text,
  claimed_at timestamptz not null,
  primary key (area_id, address, access_key, person_id, context_id),
  foreign key (area_id, address) references a2a_offers (area_id, address)
);
create index a2a_contexts_conversation_idx on a2a_contexts (area_id, conversation_id) where conversation_id is not null;

-- Where a caller wants to hear of a task. An administrator has allowed the host.
create table a2a_call_backs (
  area_id text not null,
  run_id text not null,
  id text not null,                                -- the caller may choose it
  number bigint generated always as identity,
  webhook_id text not null,                        -- the host
  address text not null,
  secrets bytea,                                   -- what the caller wants to see again in each call, encrypted
  key_id text,
  is_off boolean not null default false,           -- the receiver said that nobody is there any more
  made_at timestamptz not null,
  primary key (area_id, run_id, id),
  foreign key (area_id, run_id) references a2a_tasks (area_id, run_id) on delete cascade,
  foreign key (area_id, webhook_id) references webhooks (area_id, id),
  check ((secrets is null) = (key_id is null))
);
create index a2a_call_backs_key_idx on a2a_call_backs (area_id, key_id) where key_id is not null;

-- Calls of tasks go into the same list as all others: one for each receiver
alter table webhook_calls add column task_run_id text;   -- the task. `run_id` is the run that has the event: this one, or one that a step of it has started
alter table webhook_calls add column call_back text;     -- which receiver of the task

-- What was refused, for whoever looks why an agent of another platform gets nowhere: how often, and never what it sent
create table a2a_refusals (
  area_id text not null,
  address text not null,
  access_key text not null default '',             -- empty: nobody that we know
  code text not null,
  message text not null,                           -- a sentence of ours
  count int not null default 1,
  first_at timestamptz not null,
  last_at timestamptz not null,
  primary key (area_id, address, access_key, code),
  foreign key (area_id, address) references a2a_offers (area_id, address) on delete cascade
);

-- When a task was last in another state. At the end of the transaction, so that nothing waits for a row of this table while it holds others.
create function note_a2a_task() returns trigger language plpgsql as $$
begin
  with recursive up as (
    select id, parent_run_id from runs where area_id = new.area_id and id = new.run_id
    union all select r.id, r.parent_run_id from up join runs r on r.area_id = new.area_id and r.id = up.parent_run_id
  )
  update a2a_tasks t set changed_at = greatest(t.changed_at, new.at) from up where t.area_id = new.area_id and t.run_id = up.id;
  return null;
end;
$$;
create constraint trigger run_events_a2a_task after insert on run_events deferrable initially deferred for each row
  when (new.type in ('run.started', 'approval.asked', 'approval.decided', 'question.asked', 'question.answered', 'run.stopped', 'run.continued', 'run.finished'))
  execute function note_a2a_task();

grant select, insert, update, delete on a2a_served, a2a_offers, a2a_offer_callers, a2a_tasks, a2a_contexts, a2a_call_backs, a2a_refusals to nexgile_agents;

do $$
declare t text;
begin
  foreach t in array array['a2a_served', 'a2a_offers', 'a2a_offer_callers', 'a2a_tasks', 'a2a_contexts', 'a2a_call_backs', 'a2a_refusals'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$p$, t);
  end loop;
end $$;
