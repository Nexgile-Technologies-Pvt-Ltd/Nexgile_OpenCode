-- An app a person connected (HND-06) counts as signed in through their organisation's identity provider while the
-- sign-in it was allowed in lasts (PLT-18's enforcement, docs/cloud/single-sign-on.md#enforcement). Before, no app
-- ever did: a member of an organisation that requires its own sign-in could connect a coding agent or the desktop
-- app, and every call of it to that organisation was refused.
--
-- `identity_provider_id` is the provider of the session the person allowed the app in, `identity_provider_until` that
-- session's end (`user_sessions.absolute_expires_at`, at most `session_max_hours` after the sign-in). Both null: the
-- app was allowed in another sign-in, or before this migration. No foreign key, as in `user_sessions`: a provider that
-- was removed is no organisation's active one, so its id lets nobody in.
alter table oauth_grants add column identity_provider_id uuid;
alter table oauth_grants add column identity_provider_until timestamptz;
alter table oauth_grants add constraint oauth_grants_identity_provider_check
  check ((identity_provider_id is null) = (identity_provider_until is null)) not valid;
alter table oauth_grants validate constraint oauth_grants_identity_provider_check;
