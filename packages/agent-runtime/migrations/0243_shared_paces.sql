-- 0243_shared_paces: how fast a system lets this whole Runtime ask it, for a system that knows us by our address on the internet and by no account, such as
-- arXiv (APP-3, #2148).
--
-- Such a system does not see areas, connections or copies of the program. arXiv wants one call at a time and three seconds between two of them, from all
-- machines together. So the row is of the whole Runtime: it holds no area, no person and nothing of a call. A program that is killed gives nothing
-- back: its call counts as over at `next_at`.

create table shared_paces (
  name text primary key check (length(name) between 1 and 300), -- the system and which of its limits: "arxiv/0"
  holder text check (length(holder) between 1 and 100),         -- a number of the call that is open, made for it alone. Null: none is
  next_at timestamptz not null                                  -- the next call begins no sooner. With a limit for an hour: when all that was asked would be over at an even pace
);

grant select, insert, update on shared_paces to nexgile_agents;
