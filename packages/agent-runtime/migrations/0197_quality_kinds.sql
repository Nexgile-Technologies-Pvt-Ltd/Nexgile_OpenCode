-- 0197_quality_kinds: whole conversations and single calls of tools are judged too, and each kind of real work has its own days (EVA-3, #2188). docs/agents/quality.md
--
-- `quality_runs` stays what it was: a run, or an answer in a conversation, which is a run too. A conversation or a call that is judged has a row in `quality_pieces`. The numbers of the days
-- of each kind stand in `quality_kind_days`, those of calls for each tool. `quality_days` goes on with runs and answers together, as before, so a program of before counts there as always.

-- Which kind of work it is. Null: a program of before has written it, and the workflow of the run says it.
alter table quality_runs add column kind text check (kind in ('run', 'answer'));

-- Up to which day the lot was drawn for what has a sample of its own. Of the others it stands in `quality_agents`.
create table quality_lots (
  area_id text not null references areas (id),
  package text not null,
  agent text not null,
  kind text not null check (kind in ('answer', 'talk', 'call')),
  chosen_until date not null,
  quiet_minutes int check (quiet_minutes > 0),     -- a conversation counted as over when it was quiet for so long: a change of it lets none be left out, or be there twice
  primary key (area_id, package, agent, kind),
  check ((kind = 'talk') = (quiet_minutes is not null))
);

-- One conversation up to one of its messages, or one call of a tool.
create table quality_pieces (
  area_id text not null,
  id text not null,                                -- `t/<conversation>/<messages>`, `c/<run>/<line of its record>`
  kind text not null check (kind in ('talk', 'call')),
  package text not null,
  agent text not null,
  day date not null,                               -- on which it was over, in the time zone of the area
  version text not null,                           -- of the release that answered last, or that made the call
  run_id text not null,                            -- that answered last, or that made the call: the words of the judges are encrypted with the key of its case
  conversation_id text,
  turns int check (turns > 0),                     -- so many messages of the person are judged
  event int check (event > 0),                     -- the line in the record of the run at which the call was asked for
  tool text,                                       -- `read:get-invoice`, `action:book-refund`
  came text check (came in ('done', 'failed', 'refused')), -- of a call: what became of it
  why text not null check (why in ('sample', 'again')), -- again: it was judged, went on, and is over once more
  place text not null,                             -- where the lot put it. In this order they are judged
  state text not null default 'waits' check (state in ('waits', 'judged', 'none', 'left')),
  problem text,
  score numeric check (score between 1 and 5),
  is_low boolean not null default false,
  severity text check (severity in ('critical', 'high', 'medium', 'low')),
  tries int not null default 0,
  taken_by text,
  taken_until timestamptz,
  held_usd numeric not null default 0 check (held_usd >= 0),
  next_at timestamptz,
  chosen_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  foreign key (area_id, conversation_id) references conversations (area_id, id) on delete cascade,
  check ((kind = 'talk') = (conversation_id is not null and turns is not null)),
  check ((kind = 'call') = (event is not null and tool is not null and came is not null)),
  check ((taken_by is null) = (taken_until is null)),
  check ((state = 'waits') = (ended_at is null)),
  check ((state = 'judged') = (score is not null))
);
create index quality_pieces_waits_idx on quality_pieces (area_id, package, agent, kind, why, place) where state = 'waits';
create index quality_pieces_day_idx on quality_pieces (area_id, package, agent, kind, day desc, id desc) where state = 'judged';
create index quality_pieces_run_idx on quality_pieces (area_id, run_id);
create index quality_pieces_talk_idx on quality_pieces (area_id, conversation_id, turns) where conversation_id is not null;

create table quality_piece_scores (
  area_id text not null,
  piece_id text not null,
  judge text not null,
  title text not null,
  result int,
  least int not null,
  most int not null,
  good_from int not null,
  severity text check (severity in ('critical', 'high', 'medium', 'low')),
  problem text,
  model text,
  reason bytea,                                    -- encrypted with the key of the case; null: its data is deleted
  points_at jsonb,
  cost_usd numeric not null default 0 check (cost_usd >= 0),
  at timestamptz not null,
  primary key (area_id, piece_id, judge),
  foreign key (area_id, piece_id) references quality_pieces (area_id, id) on delete cascade,
  check ((result is null) = (problem is not null))
);
create index quality_piece_scores_bad_idx on quality_piece_scores (area_id, at) where severity is not null;

-- What a day says of one kind of work, and of calls for each tool. Nothing in it leads to a run or to a conversation, so it stays when they are deleted.
create table quality_kind_days (
  area_id text not null references areas (id),
  day date not null,
  package text not null,
  agent text not null,
  version text not null,
  kind text not null check (kind in ('run', 'answer', 'talk', 'call')),
  tool text not null default '',
  there int not null default 0 check (there >= 0), -- so many there were
  chosen int not null default 0 check (chosen >= 0),
  judged int not null default 0 check (judged >= 0),
  low int not null default 0 check (low >= 0),
  critical int not null default 0 check (critical >= 0),
  score_sum numeric not null default 0,
  score_squares numeric not null default 0,
  no_result int not null default 0 check (no_result >= 0),
  left_out int not null default 0 check (left_out >= 0),
  problem text,
  marks_good int not null default 0 check (marks_good >= 0),
  marks_bad int not null default 0 check (marks_bad >= 0),
  failed int not null default 0 check (failed >= 0),   -- of all calls of the day, and not only of those that are judged
  refused int not null default 0 check (refused >= 0), -- that a rule or a person did not let go
  times jsonb not null default '{}' check (jsonb_typeof(times) = 'object'), -- how many calls took how long: rounded milliseconds, and how many
  warned text check (warned in ('under', 'fell')),
  primary key (area_id, day, package, agent, version, kind, tool),
  check (kind = 'call' or tool = '')
);

create table quality_kind_day_scores (
  area_id text not null,
  day date not null,
  package text not null,
  agent text not null,
  version text not null,
  kind text not null,
  tool text not null,
  judge text not null,
  title text not null,
  judged int not null default 0 check (judged >= 0),
  low int not null default 0 check (low >= 0),
  critical int not null default 0 check (critical >= 0),
  score_sum numeric not null default 0,
  primary key (area_id, day, package, agent, version, kind, tool, judge),
  foreign key (area_id, day, package, agent, version, kind, tool) references quality_kind_days (area_id, day, package, agent, version, kind, tool) on delete cascade
);

-- What the judging of each kind has cost on a day of the calendar. `quality_costs` has all of them together, and the limit of the day is held against that.
create table quality_kind_costs (
  area_id text not null references areas (id),
  day date not null,
  package text not null,
  agent text not null,
  kind text not null check (kind in ('run', 'answer', 'talk', 'call')),
  usd numeric not null default 0 check (usd >= 0),
  primary key (area_id, day, package, agent, kind)
);

grant select, insert, update, delete on quality_lots, quality_pieces, quality_piece_scores, quality_kind_days, quality_kind_day_scores, quality_kind_costs to nexgile_agents;

do $$
declare
  named text;
begin
  foreach named in array array['quality_lots', 'quality_pieces', 'quality_piece_scores', 'quality_kind_days', 'quality_kind_day_scores', 'quality_kind_costs'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;

-- The days of before. An agent that only talks with people has answers, and every other one runs; where one did both, they were counted together and stand under runs.
select set_config('agent_runtime.area_id', '*', true);
update quality_runs q set kind = case when r.workflow = 'chat:' || q.agent then 'answer' else 'run' end from runs r where r.area_id = q.area_id and r.id = q.run_id;
with agents as (
  select d.area_id, d.package, d.agent,
    case when bool_or(q.kind = 'run') then 'run' when bool_or(q.kind = 'answer') then 'answer' when bool_or(c.agent is not null) then 'answer' else 'run' end as kind
  from (select distinct area_id, package, agent from quality_days) d
    left join quality_runs q on q.area_id = d.area_id and q.package = d.package and q.agent = d.agent
    left join chat_agents c on c.area_id = d.area_id and c.package = d.package and c.agent = d.agent
  group by d.area_id, d.package, d.agent
)
insert into quality_kind_days (area_id, day, package, agent, version, kind, there, chosen, judged, low, critical, score_sum, score_squares, no_result, left_out, problem, marks_good, marks_bad, warned)
  select d.area_id, d.day, d.package, d.agent, d.version, a.kind, d.runs, d.chosen, d.judged, d.low, d.critical, d.score_sum, d.score_squares, d.no_result, d.left_out, d.problem, d.marks_good, d.marks_bad, d.warned
  from quality_days d join agents a on a.area_id = d.area_id and a.package = d.package and a.agent = d.agent;
insert into quality_kind_day_scores (area_id, day, package, agent, version, kind, tool, judge, title, judged, low, critical, score_sum)
  select s.area_id, s.day, s.package, s.agent, s.version, d.kind, '', s.judge, s.title, s.judged, s.low, s.critical, s.score_sum
  from quality_day_scores s join quality_kind_days d on d.area_id = s.area_id and d.day = s.day and d.package = s.package and d.agent = s.agent and d.version = s.version;
insert into quality_kind_costs (area_id, day, package, agent, kind, usd)
  select c.area_id, c.day, c.package, c.agent, coalesce((select min(d.kind) from quality_kind_days d where d.area_id = c.area_id and d.package = c.package and d.agent = c.agent), 'run'), c.usd from quality_costs c;
