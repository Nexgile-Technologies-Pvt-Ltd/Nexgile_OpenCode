-- 0131_person_tours: which short tours of the Console somebody was offered, and where they left one (LIB-5, #2080). A tour that has a row is not offered
-- again in any area, so the table is one of the whole Runtime, as `people` is. Nothing depends on it: without a row the tour is offered once more.
create table person_tours (
  person_id text not null references people (id) on delete cascade,
  tour text not null check (tour ~ '^[a-z_]{1,40}$'),
  -- The step at which they left it. Null: they were offered it, or it is over
  step text check (step ~ '^[a-z_]{1,40}$'),
  -- The page of the Console where that step stood
  address text check (length(address) between 1 and 500),
  -- They want no tour to come by itself any more
  quiet boolean not null default false,
  changed_at timestamptz not null,
  primary key (person_id, tour),
  check (address is null or step is not null)
);

grant select, insert, update on person_tours to nexgile_agents;
