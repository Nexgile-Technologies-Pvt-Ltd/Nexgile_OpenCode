-- 0075_personal_data_kinds: the content checks hide names, addresses and the numbers of a person too, where an area asks for it (SAF-3, #2035).

alter table hidden_values drop constraint hidden_values_kind_check;
alter table hidden_values add constraint hidden_values_kind_check check (kind in (
  'card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'own',
  'name', 'address', 'birth_date', 'user_name',
  'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code',
  'ip_address', 'mac_address', 'location'));
