-- SCN-4 (#2359): the notices of weaknesses (0780, docs/cloud/are-we-affected.md) go with their organisation.
--
-- Every other table of 0780 goes with its repository. A notice belongs to no repository, so it needs the organisation itself: without this key its rows stayed
-- after an organisation was deleted. Expand only: one foreign key.

alter table security_package_notices add constraint security_package_notices_org_id_fkey foreign key (org_id) references organizations(id) on delete cascade not valid;
alter table security_package_notices validate constraint security_package_notices_org_id_fkey;
