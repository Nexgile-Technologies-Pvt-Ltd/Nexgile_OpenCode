-- SPC-13: an import records the phases the repository's workflow.json approved as approvals with source `import`
-- (the person who applied the import is the approver), and keeps what a failed apply names.
alter table spec_phase_approvals drop constraint spec_phase_approvals_source_check;
alter table spec_phase_approvals add constraint spec_phase_approvals_source_check check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'import'));

-- the paths, the file and the GitHub status a failed apply names (never file text)
alter table spec_imports add column error_details jsonb check (error_details is null or (jsonb_typeof(error_details) = 'object' and pg_column_size(error_details) <= 65536));
