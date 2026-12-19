-- WI-7: external links. A work item, a feedback item and a theme may link to an address outside Nexgile (a ticket
-- being migrated, a support case, a design file): `https` only, with an optional title, at most 20 on each, shown with
-- its host and never fetched by the server. The routes check the address (`isExternalUrl` of
-- packages/platform-client/src/schemas/common.ts) and the count, under the row lock of the item or theme they link
-- from, which also keeps one address from being linked twice; the checks below only bound what a row can hold.
--
-- work_item_links: kind `external`, ref `{ url, title }` (title null when none was given).
alter table work_item_links drop constraint work_item_links_kind_check;
alter table work_item_links add constraint work_item_links_kind_check check (kind in ('pull_request', 'thread', 'external'));

-- feedback_links: to_kind `external` with no to_id, the address in `url` and the optional title in `title`. The other
-- kinds keep their to_id and have neither.
alter table feedback_links drop constraint feedback_links_to_kind_check;
alter table feedback_links add constraint feedback_links_to_kind_check check (to_kind in ('spec', 'work_item', 'external'));
alter table feedback_links alter column to_id drop not null;
alter table feedback_links
  add column url text check (url is null or (length(url) between 9 and 2048 and url like 'https://%')),
  add column title text check (title is null or length(title) between 1 and 200);
alter table feedback_links add constraint feedback_links_external_check
  check (case when to_kind = 'external' then to_id is null and url is not null else to_id is not null and url is null and title is null end);
