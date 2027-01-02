-- 0300_far_above_the_ones_before: whoever is asked sees when a request is far above the ones that people said yes to before (#2215). docs/agents/approvals.md#far-above-the-ones-before
-- It is worked out when the request is asked, so that everybody who reads it later sees the same. An older version of the program fills none of it.
alter table approvals
  add column people int check (people >= 0),          -- to how many people it goes, as its system says
  add column records int check (records >= 0),        -- how many records it changes
  add column far_above jsonb check (jsonb_typeof(far_above) = 'array'); -- [{ what, before, highest, half, since }]. Null: nothing stands out, or too few were there before
