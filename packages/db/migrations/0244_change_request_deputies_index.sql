-- migrate: no-transaction
-- SCP-3 (#1050) with SGN-8 (#1082): the index of 0243 on change_request_decisions, for an account that is deleted, built
-- concurrently so that writes go on during the build. It is dropped concurrently first, because a failed build leaves an
-- invalid index and the file runs again from the top.
drop index concurrently if exists change_request_decisions_for_user_idx;
create index concurrently change_request_decisions_for_user_idx
  on change_request_decisions (for_user_id) where for_user_id is not null;
