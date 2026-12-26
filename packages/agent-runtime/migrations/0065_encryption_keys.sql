-- 0065_encryption_keys: which keys of the settings (`encryptionKeys`) this database rests on (RTM-8, #1643). A program that starts without one
-- of them, or with another key under its name, notices it before anybody meets a case that cannot be read.
create table encryption_keys (
  name text primary key check (name ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  -- the id of the public key that belongs to its signatures: only this key makes it, and it tells nothing about it. Null: no program has had
  -- the key since this table is there
  mark text check (mark ~ '^[0-9a-f]{16}$'),
  known_since timestamptz not null default now()
);
-- a key that nothing needs any more goes from the list when the settings do not name it
grant select, insert, update, delete on encryption_keys to nexgile_agents;

-- `keys renew` encrypts the hidden values anew. What they are, and of which case, nobody changes.
grant update (digest, ciphertext, key_id) on hidden_values to nexgile_agents;
