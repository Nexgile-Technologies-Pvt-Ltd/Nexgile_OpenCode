-- A store of the company that keeps whole files, cuts them itself and gives them ids of its own (KNW-1, #2155). docs/agents/company-index.md
alter table outside_indexes add column there text;                                   -- the id that the store has given it, where it does not take our name
alter table outside_documents add column files text[] not null default '{}';         -- the ids of its files over there
