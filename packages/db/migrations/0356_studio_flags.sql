-- A third product (STU-1, docs/adr/0033-studio-runtime-and-adk.md): the keys of its feature flags begin with `studio.`, as
-- `FLAG_KEY_PATTERN` of packages/platform-client takes them. Without this, `bun run admin flags set studio.enabled …` was refused.
alter table feature_flags drop constraint feature_flags_key_check;
alter table feature_flags add constraint feature_flags_key_check
  check (key ~ '^(cloud|specs|studio)(\.[a-z][a-z0-9_]*)+$' and length(key) <= 100) not valid;
alter table feature_flags validate constraint feature_flags_key_check;

alter table feature_flag_changes drop constraint feature_flag_changes_key_check;
alter table feature_flag_changes add constraint feature_flag_changes_key_check
  check (key ~ '^(cloud|specs|studio)(\.[a-z][a-z0-9_]*)+$' and length(key) <= 100) not valid;
alter table feature_flag_changes validate constraint feature_flag_changes_key_check;
