-- 0246_more_personal_data_kinds: the content checks hide links, dates, times, ages and numbers of devices too, and what the small model finds: towns,
-- countries, regions, organisations and jobs, where an area asks for them (GRD-7, #2185). `moved_by`: by how many days all dates of the case are moved.

alter table hidden_values drop constraint hidden_values_kind_check;
-- every older row holds one of the kinds of before, so nobody has to read them all while the table is locked
alter table hidden_values add constraint hidden_values_kind_check check (kind in (
  'card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'own',
  'name', 'address', 'birth_date', 'user_name',
  'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code',
  'ip_address', 'mac_address', 'location',
  'link', 'date', 'time', 'age', 'device_number',
  'town', 'country', 'region', 'organisation', 'job',
  'moved_by')) not valid;
