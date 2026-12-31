-- 0195_how_pages_were_read: how a source has read each page (KNW-3, #2157): as the website gives it, or in a browser that runs its scripts, how long that took, and
-- why the browser was asked. The report shows it, and the next reading knows by it that the website cannot say of such a page that nothing has changed.
-- Without a value: it was read by a program of before, so without a browser.
--
-- Lock footprint: the column is added empty, without a default, so no table is written again.
alter table knowledge_source_pages add column how jsonb;
