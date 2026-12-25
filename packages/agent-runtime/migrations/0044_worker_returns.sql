-- 0041_worker_returns: how often a worker that had to stop gave this call back (ADK-4, #1472). It is not among `times`: that a worker is
-- ended in good order, as in each roll-out, says nothing against the function.
alter table worker_calls add column returned int not null default 0;
