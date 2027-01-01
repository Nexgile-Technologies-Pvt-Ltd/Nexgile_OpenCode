-- CLI-1 (#2370): sign in with a code (RFC 8628, docs/cloud/oauth.md). A program without a browser gets a code for itself and shows the person
-- another one, which they type at /oauth/device. What they are asked then is an `oauth_requests` row like any other; this row says which program
-- waits for the answer, and what is known of it. Both live for ten minutes.
--
-- The rows belong to nobody and to no organisation (GLOBAL_TABLES.md): made before anyone is signed in (`Db.system('oauth.clients')`), read by the
-- code that the person typed, and by the SHA-256 of the program's code (`Db.system('oauth.verify')`). The request role reaches none of them. They
-- go with their request: when it is a day old (`oauth.cleanup`), or with the account of whoever opened it.
create table oauth_device_codes (
  device_hash bytea primary key check (length(device_hash) = 32),
  request_id uuid not null unique references oauth_requests(id) on delete cascade,
  user_code text not null unique check (user_code ~ '^[BCDFGHJKLMNPQRSTVWXZ]{8}$'),
  -- the address that the program asked from, as our own proxies saw it, and what it calls itself: the consent page shows both
  asked_from inet,
  program text check (length(program) between 1 and 200),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  -- how often it may ask for its answer; asking earlier makes it longer
  interval_seconds integer not null check (interval_seconds between 1 and 600),
  asked_at timestamptz,
  used_at timestamptz,
  family_id uuid,
  check ((used_at is null) = (family_id is null))
);
revoke all on oauth_device_codes from nexgile_app;
