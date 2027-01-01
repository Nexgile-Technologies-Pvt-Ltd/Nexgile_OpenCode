-- 0271_where_it_works: at which address in the browser an installation works, and with which object store (#2215). A copy of the database that is started at
-- another address has every key and every schedule of the first Runtime, and would do its work a second time. So it says at the start where it was, and a person
-- says what happened: "recovery moved", or "recovery apart". docs/agents/copies.md
alter table installation add column address text;            -- null: no program since this version has started
alter table installation add column objects_at text;         -- the kind of the object store and its place, never a key. Null for a folder
alter table installation add column apart_at timestamptz;    -- since when it is a Runtime of its own that was made from a copy of another one
alter table installation add column apart_from text;         -- and the address of that one
alter table installation add constraint installation_apart_check check ((apart_from is null) = (apart_at is null));
