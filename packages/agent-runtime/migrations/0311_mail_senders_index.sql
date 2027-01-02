-- migrate: no-transaction
-- 0311_mail_senders_index: a run and those that belong together with it can have read thousands of answers, and few of them are such an email (#2215).
drop index concurrently if exists observations_mail_sender_idx;
create index concurrently observations_mail_sender_idx on observations (area_id, run_id) where mail_sender is not null;
