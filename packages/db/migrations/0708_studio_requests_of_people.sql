-- GRD-2 (#2180): what people asked about their own data, for the report for a time (docs/agents/requests-of-people.md).
--
-- studio_proof_days.requests: the requests that somebody noted, answered or ended on this day in this area, as they stood then: a number, a kind, laws and days.
-- Who asked never leaves the Runtime. Null: there was none, or the Runtime is older than this.
--
-- Expand only: a column that is null. The next file builds its index.
alter table studio_proof_days add column requests jsonb check (jsonb_typeof(requests) = 'object');
