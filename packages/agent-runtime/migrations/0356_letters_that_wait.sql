-- 0356_letters_that_wait: a customer writes that the lamp came broken, and the next day another agent reminds them to pay for it (#2215). So for thirty days each letter with which a run
-- began, or that came for one later, can be found by who wrote it and by the numbers that stand in it: by digests with a key of the Runtime that is never in the database. Nobody reads here
-- who wrote what. docs/agents/letters-that-wait.md
create table letters_waiting (
  area_id text not null references areas (id) on delete cascade,
  run_id text not null,
  number integer not null,                           -- 0: the run began with it. Else the number that it has in `case.came_again`
  mark text not null,                                -- a digest of an address, a telephone number, or the number of an order or an invoice
  is_writer boolean not null,                        -- it is the address or the telephone of whoever has written it. False: it stands in the letter
  written_at timestamptz not null,                   -- over there, where its system says it
  at timestamptz not null,
  primary key (area_id, run_id, number, mark),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);
create index letters_waiting_mark_idx on letters_waiting (area_id, mark, at desc);
create index letters_waiting_old_idx on letters_waiting (area_id, at);

grant select, insert, delete on letters_waiting to nexgile_agents;

alter table letters_waiting enable row level security;
alter table letters_waiting force row level security;
create policy one_area on letters_waiting
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
