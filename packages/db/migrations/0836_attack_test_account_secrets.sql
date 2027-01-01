-- SCN-6 (#2361): sign in with the agreed accounts. account_secrets holds the org-key-wrapped credentials for the accounts an agreement names
-- ("which accounts to use"), so a run can sign in as each and prove rights between two accounts. Write-only: captured at accept, never read back to a
-- person, handed to the model only as a placeholder, and kept out of every log, result and record. Null when the owner gave no credential. Expand only.
alter table attack_test_agreements add column account_secrets bytea;
