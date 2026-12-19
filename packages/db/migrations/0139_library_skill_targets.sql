-- SSK-4: who a Skills Library skill is for. `coding_agent` (every skill so far): desktop apps and cloud workspaces
-- load it. `specs_agent`: a spec project's skill published to the organisation, which other projects add as a copy;
-- desktop apps and workspaces never load or install it, and it is never For everyone.
--
-- A name stays the organisation's once, whatever the target (the unique key on (org_id, name) is kept, so the release
-- before this one, whose publish versions a skill by name, keeps working).
--
-- A new column with a constant default is metadata only (no rewrite). Its check allows every existing row (all
-- `coding_agent`), so it is added `not valid` and validated afterwards, a scan that lets reads and writes go on. The
-- release before this one never reads it and writes the default.
alter table library_skills add column if not exists target text not null default 'coding_agent';
alter table library_skills drop constraint if exists library_skills_target_check;
alter table library_skills add constraint library_skills_target_check check (target in ('coding_agent', 'specs_agent')) not valid;
alter table library_skills validate constraint library_skills_target_check;
