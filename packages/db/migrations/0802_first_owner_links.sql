-- CTL-10: the link of the first owner of an installation for one customer (apps/platform-api/src/modules/installation/first-owner.ts).
--
-- An installation with PLATFORM_SINGLE_ORG=1 has one organisation, and nobody can sign up. `bun run admin installation first-owner` makes one
-- link for one address; whoever signs in with that address and opens it makes the organisation and is its Owner. The row goes in the same
-- transaction, so the link works once. There is one row at most (`is_only`): a new link takes the place of the one before.
--
-- A global table (GLOBAL_TABLES.md): there is no organisation yet. The command and the lookup of the token use `Db.system('installation')`. The
-- request role only takes the link away when it makes the organisation: it sees neither the address nor the token's hash.
create table first_owner_links (
  id uuid primary key,
  is_only boolean not null default true unique check (is_only),
  org_name text not null check (length(org_name) between 1 and 80),
  org_slug text not null check (org_slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  email citext not null check (length(email) <= 320),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  made_by text not null check (length(made_by) between 1 and 320),
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > created_at)
);
revoke all on first_owner_links from nexgile_app;
grant select (id, expires_at), delete on first_owner_links to nexgile_app;
