-- 0224_marks_of_agents: what judges said of the runs of each agent on each day, for Studio (EVA-8, #2193). docs/agents/connect-studio.md
--
-- It is added in the transaction that adds it to `studio_days`. A day that changes is told again as after each run. A program of before does not know these
-- columns: a day that it counts on lacks its marks.

alter table studio_agent_days add column judged int not null default 0 check (judged >= 0);
alter table studio_agent_days add column score_sum numeric(24, 12) not null default 0 check (score_sum >= 0); -- of scores from 1 to 5

-- Only days that Studio keeps and that the area has already: a row of its own would say that the agent worked on no run of that day
select set_config('agent_runtime.area_id', '*', true);
update studio_agent_days d set judged = q.judged, score_sum = q.score_sum, version = d.version + 1
  from (select area_id, day, package, agent, sum(judged)::int as judged, sum(score_sum) as score_sum from quality_days where judged > 0 group by area_id, day, package, agent) q
  where d.area_id = q.area_id and d.day = q.day and d.package = q.package and d.agent = q.agent;
