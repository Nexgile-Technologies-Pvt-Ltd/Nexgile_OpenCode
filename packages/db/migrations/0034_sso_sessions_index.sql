-- migrate: no-transaction
-- PLT-18 M2: disabling or removing an organisation's identity provider revokes the live sessions it made
-- (`user_sessions.identity_provider_id`, added by 0033). Built concurrently on the existing table; dropped first,
-- because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists user_sessions_identity_provider_idx;
create index concurrently user_sessions_identity_provider_idx on user_sessions (identity_provider_id) where identity_provider_id is not null and revoked_at is null;
