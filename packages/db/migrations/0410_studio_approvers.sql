-- Somebody who approves in Studio without being an administrator of the organisation: the head of finance, a quality or a risk officer
-- (docs/cloud/organisations-and-roles.md, "Studio approvers"; apps/platform-api/src/authz/policy.ts, `memberAllows`).
--
-- memberships.studio_approver: with it a member of any role approves entries of the business map, test cases, releases and apps for the store.
-- It gives nothing else, goes with the membership, and changes nothing for owners and admins, whose role allows all of this.
alter table memberships add column studio_approver boolean not null default false;
