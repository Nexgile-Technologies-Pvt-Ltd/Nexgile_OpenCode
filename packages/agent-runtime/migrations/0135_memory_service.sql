-- 0135_memory_service: the memory of an area in a service of another company (#2083).
--
-- This database keeps the book in any case: who has written what, when, out of which case, until when, and a copy of the text. So nothing is lost
-- while the service does not answer, and the way back is always open. Which service an area uses is a setting of its administrators
-- (`memoryServices.<kind>`), with its reason; here is how far the texts are.

create table memory_services (
  area_id text not null references areas (id),
  id text not null,
  kind text not null,                              -- the key of the setting, such as mem0
  setting int not null,                            -- the number of the change that says where it is: its seal is looked at each time
  space text not null,                             -- the name under which the service keeps the entries of this area, and of no other
  state text not null check (state in ('moving', 'used', 'leaving', 'over')),
  began_at timestamptz not null,
  used_at timestamptz,                             -- since when agents read from it: everything was there then
  leaving_at timestamptz,                          -- since when agents read from this database again, and the service deletes one entry after the other
  over_at timestamptz,                             -- nothing stands there any more. The service was asked again
  entries int not null default 0,                  -- how many there were when they had all moved
  deleted int not null default 0,                  -- how many the service has deleted and not shown again
  given_up int,                                    -- so many stand there still, and an administrator has said that nobody asks any more
  away_since timestamptz,                          -- since when it does not answer. Null: it does
  away_why text,
  primary key (area_id, id),
  check ((state = 'over') = (over_at is not null))
);
create unique index memory_services_one_idx on memory_services (area_id) where state <> 'over';

-- An entry that is in the service, or on its way there or back.
create table memory_outside (
  area_id text not null,
  service text not null,
  memory_id text not null,                         -- both without a reference: the row stays until the service has deleted the entry, too
  number int not null,
  about text not null,                             -- the subject, as the service knows it
  state text not null check (state in ('waits', 'there', 'doubt', 'stays', 'differs', 'missing', 'goes')),
  there text,                                      -- its id in the service. Null: none is known
  version int,                                     -- which version the service has shown
  sent int,                                        -- which one it has taken and not shown yet
  tried_at timestamptz,                            -- somebody has begun to send it: without an id, nobody knows whether it is there
  seen_at timestamptz,
  tries int not null default 0,
  after timestamptz,                               -- nobody tries it again before
  holder text,                                     -- the program that works on it, and until when nobody else does
  held_until timestamptz,
  deletion_id text,                                -- what people delete together is not over before the service has deleted it
  primary key (area_id, service, memory_id, number),
  foreign key (area_id, service) references memory_services (area_id, id)
);
create index memory_outside_due_idx on memory_outside (area_id, service, after nulls first) where state in ('waits', 'doubt', 'goes');
create index memory_outside_state_idx on memory_outside (area_id, service, state);
create index memory_outside_about_idx on memory_outside (area_id, service, about);
create index memory_outside_seen_idx on memory_outside (area_id, service, seen_at) where state = 'there';
create index memory_outside_deletion_idx on memory_outside (area_id, deletion_id) where deletion_id is not null;

-- How a service knows the subject of a memory: one name for all agents, so that everything about somebody is found and deleted together.
create function memory_about(field text, subject text) returns text language sql immutable as $$
  select case when field = '' then 'everybody' when length(field) + length(subject) < 200 then field || ':' || subject else field || ':sha256:' || encode(sha256(convert_to(subject, 'UTF8')), 'hex') end
$$;

-- Whoever writes, corrects or deletes an entry, on any way: the service hears of it out of the same transaction, or the entry is not there either.
create function tell_memory_service() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    delete from memory_outside where area_id = old.area_id and memory_id = old.memory_id and number = old.number and there is null and tried_at is null;
    update memory_outside set state = 'goes', tries = 0, after = null, deletion_id = old.deletion_id where area_id = old.area_id and memory_id = old.memory_id and number = old.number;
    return null;
  end if;
  -- whoever connects a service or leaves it waits for the writers that are on their way, so that each entry is known there or found by the first look
  perform pg_advisory_xact_lock_shared(hashtextextended('memory_service:' || new.area_id, 0));
  insert into memory_outside as o (area_id, service, memory_id, number, about, state)
    select new.area_id, s.id, new.memory_id, new.number, memory_about(m.field, m.subject), 'waits'
    from memory_services s join agent_memories m on m.area_id = s.area_id and m.id = new.memory_id
    where s.area_id = new.area_id and s.state in ('moving', 'used')
    on conflict (area_id, service, memory_id, number) do update set state = 'waits', tries = 0, after = null;
  return null;
end
$$;
create trigger memory_service_told after insert or update of version or delete on agent_memory_state for each row execute function tell_memory_service();

-- The key of a service lies beside the other secrets of the area, under a name that no connection can have.
alter table secrets drop constraint secrets_name_check;
alter table secrets add constraint secrets_name_check check (name ~ '^([a-z][a-z0-9-]{0,62}|model:[a-z0-9][a-z0-9-]{0,63}|events:[a-z][a-z0-9-]{0,62}|memory:[a-z0-9]{1,40})$');

grant select, insert, update on memory_services to nexgile_agents;
grant select, insert, update, delete on memory_outside to nexgile_agents;

alter table memory_services enable row level security;
alter table memory_services force row level security;
create policy one_area on memory_services
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table memory_outside enable row level security;
alter table memory_outside force row level security;
create policy one_area on memory_outside
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
