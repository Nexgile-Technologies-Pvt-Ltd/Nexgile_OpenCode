-- #1147: the groups of an organisation's identity provider can give its people their role (apps/platform-api/src/modules/sso/group-roles.ts;
-- docs/cloud/single-sign-on.md, "Roles from groups").
--
-- org_identity_providers.group_roles: the owner's table, a list of {"group": <name as the provider sends it>, "role": "admin" | "editor" | "viewer"},
-- at most 50. Empty: groups give no roles.
alter table org_identity_providers add column group_roles jsonb not null default '[]' check (jsonb_typeof(group_roles) = 'array' and jsonb_array_length(group_roles) <= 50);
-- memberships.role_group: the group that gave the member the role they have now. Null: somebody chose it, an invitation or a default did. It goes
-- when somebody changes the role by hand and when the provider is turned off or removed.
alter table memberships add column role_group text check (length(role_group) between 1 and 256);
