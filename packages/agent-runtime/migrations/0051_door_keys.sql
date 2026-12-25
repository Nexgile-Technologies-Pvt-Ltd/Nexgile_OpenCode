-- 0051_door_keys: the access keys with which an agent of another kit asked in a run (ADK-7, #1473). Until now a run knew only the key
-- that began it, so whoever made a second key of the same agent could ask with it and approve the request themselves.

-- Each access key that asked in a run of an outside agent, once, in the order in which they came. Null: a run of the Runtime itself, or a
-- run from before this file, which knows only the key that began it (`started_by`).
alter table runs add column door_keys jsonb;     -- ["key-1", "key-2"]

-- The access key of the call, for an event that an agent of another kit caused. The record says with which key each thing was asked.
alter table run_events add column actor_key text;
-- Not checked against the rows that are there: they have no key, and the check would read the whole table while nobody can write to it.
alter table run_events add constraint run_events_actor_key_check check (actor_key is null or actor_kind = 'agent') not valid;
