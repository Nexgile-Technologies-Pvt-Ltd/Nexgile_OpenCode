-- migrate: no-transaction
-- 0208_turn_signs_index: finds messages that say something of the answer before them, for a look at what went wrong (EVA-7, #2192).
drop index concurrently if exists conversation_turns_sign_idx;
create index concurrently conversation_turns_sign_idx on conversation_turns (area_id, said_at) where sign is not null;
