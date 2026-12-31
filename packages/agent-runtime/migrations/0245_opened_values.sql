-- 0245_opened_values: what a step "protect" has opened with a key of the area stands as a sign in the run too, and its value is kept encrypted with the
-- other hidden values of the case (STP-1, #2169).

alter table hidden_values drop constraint hidden_values_kind_check;
alter table hidden_values add constraint hidden_values_kind_check check (kind in (
  'card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'own',
  'name', 'address', 'birth_date', 'user_name',
  'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code',
  'ip_address', 'mac_address', 'location',
  'opened', 'readable'));

-- A file that a step has opened, or written with opened values: only the work itself gets what is in it. {"agents": true}: agents may read it too.
alter table files add column opened jsonb;
