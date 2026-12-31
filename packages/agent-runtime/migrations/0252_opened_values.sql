-- 0252_opened_values: what a step "protect" has opened with a key of the area stands as a sign in the run too, and its value is kept encrypted with the
-- other hidden values of the case (STP-1, #2169). The keys that a secret of the area had before stay beside it.

alter table hidden_values drop constraint hidden_values_kind_check;
-- every older row holds one of the kinds of before, so nobody has to read them all while the table is locked
alter table hidden_values add constraint hidden_values_kind_check check (kind in (
  'card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'own',
  'name', 'address', 'birth_date', 'user_name',
  'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code',
  'ip_address', 'mac_address', 'location',
  'link', 'date', 'time', 'age', 'device_number',
  'town', 'country', 'region', 'organisation', 'job',
  'moved_by',
  'opened', 'readable')) not valid;

-- A file that a step has opened, or written with opened values: only the work itself gets what is in it. {"agents": true}: agents may read it too.
alter table files add column opened jsonb;

-- `kept:<name>:<number>`: a key that a named secret had before. It opens what was locked with it, for as long as nobody deletes it.
alter table secrets drop constraint secrets_name_check;
alter table secrets add constraint secrets_name_check check (name ~ '^([a-z][a-z0-9-]{0,62}|model:[a-z0-9][a-z0-9-]{0,63}|events:[a-z][a-z0-9-]{0,62}|memory:[a-z0-9]{1,40}|site:[a-z][a-z0-9-]{0,62}:[a-z0-9.-]{1,253}|(named|next):[a-z0-9][a-z0-9-]{0,62}|kept:[a-z0-9][a-z0-9-]{0,62}:[0-9a-f]{16})$');
