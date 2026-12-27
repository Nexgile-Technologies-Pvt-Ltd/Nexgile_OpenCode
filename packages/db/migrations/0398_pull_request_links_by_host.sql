-- migrate: no-transaction
-- A repository that is mirrored has one full name on two Git hosts, and each host counts its pull requests from 1: an item may be
-- linked to number 12 of both. The index that keeps a link from being made twice now tells the hosts apart (a link without a
-- provider is GitHub's). Built concurrently so that writes go on during the build, and dropped concurrently first, because a failed
-- build leaves an invalid index and the file runs again from the top; the old index goes last, so links are never made twice meanwhile.
drop index concurrently if exists work_item_links_request_key;
create unique index concurrently work_item_links_request_key
  on work_item_links (org_id, item_id, coalesce(ref->>'provider', 'github'), lower(ref->>'repo'), (ref->>'number'))
  where kind = 'pull_request' and unlinked_at is null;
drop index concurrently if exists work_item_links_pull_request_key;
