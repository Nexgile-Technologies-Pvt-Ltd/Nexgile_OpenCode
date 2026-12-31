-- migrate: no-transaction
-- 0260_refused_sites_index: finds the last site that the Runtime refused to a browser outside, for the page that says where browsers run (APP-4, #2149). An area without such a place has none, and it stays empty there.
drop index concurrently if exists computers_refused_idx;
create index concurrently computers_refused_idx on computers (area_id, refused_at desc) where refused_site is not null;
