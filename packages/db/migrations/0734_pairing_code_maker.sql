-- LST-5 (#2405): a code that pairs a relay (apps/platform-api/src/relay/service.ts) or a Runtime (apps/platform-api/src/studio/runtimes/) works only
-- while whoever made it is still a member of the organisation.
--
-- code_made_by: who asked for the code that is open now. Null: a code from before this migration, one of the platform's own (a Runtime for a trial or
-- for real work that we run), or none; whoever deletes their account leaves the organisation first, which ends the code.
--
-- Expand only: a null in every row of before, whose codes are over 15 minutes later. The indexes are in 0735.
alter table relays add column code_made_by uuid references users (id) on delete set null;
alter table studio_runtimes add column code_made_by uuid references users (id) on delete set null;
