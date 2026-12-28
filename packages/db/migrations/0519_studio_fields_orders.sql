-- CNX-8 (#2016): Studio asks a connected Runtime which fields a company has in a system (0359, docs/agents/connect-studio.md).
--
-- studio_runtime_orders.kind: one more kind of order, `fields`. What it asked and what came back are encrypted and go after 30 days, as for
-- the others.
--
-- Expand only: a check that takes one word more.

alter table studio_runtime_orders drop constraint studio_runtime_orders_kind_check;
alter table studio_runtime_orders add constraint studio_runtime_orders_kind_check check (kind in ('try', 'tests', 'judge', 'tables', 'simulate', 'text', 'classify', 'fields')) not valid;
alter table studio_runtime_orders validate constraint studio_runtime_orders_kind_check;
