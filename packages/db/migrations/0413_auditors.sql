-- Somebody who reads the audit log without being an administrator of the organisation: an auditor, a data protection officer, the
-- security team (docs/cloud/organisations-and-roles.md, "Auditors"; apps/platform-api/src/authz/policy.ts, `memberAllows`).
--
-- memberships.auditor: with it a member of any role reads and exports the audit log. It gives nothing else, goes with the membership,
-- and changes nothing for owners and admins, whose role allows it.
alter table memberships add column auditor boolean not null default false;
