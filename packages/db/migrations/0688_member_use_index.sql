-- migrate: no-transaction
-- SEE-5 (#2198): the index of 0684 asked for keys between 'userId=' and 'userId>'. In a database that sorts as a language does (en_US.utf8), a person's key does not lie
-- between them, so the index was empty and nobody had tokens or costs in the list of the members. How a key begins depends on no order.
drop index concurrently if exists usage_daily_person;
create index concurrently usage_daily_person on usage_daily (org_id, dimension_key, day, meter) where starts_with(dimension_key, 'userId=');
