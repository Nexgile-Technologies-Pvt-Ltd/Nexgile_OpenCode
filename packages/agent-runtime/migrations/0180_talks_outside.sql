-- 0180_talks_outside: the conversations of an area in the memory service of another company too (REM-1, #2165).
--
-- An agent over there can go on with a conversation, and what it adds there comes back into it. This database has every conversation in any case, and
-- an administrator says yes to it with a reason (the field `talks` of the setting `memoryServices.<kind>`).
--
-- Such a service cannot delete or change a single message. So when one is deleted here, the whole copy goes, and a new part with what is left takes
-- its place.

alter table memory_services
  add column talks text check (talks in ('on', 'leaving')),  -- leaving: the service deletes what stood there. Null: there are none
  add column talks_since timestamptz,
  add column talks_found boolean not null default false,     -- those of before were looked for
  add column talks_lost boolean not null default false,      -- this database came back from a backup, so there can be some in the service that no row names
  add column talks_away_since timestamptz,                   -- it does not take conversations. The entries of the memory can go there nevertheless
  add column talks_away_why text;

-- A conversation that is in the service, or on its way there or back.
create table talks_outside (
  area_id text not null,
  service text not null,
  conversation_id text not null,                   -- without a reference: the row stays until the service has deleted it
  part int not null check (part > 0),
  person_id text not null,
  state text not null check (state in ('waits', 'there', 'goes')),
  news int not null default 1,                     -- one more with each change here, so that nobody calls it finished who has not seen the last one
  begun_at timestamptz,                            -- somebody has begun to bring it there. Null: it is nowhere else
  said_there int[] not null default '{}',          -- the numbers of the messages that the service has shown
  answers_there int[] not null default '{}',       -- and of those with an answer there
  unsure_at timestamptz,                           -- since then something is on its way there. As long as this stands here the service is asked first
  again_at timestamptz,                            -- something went there a second time then, because nobody could see the first one. It is looked at once more, later
  kept_until timestamptz,                          -- the service was told to forget it by itself then
  looked_at timestamptz,                           -- when somebody has asked last what others have added there
  tries int not null default 0,
  after timestamptz,                               -- nobody tries it again before
  holder text,                                     -- the program that works on it, and until when nobody else does
  held_until timestamptz,
  primary key (area_id, service, conversation_id, part),
  foreign key (area_id, service) references memory_services (area_id, id)
);
create unique index talks_outside_now_idx on talks_outside (area_id, service, conversation_id) where state <> 'goes';
create index talks_outside_due_idx on talks_outside (area_id, service, after nulls first) where state in ('waits', 'goes');
create index talks_outside_conversation_idx on talks_outside (area_id, conversation_id);

-- What others have added to a conversation in the service. The next message of the person takes it along.
create table conversation_heard (
  area_id text not null,
  conversation_id text not null,
  id text not null,                                -- its name in the service
  at timestamptz not null,                         -- as whoever wrote it there has said it
  body bytea,                                      -- who and what, encrypted with the key of the case. Null: a message has taken it along
  turn int,                                        -- this one
  primary key (area_id, conversation_id, id),
  foreign key (area_id, conversation_id) references conversations (area_id, id) on delete cascade
);
create index conversation_heard_new_idx on conversation_heard (area_id, conversation_id, at) where body is not null;

-- Whoever answers, stops or deletes a message, on any way: the service hears of it out of the same transaction.
create function tell_talk_service() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.said <> ''::bytea then
    if not ((new.answered is not null and old.answered is null) or (new.over_at is not null and old.over_at is null)) then
      return null;
    end if;
    -- whoever says yes or no to it waits for the messages that are on their way, as with the entries of the memory
    perform pg_advisory_xact_lock_shared(hashtextextended('memory_service:' || new.area_id, 0));
    insert into talks_outside as o (area_id, service, conversation_id, part, person_id, state)
      select c.area_id, s.id, c.id, 1 + coalesce((select max(p.part) from talks_outside p where p.area_id = c.area_id and p.service = s.id and p.conversation_id = c.id), 0), c.person_id, 'waits'
      from memory_services s join conversations c on c.area_id = s.area_id and c.id = new.conversation_id
      where s.area_id = new.area_id and s.talks = 'on' and s.state in ('moving', 'used') and c.state <> 'deleting' and c.person_id not like 'try:%'
      on conflict (area_id, service, conversation_id) where state <> 'goes' do update set state = 'waits', news = o.news + 1, tries = 0, after = null;
    return null;
  end if;

  -- its words are gone here
  delete from conversation_heard where area_id = old.area_id and conversation_id = old.conversation_id and (tg_op = 'UPDATE' or turn = old.number or at <= old.said_at);
  delete from talks_outside where area_id = old.area_id and conversation_id = old.conversation_id and begun_at is null and state <> 'goes';
  update talks_outside set state = 'goes', tries = 0, after = null where area_id = old.area_id and conversation_id = old.conversation_id and state <> 'goes'
    and (tg_op = 'UPDATE' or unsure_at is not null or holder is not null or old.number = any (said_there) or old.number = any (answers_there));
  if tg_op = 'DELETE' then
    perform pg_advisory_xact_lock_shared(hashtextextended('memory_service:' || old.area_id, 0));
    insert into talks_outside (area_id, service, conversation_id, part, person_id, state)
      select c.area_id, s.id, c.id, 1 + coalesce((select max(p.part) from talks_outside p where p.area_id = c.area_id and p.service = s.id and p.conversation_id = c.id), 0), c.person_id, 'waits'
      from memory_services s join conversations c on c.area_id = s.area_id and c.id = old.conversation_id
      where s.area_id = old.area_id and s.talks = 'on' and s.state in ('moving', 'used') and c.state <> 'deleting' and c.person_id not like 'try:%'
        and exists (select from conversation_turns t where t.area_id = c.area_id and t.conversation_id = c.id)
      on conflict (area_id, service, conversation_id) where state <> 'goes' do nothing;
  end if;
  return null;
end
$$;
create trigger talk_service_told after update of said, answered, over_at or delete on conversation_turns for each row execute function tell_talk_service();

grant select, insert, update, delete on talks_outside, conversation_heard to nexgile_agents;

do $$
declare
  t text;
begin
  foreach t in array array['talks_outside', 'conversation_heard'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$p$, t);
  end loop;
end
$$;
