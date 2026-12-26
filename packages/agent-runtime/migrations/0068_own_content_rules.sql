-- 0068_own_content_rules: an area finds words and patterns of its own in texts, and hides them like the kinds that the Runtime knows (#1766).

alter table hidden_values drop constraint hidden_values_kind_check;
alter table hidden_values add constraint hidden_values_kind_check check (kind in ('card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'own'));
