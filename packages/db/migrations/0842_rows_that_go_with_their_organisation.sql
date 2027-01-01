-- USE-3 (#2467): three tables whose rows could stay after their organisation was deleted. Each of them went with something else that a row may be without:
--
-- data_pages (and with it data_schedules, data_schedule_runs, data_page_changes_read): with its connection, which a page over the company map does not have (0839).
-- company_map_asked: with the connection that it chose, which a question without an answer does not have.
-- spec_saved_views: with its project, which a view of "My work" does not have.
--
-- So each gets a key to the organisation itself. Before that goes what is left of organisations that are deleted already: it should have gone with them, and nobody can read it.
-- Expand only: three foreign keys.
delete from data_pages t where not exists (select 1 from organizations o where o.id = t.org_id);
delete from company_map_asked t where not exists (select 1 from organizations o where o.id = t.org_id);
delete from spec_saved_views t where not exists (select 1 from organizations o where o.id = t.org_id);

alter table data_pages add constraint data_pages_org_id_fkey foreign key (org_id) references organizations (id) on delete cascade not valid;
alter table data_pages validate constraint data_pages_org_id_fkey;
alter table company_map_asked add constraint company_map_asked_org_id_fkey foreign key (org_id) references organizations (id) on delete cascade not valid;
alter table company_map_asked validate constraint company_map_asked_org_id_fkey;
alter table spec_saved_views add constraint spec_saved_views_org_id_fkey foreign key (org_id) references organizations (id) on delete cascade not valid;
alter table spec_saved_views validate constraint spec_saved_views_org_id_fkey;
