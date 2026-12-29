-- migrate: no-transaction
-- QAL (#1865): when an account is deleted, the mentions of that person in everybody's comments go: this finds them without reading every comment.
drop index concurrently if exists spec_comments_mentions_idx;
create index concurrently spec_comments_mentions_idx on spec_comments using gin (mentions) where mentions <> '{}';
drop index concurrently if exists test_comments_mentions_idx;
create index concurrently test_comments_mentions_idx on test_comments using gin (mentions) where mentions <> '{}';
