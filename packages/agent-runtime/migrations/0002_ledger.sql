-- 0002_ledger: what the ledger (GTW-3, #1380) needs beside its tables of 0001_start.

alter table action_attempts
  -- `key` holds the digest of the key fields, which can be long and can hold personal data; these are the fields themselves
  add column key_fields jsonb not null default '[]',
  -- says whether two inputs are the same, whatever the order of their fields; `input_digest` names the bytes of a large one
  add column input_canonical text not null default '',
  -- kept here too: the proof of a payment does not depend on the rows of its run
  add column case_id text not null default '',
  add column release_digest text not null default '',
  add column changed_at timestamptz,
  -- a loud entry for the operator: what was seen does not fit to the end of the attempt
  add column contradiction jsonb,
  add column noted_by text,
  add column noted_at timestamptz,
  add constraint action_attempts_noted_check check ((noted_by is null) = (noted_at is null) and (noted_by is null or contradiction is not null));
-- the ledger does not decide by the effect; the record of the run and the package say it
alter table action_attempts alter column effect drop not null;

-- how often the amount counts: 0 when it was released, 2 when the business system did it twice
alter table limit_reservations add column times int not null default 1 check (times >= 0);

create index action_attempts_failed_idx on action_attempts (area_id, action, key) where state = 'failed';
create index action_attempts_loud_idx on action_attempts (area_id, claimed_at) where contradiction is not null and noted_by is null;

-- The only ways between the states of an attempt, for every program and every hand. The same table is ATTEMPT_WAYS in
-- src/ledger/states.ts, and a test compares the two.
create function check_attempt_way() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.state <> 'claimed' or new.sends <> 0 then
      raise exception 'an attempt begins as claimed, not as %', new.state using errcode = '23514';
    end if;
    return new;
  end if;
  if new.state <> old.state and not (
    (old.state = 'claimed' and new.state in ('sent', 'failed'))
    or (old.state = 'sent' and new.state in ('done', 'failed', 'unknown'))
    or (old.state = 'unknown' and new.state in ('done', 'failed'))
  ) then
    raise exception 'an attempt cannot go from % to %', old.state, new.state using errcode = '23514';
  end if;
  if (new.area_id, new.id, new.action, new.key, new.input_canonical) is distinct from (old.area_id, old.id, old.action, old.key, old.input_canonical) then
    raise exception 'the key and the input of an attempt cannot be changed' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger action_attempts_way before insert or update on action_attempts for each row execute function check_attempt_way();
