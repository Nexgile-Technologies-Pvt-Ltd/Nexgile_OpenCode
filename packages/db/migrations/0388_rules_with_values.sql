-- SCP-10, RUL-2, #1116: a rule of a feature that names a value for variants (`{Days to return}`) is kept with what the value is for each
-- of them, `(Days to return: 14; DE: 30)`, so that another number is another wording (packages/spec-model/src/rule-values.ts).
--
-- A row without a key has the platform read its feature again before anybody sees the rules (`BEHIND` in
-- apps/platform-api/src/specs/feature-rules.ts); it writes the values and the key, and keeps the confirmation, the evidence and the test
-- cases the rule had. Only features with a line that says a value are read again.
update feature_rules r set text_key = null
where r.gone_at is null and r.text_key is not null and r.text ~ '\{[^{}]+\}'
  and exists (select 1 from spec_documents d where d.org_id = r.org_id and d.id = r.document_id and d.markdown ~* '(?n)^[ \t]*([-*+][ \t]+)?[_*](val|wert)');
