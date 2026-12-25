-- 0057_cost_to_the_last_digit: `cost_usd` of a run and of a step has six digits after the point, and a call of a cheap model can cost less than
-- that (#1538). `cost_rest` has what rounding left, above or below zero. So a run costs `cost_usd + cost_rest`, exactly what its calls cost by
-- the record, and an older program goes on with `cost_usd` alone.

alter table runs add column cost_rest numeric not null default 0;
alter table run_steps add column cost_rest numeric not null default 0;
