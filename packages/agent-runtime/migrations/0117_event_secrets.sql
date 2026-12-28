-- The secret with which a business system signs its events, given on the page of its connection (CNX-1, #2009). It lies beside the one with which
-- the Runtime signs in there, under a name that no connection can have.

alter table secrets drop constraint secrets_name_check;
alter table secrets add constraint secrets_name_check check (name ~ '^([a-z][a-z0-9-]{0,62}|model:[a-z0-9][a-z0-9-]{0,63}|events:[a-z][a-z0-9-]{0,62})$');
