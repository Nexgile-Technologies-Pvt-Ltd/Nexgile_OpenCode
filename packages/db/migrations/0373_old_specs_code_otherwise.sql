-- RUL-9 (#1121): a statement that only an old spec has can be one that the code decides in another way: a certificate that is
-- valid for one year, where the old spec says three. The agent had to say "not found" of it, with nothing to look at. The
-- word `otherwise` comes with the lines, as `found` does. No row changes.
alter table old_spec_findings drop constraint old_spec_findings_code_state_check;
alter table old_spec_findings add constraint old_spec_findings_code_state_check
  check (code_state in ('found', 'otherwise', 'not_found', 'not_looked'));
