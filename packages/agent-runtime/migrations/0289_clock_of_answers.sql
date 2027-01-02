-- 0289_clock_of_answers: which part of the time counts until an answer is there (#2215). docs/agents/approvals.md#only-while-people-work
-- What has asked before this keeps its time: null, every hour counts. The moments of a request stand in its row already, and a change of the working time of the area does not move them.
alter table approvals add column clock text check (clock in ('working_days', 'working_hours'));
alter table questions add column clock text check (clock in ('working_days', 'working_hours'));
