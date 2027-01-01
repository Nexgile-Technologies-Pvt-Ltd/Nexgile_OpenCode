-- CMP-7 (#2439): who uses an entry of the company map hears of a change that alters numbers, once (apps/platform-api/src/company-map/versions/tell.ts, docs/cloud/company-map-versions.md).
--
-- company_maps.told_version: the last version of which the people who use its entries have been told. It moves in the transaction that tells them, so nobody is told twice and nobody is forgotten.
--   What counted before this column came is told to nobody.
--
-- Expand only: a new column with a value, which the release before this one does not know. What that one approves meanwhile is told by this one afterwards.
alter table company_maps add column told_version integer not null default 0 check (told_version >= 0);
update company_maps set told_version = version;
