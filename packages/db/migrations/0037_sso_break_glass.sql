-- PLT-18 M4: single sign-on enforcement's owner break-glass (apps/platform-api/src/modules/sso/break-glass.ts,
-- docs/cloud/single-sign-on.md#enforcement).
--
-- When an organisation's active identity provider is `enforced`, its owners can still reach it through the default
-- provider (or a personal API token), so a broken provider never locks the organisation out. Each session or token
-- that does is recorded once per provider: the first request inserts its row (`on conflict do nothing` decides two at
-- once), writes `sso.break_glass_used` and tells the other owners; later requests of the same session find the row.
-- `principal_key` is `session:<id>` or `token:<id>`. The rows go with their provider (removing a provider deletes
-- them), their organisation and the owner's account (OPS-07's deletion job, by cascade). Tenant table: RLS by `org_id`.

create table sso_break_glass_uses (
  org_id uuid not null references organizations(id) on delete cascade,
  provider_id uuid not null references org_identity_providers(id) on delete cascade,
  principal_key text not null check (length(principal_key) between 1 and 80),
  user_id uuid not null references users(id) on delete cascade,
  used_at timestamptz not null,
  primary key (org_id, principal_key, provider_id)
);
create index sso_break_glass_uses_provider_idx on sso_break_glass_uses (provider_id);
alter table sso_break_glass_uses enable row level security;
alter table sso_break_glass_uses force row level security;
create policy org_isolation on sso_break_glass_uses
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
