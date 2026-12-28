-- migrate: no-transaction
-- 0116_notices_in_chat: the emails that a card in a chat program has taken the place of (CHN-5, #1993), for when that card is gone. Without it, each card
-- that goes read all notices.
drop index concurrently if exists notices_in_chat_idx;
create index concurrently notices_in_chat_idx on notices (area_id, about_id) where result = 'in_chat';
