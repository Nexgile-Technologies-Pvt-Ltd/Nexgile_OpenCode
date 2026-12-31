-- BIG-3 (#2267), found in the walk of #2226: a real model puts a flag on nearly every page of a whole product, so one press takes them along when the
-- person says so. with_flags: a page of this press stays out neither for a flag nor because an agent still looks at it; each flag stands open in its
-- page, as with "Accept with the flag" on one.
alter table page_takes add column with_flags boolean not null default false;
