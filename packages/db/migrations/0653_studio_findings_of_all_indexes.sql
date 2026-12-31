-- migrate: no-transaction
-- EVA-8 (#2193): what the columns of 0652_studio_findings_of_all.sql are looked for by.
-- Built while people go on writing; a build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists studio_findings_given_to;
create index concurrently studio_findings_given_to on studio_findings (given_to) where given_to is not null;
drop index concurrently if exists studio_finding_events_to_user;
create index concurrently studio_finding_events_to_user on studio_finding_events (to_user) where to_user is not null;
drop index concurrently if exists studio_finding_events_newest;
create index concurrently studio_finding_events_newest on studio_finding_events (org_id, at);
drop index concurrently if exists studio_agent_watches_limit;
create index concurrently studio_agent_watches_limit on studio_agent_watches (org_id, limit_id) where limit_id is not null;
