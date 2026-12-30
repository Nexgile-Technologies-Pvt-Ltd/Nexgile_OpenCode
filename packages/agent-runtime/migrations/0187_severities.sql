-- 0187_severities: how bad a finding of a judge about real work is, critical, high, medium or low (EVA-2, #2187). docs/agents/judges.md#how-bad-a-finding-is
--
-- Null everywhere: the result is good, or the judge says nothing about how bad one is, as every judge of before.

alter table quality_scores add column severity text check (severity in ('critical', 'high', 'medium', 'low'));
alter table quality_runs add column severity text check (severity in ('critical', 'high', 'medium', 'low'));  -- the worst one that its judges found
-- How many runs of the sample have a critical finding: a day keeps it when the runs are gone.
alter table quality_days add column critical int not null default 0 check (critical >= 0);
alter table quality_day_scores add column critical int not null default 0 check (critical >= 0);
