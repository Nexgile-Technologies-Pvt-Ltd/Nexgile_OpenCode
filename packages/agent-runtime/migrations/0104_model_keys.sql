-- 0103_model_keys: the keys of connections to models that administrators save on a page (MDL-1, #2029).
--
-- They lie beside the secrets of the business systems, as `model:<connection>`: a name that none of those can have, so a key for a model is
-- never used for a system, and the other way round.
alter table secrets drop constraint secrets_name_check;
alter table secrets add constraint secrets_name_check check (name ~ '^([a-z][a-z0-9-]{0,62}|model:[a-z0-9][a-z0-9-]{0,63})$');
