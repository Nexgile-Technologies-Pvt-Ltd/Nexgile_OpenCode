-- 0053_waits_until: until when a step waits by itself (CNS-3, #1519). Until now only the engine knew it, so a page could say of a case that it
-- waits, and not for how long. An older program leaves it empty.

-- Of a step of the kind `wait` for a time, while it waits. Null for every other step: what an approval, a question, an event or a worker is
-- waited for stands in its own row. Also null for a step that began to wait before this file.
alter table run_steps add column waits_until timestamptz;
