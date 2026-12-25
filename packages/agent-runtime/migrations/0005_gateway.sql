-- 0005_gateway: what the gateway (GTW-1, #1378) needs of the ledger's attempts.

alter table action_attempts
  -- the business system said that it did it, and a look has not shown it yet. `output` holds the answer from then on, so that
  -- a restart does not lose it
  add column answered_at timestamptz,
  -- the attempt that this one takes back
  add column undoes text,
  add constraint action_attempts_undoes_fkey foreign key (area_id, undoes) references action_attempts (area_id, id),
  add constraint action_attempts_undoes_check check (undoes <> id);
-- An action is taken back once. A proven failure did nothing, so another try is possible.
create unique index action_attempts_undoes_idx on action_attempts (area_id, undoes) where undoes is not null and state <> 'failed';
