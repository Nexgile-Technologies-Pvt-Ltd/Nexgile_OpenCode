-- 0103_old_secrets: when a secret that an administrator gave ends, and the one before it, which can go on for a while (#2009).
--
-- Many systems let two keys of one account hold at the same time, so that nobody has to change it here and there in the same second. The old
-- one is tried when the system refuses the new one, until `old_until`. After that it is deleted.

alter table secrets
  add column ends_at timestamptz,                  -- as the administrator says, or as its certificate does
  add column old_ciphertext bytea,                 -- the one before, encrypted for the same place as this one
  add column old_key_id text,
  add column old_until timestamptz,
  add constraint secrets_old_is_whole check ((old_ciphertext is null) = (old_until is null) and (old_key_id is null) = (old_until is null)),
  add constraint secrets_ends_here check (source = 'stored' or (ends_at is null and old_until is null));
