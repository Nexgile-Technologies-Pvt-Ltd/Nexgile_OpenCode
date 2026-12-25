-- 0011_sign_in_checks: the groups of people who are signed in are asked for again every few minutes (RTM-9, #1375).
-- A refresh token may be used once at some services, so only one program asks for a session at a time: it holds the
-- session until `checking_until`. When the service does not answer, that is also when it is asked again.
alter table sign_ins add column checking_until timestamptz;
create index sign_ins_checked_at_idx on sign_ins (checked_at) where ended_at is null and refresh_token is not null;
