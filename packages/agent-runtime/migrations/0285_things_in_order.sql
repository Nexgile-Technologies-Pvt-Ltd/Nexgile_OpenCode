-- migrate: no-transaction
-- 0285_things_in_order: the list of things of a large knowledge base is there at once (#2215). `knowledge_things_name_idx` has the order of letters that `like` needs, which is not the
-- order of the list, and under row-level security the program cannot use it for `like` either. So each page of the list read and sorted every thing of the base. The new one has the order
-- of the list and holds only what the list shows without a search: the names that stand for a thing.
--
-- `action_attempts_agent_idx` begins with a value of a JSON column, by which the program cannot look either. What an agent did is read by time (`action_attempts_claimed_idx`), and this
-- index only cost something with each action.
drop index concurrently if exists knowledge_things_order_idx;
create index concurrently knowledge_things_order_idx on knowledge_things (area_id, base_id, (left(key, 100)), id) where id = root_id;
drop index concurrently if exists knowledge_things_name_idx;
drop index concurrently if exists action_attempts_agent_idx;
