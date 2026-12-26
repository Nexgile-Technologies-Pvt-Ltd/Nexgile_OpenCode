-- #1687: the first answer of a request with an Idempotency-Key is stored in the transaction of the change itself. It was stored
-- in a transaction of its own afterwards, so when the answer to COMMIT got lost, the change was there and the key said "not done":
-- the request that is sent again did it a second time.
--
-- The request role still has no right on `idempotency_keys`. This function finishes one attempt, and only the one that holds the
-- row: `attempt_id` is a random number that nobody but that request knows. False: another attempt has taken the key over, or the
-- row is gone, and the caller takes its change back.
create function idempotency_keep(p_principal text, p_scope text, p_key text, p_attempt uuid, p_status integer, p_body text) returns boolean
language sql volatile security definer set search_path = pg_catalog, public as $$
  with kept as (
    update public.idempotency_keys set state = 'done', response_status = p_status, response_body = p_body::json
    where principal_key = p_principal and org_scope = p_scope and key = p_key and attempt_id = p_attempt and state = 'in_progress'
    returning 1
  )
  select exists (select 1 from kept)
$$;
revoke all on function idempotency_keep(text, text, text, uuid, integer, text) from public;
grant execute on function idempotency_keep(text, text, text, uuid, integer, text) to nexgile_app;
