-- DAT-4 (#2006): Studio asks a connected Runtime what is in a test database (0359, docs/agents/questions.md).
--
-- studio_runtime_orders.kind: a fourth kind of order, `tables`. What it asked and what came back are encrypted and go after 30 days, as for
-- the others.
--
-- Expand only: a check that takes one word more.

alter table studio_runtime_orders drop constraint studio_runtime_orders_kind_check;
alter table studio_runtime_orders add constraint studio_runtime_orders_kind_check check (kind in ('try', 'tests', 'judge', 'tables')) not valid;
alter table studio_runtime_orders validate constraint studio_runtime_orders_kind_check;
