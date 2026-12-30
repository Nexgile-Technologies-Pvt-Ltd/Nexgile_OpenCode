-- DPH-1 (#2236): a requirement in full depth on the page of a feature: its title with a lasting number, a user story, and numbered
-- criteria (packages/spec-model/src/requirement-form.ts, apps/platform-api/src/specs/feature-rules.ts, docs/specs/features.md).
--
-- feature_rules.kind: `rule` for a rule of one line, `requirement` for the title of a requirement in full depth, `criterion` for one of
-- its criteria, whose number (`AC-MAT-001.2`) stands in `ref`. Every row of before is a rule. Null: the row was written by a release that
-- does not know the form; the page is read again before anybody sees its rules when it has the form (`BEHIND`). That is also why the column has
-- no default for new rows: while the release before this one still runs, the rows it writes can be told apart.
-- requirement_id: of a criterion, the row of its requirement. has_criteria: of a requirement, that it has any: they say what holds, so its
-- title is not counted, checked, tested or compared itself.
-- spec_documents.rules_form_revision: the revision at which the requirements in full depth of a feature were read last; null for a page
-- without any. Another revision than the text's: a release that does not know the form read the text since.
--
-- Nothing is renamed and no row gets another id, so what hangs on a rule (evidence, checks, tests, reasons) stays on it. Expand only.
alter table feature_rules add column if not exists kind text default 'rule';
alter table feature_rules alter column kind drop default;
alter table feature_rules add constraint feature_rules_kind_check check (kind in ('rule', 'requirement', 'criterion')) not valid;
alter table feature_rules validate constraint feature_rules_kind_check;
alter table feature_rules add column if not exists requirement_id uuid;
alter table feature_rules add constraint feature_rules_requirement_fkey
  foreign key (org_id, requirement_id) references feature_rules (org_id, id) on delete set null (requirement_id) not valid;
alter table feature_rules validate constraint feature_rules_requirement_fkey;
alter table feature_rules add column if not exists has_criteria boolean not null default false;
alter table spec_documents add column if not exists rules_form_revision bigint;

-- the pages that had the form before it was known: they are read again
update feature_rules r set kind = null
where r.gone_at is null and exists (
  select 1 from spec_documents d where d.org_id = r.org_id and d.id = r.document_id and d.kind = 'feature'
    and d.markdown ~* '(user[[:space:]-]+story|acceptance[[:space:]]+criteria|nutzergeschichte|anwendergeschichte|akzeptanzkriterien|abnahmekriterien|utilisateur|crit.res[[:space:]]+d.acceptation)');
