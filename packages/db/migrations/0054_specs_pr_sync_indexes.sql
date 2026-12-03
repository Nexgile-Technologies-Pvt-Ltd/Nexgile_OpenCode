-- migrate: no-transaction
-- SPC-12: indexes of pull request links on SPC-10's existing `work_item_links`, built concurrently and dropped first,
-- because a failed build leaves an invalid index and the file runs again from the top.
-- - a pull request's links by repository and number, unlinked ones included (a link a person removed is never added
--   again by a mention);
-- - the open (or never read) pull requests by repository and head branch: `status` deliveries name branches, not pull
--   requests, and the 6-hourly reconciliation reads every one of them.
drop index concurrently if exists work_item_links_pull_request_idx;
create index concurrently work_item_links_pull_request_idx on work_item_links (org_id, lower(ref->>'repo'), (ref->>'number')) where kind = 'pull_request';
drop index concurrently if exists work_item_links_open_pull_request_idx;
create index concurrently work_item_links_open_pull_request_idx on work_item_links (org_id, lower(ref->>'repo'), (ref->>'headRef'))
  where kind = 'pull_request' and unlinked_at is null and (ref->>'state' is null or ref->>'state' in ('open', 'draft'));
