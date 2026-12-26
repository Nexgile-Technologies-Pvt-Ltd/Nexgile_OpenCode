-- 0066_key_in_use: a new first key of `encryptionKeys` encrypts nothing before every program that works has it (RTM-8, #1643). So programs with
-- the settings of before and after a change work side by side, and none meets something that it cannot open.
--
-- Since when a program encrypts with the key. Null: it waits for the others, or it only opens what is older.
alter table encryption_keys add column in_use_since timestamptz;

-- The names of the keys that a program can open. Null: a version of the Runtime that does not say so.
alter table agent_engine.workers add column keys text[];
