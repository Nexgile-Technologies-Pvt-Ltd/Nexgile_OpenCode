-- 0138_run_questions: questions about runs in plain language (OBS-6, #2052). docs/agents/run-questions.md
--
-- What a person asked, what a model looked up for it and what it answered stay for the day of the area on which it was asked. All of it is encrypted:
-- a question can name a customer. What it cost stays longer, as one number for each day.

create table run_questions (
  area_id text not null references areas (id),
  id text not null check (length(id) between 1 and 100), -- from whoever asks: the same question that comes twice is one
  person_id text not null references people (id),
  day date not null,                               -- in the time zone of the area
  asked_at timestamptz not null,
  sees_all boolean not null,                       -- the numbers are of all runs. Somebody who sees only their own now does not read them any more
  state text not null check (state in ('works', 'answered', 'failed', 'stopped')),
  reason text check (reason ~ '^[a-z_]{1,50}$'),   -- why there is no answer
  ciphertext bytea not null,                       -- the question, what was looked up and the answer
  key_id text not null,
  calls int not null default 0,                    -- of the model
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_usd numeric not null default 0,
  program text,                                    -- works on it until `taken_until`. After that another one goes on
  taken_until timestamptz,
  takes int not null default 0,                    -- by how many programs it was begun or gone on with
  ended_at timestamptz,
  primary key (area_id, id),
  check ((state = 'works') = (ended_at is null)),
  check ((taken_until is not null) = (state = 'works')),
  check ((reason is not null) = (state = 'failed'))
);
create index run_questions_day_idx on run_questions (area_id, person_id, day, asked_at);
create index run_questions_taken_idx on run_questions (area_id, taken_until) where state = 'works';
create index run_questions_old_idx on run_questions (area_id, day);
-- one after the other: whoever asks in two tabs gets one answer at a time
create unique index run_questions_works_idx on run_questions (area_id, person_id) where state = 'works';

-- What the questions of a day have cost. Before a model is asked, the most that it can cost is counted here, so many programs together never spend more
create table run_question_costs (
  area_id text not null references areas (id),
  day date not null,
  usd numeric not null default 0 check (usd >= 0),
  calls int not null default 0,
  primary key (area_id, day)
);

grant select, insert, update, delete on run_questions, run_question_costs to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['run_questions', 'run_question_costs'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;
