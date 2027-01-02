-- 0342_one_sender: one sender with very many starts holds up nobody else (#2215). docs/agents/starts.md#one-sender-with-very-many
alter table starts add column place_at timestamptz;  -- where it stands in the line: as if it had come then. Null: as it came (asked_at)
alter table starts add column held_from text;        -- it begins only after a person has looked: the sender, as in start_rounds
-- a digest with a key of the Runtime, and never an address: who has sent what began the run. Null: nobody knows it, or a person has let this sender go on
alter table start_rounds add column from_whom text;
grant update (from_whom) on start_rounds to nexgile_agents;
