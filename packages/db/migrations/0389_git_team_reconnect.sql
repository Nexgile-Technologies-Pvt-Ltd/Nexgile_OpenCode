-- Bind an existing GitHub installation to the exact account chosen by the team admin.
-- The callback must distinguish this from a fresh install even when state is missing.
alter table git_install_attempts add column team_account text
  check (team_account ~ '^[a-z0-9-]{1,100}$');
