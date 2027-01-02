-- PRV-6 (#2481): a database that hides rows or values from the account of a connection by a rule of its own.
--
-- data_tables.hides: what the last check found of it, {"someRows": true, "masked": [{"name", "isText", "masked"}]} (apps/platform-api/src/data-connections/hides.ts). Null: it hides nothing there, or
-- nobody could say it. What somebody hid here is another thing, in `hidden`.

alter table data_tables add column hides jsonb check (hides is null or jsonb_typeof(hides) = 'object');
