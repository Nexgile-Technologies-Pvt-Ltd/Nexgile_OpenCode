-- migrate: no-transaction
-- PRQ-2 (#2316): the findings of a month, and the answers to a kind of finding (0669_review_rules.sql).
-- Built while reviews go on; a build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists pull_request_review_findings_month_idx;
create index concurrently pull_request_review_findings_month_idx on pull_request_review_findings (org_id, created_at);
drop index concurrently if exists pull_request_review_findings_kind_idx;
create index concurrently pull_request_review_findings_kind_idx on pull_request_review_findings (org_id, repository_id, kind, status_at) where kind is not null and status = 'closed';
drop index concurrently if exists pull_request_review_findings_closed_idx;
create index concurrently pull_request_review_findings_closed_idx on pull_request_review_findings (org_id, repository_id, path) where status = 'closed';
