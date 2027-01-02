-- 0334_unlocked_files: a bank statement comes as a PDF that opens only with a password, and the password comes in the second email. Nobody in the program could read it, the agent wrote
-- "I cannot open this file", and a person began to copy the numbers by hand (#2215). Now somebody, or a secret of the area, opens it once. docs/agents/locked-files.md
--
-- The file stays as it came, with its lock: that one is sent on and saved. Beside it lies the open one, for whoever reads it here: in the same place, with the same key, so it is deleted
-- together with the file. The password itself stands nowhere.
alter table files add column unlocked jsonb;       -- {parts: [[name, size], …], size, digest, type, isPartly, at, by: {kind, …}}. isPartly: an archive in which a file still has a lock of its own
alter table files add column lock_tries smallint not null default 0 check (lock_tries >= 0); -- wrong passwords since the last right one
alter table files add column lock_tried_at timestamptz;
