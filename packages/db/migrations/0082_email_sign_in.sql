-- PLT-03, ADR 0013: the built-in sign-in by a code sent to the person's email address
-- (apps/platform-api/src/modules/identity/email-handlers.ts and store.ts).
--
-- One row per code asked for. The code itself is never stored: `code_hash` is the SHA-256 of the browser binding
-- token (32 random bytes kept only in the browser's cookie) followed by the code, so a copy of the database cannot be
-- searched for the 8 digits. A row is found by the hash of that binding token, is good for 10 minutes and one
-- sign-in, and ends at the fifth wrong code.
--
-- Like sign_in_attempts it belongs to no person yet: no row-level security and no grant for nexgile_app; only
-- Db.system('identity.lookup') and the identity.cleanup job (rows older than a day) reach it. GLOBAL_TABLES.md lists it.

create table email_sign_in_codes (
  id uuid primary key,
  email citext not null check (length(email) <= 320),
  browser_binding_hash bytea not null unique check (length(browser_binding_hash) = 32),
  code_hash bytea not null check (length(code_hash) = 32),
  return_to text not null check (length(return_to) <= 2048),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  failed_attempts int not null default 0 check (failed_attempts between 0 and 100),
  created_ip inet
);
create index email_sign_in_codes_created_at_idx on email_sign_in_codes (created_at);
revoke all on email_sign_in_codes from nexgile_app;
