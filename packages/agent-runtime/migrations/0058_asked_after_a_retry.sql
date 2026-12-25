-- 0058_asked_after_a_retry: an operator lets a failed step go again, and people are asked once more (#1553). Until now the step got the no of
-- before at once.

-- How often somebody had let a step of the run go again when this was asked (`DurableContext.retries`). A no from an earlier time does not
-- count for a step that goes again.
alter table approvals add column retries int not null default 0;
