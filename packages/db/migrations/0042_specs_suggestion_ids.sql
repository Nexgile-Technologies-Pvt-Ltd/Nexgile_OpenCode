-- SPC-04: a suggestion's id is unique within its organisation, not across every organisation (OPS-12's finding on
-- #446). With one key for all organisations, a writer who registered the id of another organisation's suggestion was
-- told `suggestion_id_taken` and so learned that the id is in use there; with this key their own suggestion is made.
-- The id is the one the suggestion's marks carry inside one document, so uniqueness within the organisation is all the
-- editor needs. Every read and write of the table already names the organisation (`org_id = …` and row-level
-- security), and no table refers to a suggestion by its id alone.
alter table spec_suggestions drop constraint spec_suggestions_pkey;
alter table spec_suggestions add primary key (org_id, id);
