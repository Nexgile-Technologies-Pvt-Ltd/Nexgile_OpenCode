-- END-5 (#2215): an address goes to somebody else. A new colleague gets the one of somebody who has left, or somebody marries and another one of the same
-- name comes (docs/cloud/single-sign-on.md, "When an address goes to somebody else"; apps/platform-api/src/modules/identity/whose-address.ts).
--
--   issued_by: the settings of the organisation's provider under which it gave this number, as of the newest sign-in with it: the issuer and the client
--   id, or the entity id of SAML. Another number under the same settings is another person. Under other settings it can be the same one: Microsoft Entra ID gives
--   everybody another number for each application. Null: nobody has signed in with it since this column is there, or it is no provider of an organisation.
--
-- Expand only: one column that is empty at first; the release before this one does not know it.
alter table user_identities add column issued_by text check (length(issued_by) between 1 and 4200);
