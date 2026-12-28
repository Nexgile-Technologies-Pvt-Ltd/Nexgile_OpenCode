-- Tests that somebody at a Runtime asked for (CNX-2, #2010, docs/agents/models.md#whose-tests-have-to-run-again): the models of an area there are other
-- ones now. Nobody of the organisation started them, so `created_by` is null, as it is when an account is gone. This says which of the two it is.
alter table studio_runtime_orders add column by_runtime boolean not null default false;
