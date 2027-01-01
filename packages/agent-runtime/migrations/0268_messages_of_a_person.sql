-- 0268_messages_of_a_person: a request of a person is looked for in what other systems have sent, too (#2215). Such a message stands as it came for some days: a case takes some of
-- its fields, and some messages begin no case. docs/agents/requests-of-people.md
alter table person_request_finds drop constraint person_request_finds_place_check;
alter table person_request_finds add constraint person_request_finds_place_check check (place in ('cases', 'memory', 'kept', 'bases', 'channels', 'messages')) not valid;
alter table person_request_finds validate constraint person_request_finds_place_check;

-- The program looks there for the requests that are open at this moment, too.
select set_config('agent_runtime.area_id', '*', true);
update person_requests set work = 'look', tries = 0, after = null where state = 'open' and proven_at is not null and work is null and places ? 'looked';
